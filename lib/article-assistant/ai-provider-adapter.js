'use strict'

/**
 * 通用 AI provider adapter 的离线 fixture（服务端，纯逻辑）。
 *
 * - 只接受「正文 + 已验证设置参数」两类输入；不读环境变量、不读磁盘/配置、
 *   不引用 global fetch、不发起任何网络请求。
 * - 所有「发送」都走构造器注入的 transport function；本模块不内置任何 transport，
 *   也不回退到真实网络。不注入 transport 时调用 AI 一律安全失败（missing transport）。
 * - 协议只当作受限的 generic JSON request/response contract，不绑定任何供应商：
 *   请求体固定为 { protocol, model, body }（不含 endpoint、不含密钥）。
 * - transport 收到的 headers 含密钥用于真实调用时鉴权；本模块不记录、不上抛它，
 *   错误/结果里只出现固定 code、白名单字段和长度截断后的文本，不回显 body/key。
 * - 响应必须是 JSON 对象，字段固定白名单（title/summary/tags/category），
 *   多余字段、类型错误、超长、malformed JSON 一律安全失败。
 * - 成功结果只代表「fixture 语义填充成功」：标记 source ai_generated、
 *   connection injected_fixture，且固定 publishReady=false、notionReady=false、
 *   verified=false，不冒充真实 provider、不表示 Notion 就绪或可发布。
 */

const PROVIDER_SOURCE = 'ai_generated'
const CONNECTION_KIND = 'injected_fixture'
const PROTOCOL_CONTRACT = 'generic-json-v1'

// 响应字段白名单及其类型/长度上限（UTF-8 字节）。
const RESPONSE_FIELDS = {
  title: { type: 'string', maxBytes: 200 },
  summary: { type: 'string', maxBytes: 1000 },
  tags: { type: 'string_array', maxItems: 20, maxItemBytes: 60 },
  category: { type: 'string', maxBytes: 100 }
}
const RESPONSE_KEYS = Object.keys(RESPONSE_FIELDS)
const MIN_REQUIRED_FIELD = 'title'

const MAX_BODY_BYTES = 200 * 1024
const MAX_RESPONSE_BYTES = 64 * 1024
const MAX_PROTOCOL_BYTES = 64
const MAX_MODEL_BYTES = 200

const PROTOCOL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/

// 缺配置 / 非法配置的判定是纯函数：只看「已验证设置参数」，不读任何全局状态。
// 设置对象本身（例如 lib/article-assistant/integration-settings.js）不在本模块读取。
const REQUIRED_SETTING_KEYS = [
  { key: 'endpoint', kind: 'http_url', maxBytes: 2048 },
  { key: 'protocol', kind: 'protocol', maxBytes: MAX_PROTOCOL_BYTES },
  { key: 'model', kind: 'text', maxBytes: MAX_MODEL_BYTES },
  { key: 'key', kind: 'secret', maxBytes: 4096 }
]

// 失败结果固定文案：只描述类别，不带 body/key/transport 原始错误。
const FAILURE_TEXT = {
  missing_config: '缺少 AI 配置，无法生成草稿。',
  invalid_config: 'AI 配置不合法，无法生成草稿。',
  invalid_body: '正文不可用或过大，未发送。',
  missing_transport: '未注入 transport，本模块不会发起真实请求。',
  invalid_response: 'AI 响应结构不合法，未采用任何字段。',
  transport_error: 'AI 调用失败，未生成草稿。',
  body_contains_secret: '正文疑似包含当前密钥，已拒绝发送。'
}

let lastOutcome = null

function createEmptyState() {
  return { lastSummary: null }
}

/** 重置纯函数 helper：清空最近一次调用的脱敏摘要。只在测试/显式调用使用。 */
function reset() {
  lastOutcome = createEmptyState()
}

// 仅用于测试钩子，避免调用者依赖内部字段名。
const resetAiProviderAdapterForTests = reset

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function byteLength(value) {
  return Buffer.byteLength(value, 'utf8')
}

function hasOnlyKeys(object, allowed) {
  const keys = Object.keys(object)
  return keys.length > 0 && keys.every(key => allowed.includes(key))
}

/**
 * 纯函数：判断 AI 设置能否用于 fixture 调用。
 * 只检查「已验证设置参数」；不读环境变量、磁盘或任何全局设置存储。
 */
function evaluateConfig(settings) {
  if (!isPlainObject(settings)) {
    return {
      ok: false,
      status: 'missing_config',
      code: 'missing_config',
      message: FAILURE_TEXT.missing_config,
      missing: REQUIRED_SETTING_KEYS.map(item => item.key)
    }
  }

  const unknown = Object.keys(settings).filter(
    key => !REQUIRED_SETTING_KEYS.some(item => item.key === key)
  )
  if (unknown.length > 0) {
    return {
      ok: false,
      status: 'invalid_config',
      code: 'invalid_config',
      message: FAILURE_TEXT.invalid_config,
      problem: 'unknown_setting_key'
    }
  }

  const missing = REQUIRED_SETTING_KEYS.filter(
    item => settings[item.key] === undefined || settings[item.key] === null
  ).map(item => item.key)
  if (missing.length > 0) {
    return {
      ok: false,
      status: 'missing_config',
      code: 'missing_config',
      message: FAILURE_TEXT.missing_config,
      missing
    }
  }

  for (const item of REQUIRED_SETTING_KEYS) {
    const value = settings[item.key]
    // key 同时参与传输鉴权，必须先验结构再验内容。
    if (typeof value !== 'string' || value.trim() === '') {
      return invalidConfig(item.key, 'invalid_type')
    }
    if (byteLength(value) > item.maxBytes) {
      return invalidConfig(item.key, 'too_large')
    }
    if (CONTROL_CHARS.test(value)) {
      return invalidConfig(item.key, 'control_chars')
    }
  }

  let endpoint
  try {
    endpoint = new URL(settings.endpoint)
  } catch (error) {
    endpoint = null
  }
  if (
    !endpoint ||
    (endpoint.protocol !== 'http:' && endpoint.protocol !== 'https:') ||
    endpoint.username ||
    endpoint.password
  ) {
    return invalidConfig('endpoint', 'invalid_url')
  }

  if (!PROTOCOL_PATTERN.test(settings.protocol)) {
    return invalidConfig('protocol', 'invalid_format')
  }

  // 只返回可安全下发的字段；密钥单独放在 secret 里，供 transport 构造 headers。
  return {
    ok: true,
    status: 'configured',
    value: {
      endpoint: settings.endpoint,
      protocol: settings.protocol,
      model: settings.model,
      secret: settings.key
    }
  }
}

function invalidConfig(key, problem) {
  return {
    ok: false,
    status: 'invalid_config',
    code: 'invalid_config',
    message: FAILURE_TEXT.invalid_config,
    field: key,
    problem
  }
}

function failure(status, extra) {
  return Object.assign(
    {
      ok: false,
      status,
      code: status,
      message: FAILURE_TEXT[status] || FAILURE_TEXT.invalid_response
    },
    extra || {}
  )
}

/**
 * 纯函数：校验并归一化 AI 响应的结构化元数据。
 * 只接受白名单字段、固定类型、固定长度；任何多余字段或异常值都整体失败。
 */
function parseAiResponse(input) {
  let payload = input

  if (typeof payload === 'string') {
    if (byteLength(payload) > MAX_RESPONSE_BYTES) {
      return failure('invalid_response', { reason: 'response_too_large' })
    }
    try {
      payload = JSON.parse(payload)
    } catch (error) {
      return failure('invalid_response', { reason: 'malformed_json' })
    }
  }

  if (!isPlainObject(payload)) {
    return failure('invalid_response', { reason: 'not_object' })
  }
  if (!hasOnlyKeys(payload, RESPONSE_KEYS)) {
    return failure('invalid_response', { reason: 'unexpected_fields' })
  }

  const missing = RESPONSE_KEYS.filter(key => payload[key] === undefined)
  if (missing.length > 0) {
    return failure('invalid_response', { reason: 'missing_fields' })
  }

  const values = {}

  for (const key of RESPONSE_KEYS) {
    const rule = RESPONSE_FIELDS[key]
    const raw = payload[key]

    if (rule.type === 'string') {
      if (typeof raw !== 'string' || raw.trim() === '') {
        return failure('invalid_response', {
          field: key,
          reason: 'invalid_type'
        })
      }
      if (byteLength(raw) > rule.maxBytes) {
        return failure('invalid_response', { field: key, reason: 'too_large' })
      }
      if (CONTROL_CHARS.test(raw)) {
        return failure('invalid_response', {
          field: key,
          reason: 'control_chars'
        })
      }
      values[key] = raw.trim()
      continue
    }

    // string_array：tags
    if (!Array.isArray(raw)) {
      return failure('invalid_response', { field: key, reason: 'invalid_type' })
    }
    if (raw.length > rule.maxItems) {
      return failure('invalid_response', { field: key, reason: 'too_many' })
    }
    const items = []
    for (const item of raw) {
      if (typeof item !== 'string' || item.trim() === '') {
        return failure('invalid_response', {
          field: key,
          reason: 'invalid_item'
        })
      }
      if (byteLength(item) > rule.maxItemBytes) {
        return failure('invalid_response', {
          field: key,
          reason: 'item_too_large'
        })
      }
      if (CONTROL_CHARS.test(item)) {
        return failure('invalid_response', {
          field: key,
          reason: 'control_chars'
        })
      }
      items.push(item.trim())
    }
    values[key] = items
  }

  return {
    ok: true,
    status: 'parsed',
    fields: {
      title: values.title,
      summary: values.summary,
      tags: values.tags,
      category: values.category
    }
  }
}

/** 纯 helper：把解析后的字段转成带来源标注的表单草稿片段。 */
function toDraftFields(fields) {
  const draft = {}
  for (const key of RESPONSE_KEYS) {
    if (key === MIN_REQUIRED_FIELD) continue
    draft[key] = { value: fields[key], source: PROVIDER_SOURCE }
  }
  draft.title = { value: fields.title, source: PROVIDER_SOURCE }
  return draft
}

/** 纯 helper：结果里固定不变的「未就绪」事实，避免调用点各自编造状态。 */
function buildReadiness() {
  return {
    connectionKind: CONNECTION_KIND,
    connectionTested: false,
    providerContacted: true, // 经过注入的 transport；不代表真实供应商已被验证
    realProvider: false,
    notionWritten: false,
    publishReady: false,
    notionReady: false,
    verified: false
  }
}

function buildSuccess(fields) {
  return {
    ok: true,
    status: 'ai_generated',
    source: PROVIDER_SOURCE,
    connection: CONNECTION_KIND,
    fields: toDraftFields(fields),
    readiness: buildReadiness(),
    notes: [
      'AI 草稿来自注入的 fixture transport（未连接真实供应商）。',
      '未写入 Notion，未发布，发布入口仍须单独校验与授权。'
    ]
  }
}

// 只读最近一次调用的脱敏摘要：只保留固定 code/字段名/原因，绝不复制 body 或 key。
function buildSummary(fields) {
  const summary = { status: fields.status }
  const keptKeys = ['code', 'message', 'field', 'reason', 'missing', 'problem']
  for (const key of keptKeys) {
    if (fields[key] !== undefined) summary[key] = fields[key]
  }
  return summary
}

// 记录脱敏摘要，并原样返回完整结果（成功含 fields/readiness，失败只含安全字段）。
function record(fields) {
  lastOutcome = { lastSummary: buildSummary(fields) }
  return fields
}

/** 只读最近一次调用的脱敏摘要；不含 body/key/transport 原始错误。 */
function getLastOutcome() {
  const summary = lastOutcome && lastOutcome.lastSummary
  return summary ? JSON.parse(JSON.stringify(summary)) : null
}

/**
 * 构造 adapter。
 *
 * @param {object} options
 * @param {(request: object) => Promise<unknown>} options.transport
 *   必填。接收 { protocol, model, body, headers }，返回响应 JSON 文本或对象。
 * @param {() => number} [options.now] 仅注入时间来源，便于测试确定 id。
 */
function createAiProviderAdapter(options = {}) {
  const transport =
    options && typeof options.transport === 'function'
      ? options.transport
      : null

  /**
   * 纯函数入口：给定正文 + 已验证设置参数，判断能否调用（不执行 transport）。
   */
  function checkConfig(settings) {
    return evaluateConfig(settings)
  }

  /**
   * 生成 AI 草稿。输入只接受 { body, settings }；settings 必须是外部已验证参数。
   */
  async function generateDraft(input) {
    const source = isPlainObject(input) ? input : {}
    const rawBody = source.body
    const settings = source.settings

    const configResult = evaluateConfig(settings)
    if (!configResult.ok) {
      return record(configResult)
    }
    const config = configResult.value

    if (typeof rawBody !== 'string' || rawBody.trim() === '') {
      return record(failure('invalid_body', { reason: 'missing_body' }))
    }
    if (byteLength(rawBody) > MAX_BODY_BYTES) {
      return record(failure('invalid_body', { reason: 'body_too_large' }))
    }
    // 二次防护：正文包含当前密钥时拒绝发送，失败信息不回显密钥。
    if (rawBody.includes(config.secret)) {
      return record(
        failure('body_contains_secret', { reason: 'secret_in_body' })
      )
    }

    if (!transport) {
      return record(failure('missing_transport', { reason: 'no_transport' }))
    }

    const request = {
      protocol: PROTOCOL_CONTRACT,
      model: config.model,
      // 正文只放在请求体里供 transport 使用；本模块不把它写入任何结果。
      body: rawBody,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.secret}`
      }
    }

    let response
    try {
      response = await transport(request)
    } catch (error) {
      // transport 原始错误（可能含 URL/headers/body）一律不采用、不上抛。
      return record(failure('transport_error', { reason: 'transport_threw' }))
    }

    const parsed = parseAiResponse(response)
    if (!parsed.ok) {
      return record(parsed)
    }

    return record(buildSuccess(parsed.fields))
  }

  return {
    connection: CONNECTION_KIND,
    hasTransport: Boolean(transport),
    checkConfig,
    generateDraft
  }
}

module.exports = {
  CONNECTION_KIND,
  FAILURE_TEXT,
  MAX_BODY_BYTES,
  MAX_RESPONSE_BYTES,
  PROTOCOL_CONTRACT,
  PROVIDER_SOURCE,
  RESPONSE_FIELDS,
  RESPONSE_KEYS,
  buildReadiness,
  createAiProviderAdapter,
  evaluateConfig,
  getLastOutcome,
  parseAiResponse,
  reset,
  resetAiProviderAdapterForTests,
  toDraftFields
}
