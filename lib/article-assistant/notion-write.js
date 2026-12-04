'use strict'

const { parseMarkdown } = require('../../scripts/publish-articles/lib/markdown')
const {
  NOTION_MAX_CHILDREN,
  buildCreatePayload,
  countBlockNodes,
  toNotionBlock
} = require('../../scripts/publish-articles/lib/notion-adapter')
const { FIELD_TYPES } = require('../../scripts/publish-articles/lib/payload')
const { FIELD_ORDER } = require('../../scripts/publish-articles/lib/mapping')

/**
 * 单篇文章写入 Notion 的服务端逻辑（注入 client，离线可测）。
 *
 * 产品口径（_project-ai/DELIVERABLES/local-article-assistant-product.md）：
 * 用户显式点击发布后，只把用户确认的正文与字段写入已配置的目标库；
 * Notion 确认创建即成功，成功后返回实际响应里的页面链接。
 *
 * 安全与写入边界：
 * - 失败关闭：只有 `authorized === true`、注入了 SDK 形状 client、目标
 *   databaseId、字段映射与 schema 都齐备时才可能调用 client；任何缺项都在
 *   调用前返回失败，零请求。
 * - 只推送显式传入的 fields 与 body，不补默认状态/类型、不读取 AI、不落盘、
 *   不访问站点、不读取凭据或环境变量。
 * - 正文转换复用 parseMarkdown + toNotionBlock；转换前若正文含不会被转换的
 *   结构（parseMarkdown 报 error）则拒绝写入，不静默丢内容。
 * - 当前切片只支持一次 pages.create 能完整提交的载荷：块节点数超过
 *   NOTION_MAX_CHILDREN 时在写入前拒绝并记录切片限制，绝不先建残页再追加。
 * - 只调用一次 pages.create，不重试。只有响应能确认页面已创建（返回非空
 *   page id）才算成功；无响应、超时、抛错或响应不完整一律返回结果未知。
 * - 错误结果只含稳定 code 与固定文案，不回显凭据、正文或原始请求/异常。
 */

const TRANSPORT_KIND = 'injected_client'

// Notion API 规定：每个 rich-text 条目的 text.content 不得超过 2000 字符。
// 本切片选择「写入前明确拒绝」而非分段，避免改变用户确认的内容格式。
const NOTION_MAX_RICH_TEXT = 2000

const FAILURE_TEXT = {
  unauthorized: '未获得显式授权，不会写入 Notion。',
  missing_client: '未注入 Notion client，本模块不会发起真实请求。',
  invalid_client: '注入的 Notion client 形状不合法（需要 pages.create）。',
  invalid_database_id: '缺少用户确认的目标 database id。',
  invalid_mapping: '字段映射不合法（只接受已确认的本地字段与唯一目标属性）。',
  invalid_schema: '目标库 schema 不合法或与字段映射不匹配。',
  invalid_fields: '已确认字段取值不合法（标题必填）。',
  unmapped_field:
    '已确认字段中存在非空值没有映射到目标属性，已拒绝写入（不会静默丢弃）。',
  rich_text_too_long:
    '存在超过 Notion 单条 rich-text 2000 字符上限的内容，已拒绝写入（不会静默截断）。',
  invalid_body: '正文不合法（需要字符串）。',
  content_rejected: '正文包含不会被转换的结构，已拒绝写入，避免静默丢内容。',
  media_unsupported:
    '正文包含图片，当前切片不支持媒体解析/上传，已拒绝写入（不会静默丢弃图片）。',
  conversion_failed: '正文无法转换成 Notion 块，已拒绝写入。',
  slice_limit:
    '正文超过单次 pages.create 可提交的块数上限，当前切片拒绝写入（不会先建残页）。',
  unknown:
    'Notion 写入结果未知：未收到可确认的创建响应，请人工核对；不会自动重试。',
  written: '已确认 Notion 页面创建。'
}

const FAILURE_CODE = {
  unauthorized: 'notion_write.unauthorized',
  missing_client: 'notion_write.missing-client',
  invalid_client: 'notion_write.invalid-client',
  invalid_database_id: 'notion_write.database-required',
  invalid_mapping: 'notion_write.mapping-invalid',
  invalid_schema: 'notion_write.schema-invalid',
  invalid_fields: 'notion_write.fields-invalid',
  unmapped_field: 'notion_write.unmapped_field',
  rich_text_too_long: 'notion_write.rich_text_too_long',
  invalid_body: 'notion_write.body-invalid',
  content_rejected: 'notion_write.content-rejected',
  media_unsupported: 'notion_write.media-unsupported',
  conversion_failed: 'notion_write.conversion-failed',
  slice_limit: 'notion_write.slice-limit',
  unknown: 'notion_write.unknown',
  ok: 'notion_write.ok'
}

const DIAGNOSTIC_KEYS = ['severity', 'code', 'line', 'message']
const SEVERITIES = ['error', 'warning', 'info']

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim() !== ''
}

/** 只保留白名单字段的 diagnostic；不含正文与原始异常。 */
function sanitizeDiagnostic(item) {
  if (!isPlainObject(item)) return null
  const clean = {}
  for (const key of DIAGNOSTIC_KEYS) {
    if (item[key] === undefined) continue
    clean[key] = item[key]
  }
  clean.severity = SEVERITIES.includes(clean.severity) ? clean.severity : 'info'
  if (typeof clean.code !== 'string') clean.code = 'diagnostic.unknown'
  if (typeof clean.message !== 'string') clean.message = ''
  if (clean.line !== null && !Number.isInteger(clean.line)) delete clean.line
  return clean
}

function sanitizeDiagnostics(items) {
  if (!Array.isArray(items)) return []
  return items.map(sanitizeDiagnostic).filter(Boolean)
}

function buildResult(status, extra) {
  return Object.assign(
    {
      ok: status === 'written',
      status,
      code: null,
      message: '',
      transport: TRANSPORT_KIND,
      remoteVerified: false,
      notionWritten: status === 'written',
      pageId: null,
      pageUrl: null,
      diagnostics: []
    },
    extra && isPlainObject(extra) ? extra : {}
  )
}

/** 失败结果：写入前拒绝或校验不通过，零 client 调用。 */
function failure(reason, extra) {
  return buildResult('failed', {
    code: FAILURE_CODE[reason],
    message: FAILURE_TEXT[reason],
    ...(extra || {})
  })
}

/** 结果未知：create 已发出（或可能已发出），不能确认是否写入，也绝不重试。 */
function unknown(diagnostics) {
  return buildResult('unknown', {
    code: FAILURE_CODE.unknown,
    message: FAILURE_TEXT.unknown,
    diagnostics: sanitizeDiagnostics(diagnostics)
  })
}

/** 校验注入 client 的最小形状（写入只需要 pages.create）。 */
function isValidClient(client) {
  return Boolean(
    client &&
    typeof client === 'object' &&
    client.pages &&
    typeof client.pages.create === 'function'
  )
}

/**
 * 校验必填输入与映射/字段/schema 结构。只做结构判断，不调用 client。
 * 返回 null 表示通过，否则返回 { reason, extra? }。
 */
function validateInput(source) {
  if (source.authorized !== true) return { reason: 'unauthorized' }
  if (source.client === undefined || source.client === null) {
    return { reason: 'missing_client' }
  }
  if (!isValidClient(source.client)) return { reason: 'invalid_client' }
  if (!nonEmptyString(source.databaseId)) {
    return { reason: 'invalid_database_id' }
  }
  if (source.body !== undefined && typeof source.body !== 'string') {
    return { reason: 'invalid_body' }
  }

  const mappingCheck = validateMapping(source.mapping)
  if (mappingCheck) return mappingCheck

  if (
    !isPlainObject(source.schema) ||
    !isPlainObject(source.schema.properties)
  ) {
    return { reason: 'invalid_schema' }
  }
  if (!isPlainObject(source.fields)) return { reason: 'invalid_fields' }

  const fieldsCheck = validateFields(
    source.fields,
    source.mapping,
    source.schema.properties
  )
  if (fieldsCheck) return fieldsCheck

  if (typeof source.body !== 'string') return { reason: 'invalid_body' }
  return null
}

function validateMapping(mapping) {
  if (!isPlainObject(mapping)) return { reason: 'invalid_mapping' }
  const keys = Object.keys(mapping)
  if (keys.length === 0) return { reason: 'invalid_mapping' }
  const targets = []
  for (const key of keys) {
    if (!FIELD_ORDER.includes(key)) return { reason: 'invalid_mapping' }
    if (!nonEmptyString(mapping[key])) return { reason: 'invalid_mapping' }
    targets.push(mapping[key].trim())
  }
  if (!nonEmptyString(mapping.title)) return { reason: 'invalid_mapping' }
  if (new Set(targets).size !== targets.length) {
    return { reason: 'invalid_mapping' }
  }
  return null
}

function isBlankFieldValue(value) {
  if (value === undefined || value === null) return true
  if (typeof value === 'string' && value.trim() === '') return true
  if (Array.isArray(value) && value.length === 0) return true
  return false
}

/** 已确认字段与 schema 的离线校验；任何不一致都在写入前拒绝。 */
function validateFields(fields, mapping, properties) {
  if (!nonEmptyString(fields.title)) return { reason: 'invalid_fields' }

  // H1：字段有非空值、但没有任何映射目标时，写入会静默丢掉该字段。
  // 遍历 fields 的自有键（含 JSON.parse 得到的 __proto__ 等动态键），
  // 只要非空却找不到非空映射，就在写入前明确拒绝。
  for (const key of Object.keys(fields)) {
    if (isBlankFieldValue(fields[key])) continue
    if (!nonEmptyString(mapping[key])) {
      return { reason: 'unmapped_field', extra: { unmappedFields: [key] } }
    }
  }

  for (const field of FIELD_ORDER) {
    const target = mapping[field]
    if (!nonEmptyString(target)) continue
    const value = fields[field]
    if (isBlankFieldValue(value)) continue

    const property = properties[target.trim()]
    if (!isPlainObject(property) || typeof property.type !== 'string') {
      return { reason: 'invalid_schema' }
    }
    const allowed = FIELD_TYPES[field]
    if (!allowed.includes(property.type)) {
      return { reason: 'invalid_schema' }
    }

    if (property.type === 'select' || property.type === 'multi_select') {
      if (!Array.isArray(property.options) || property.options.length === 0) {
        return { reason: 'invalid_schema' }
      }
      const values =
        property.type === 'multi_select'
          ? Array.isArray(value)
            ? value
            : null
          : [value]
      if (!values) return { reason: 'invalid_fields' }
      if (!values.every(item => property.options.includes(item))) {
        return { reason: 'invalid_schema' }
      }
    }

    if (property.type === 'multi_select' && !Array.isArray(value)) {
      return { reason: 'invalid_fields' }
    }
    if (
      (property.type === 'title' || property.type === 'rich_text') &&
      typeof value !== 'string'
    ) {
      return { reason: 'invalid_fields' }
    }
    if (property.type === 'date') {
      if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
        return { reason: 'invalid_fields' }
      }
    }
  }
  return null
}

/**
 * 以自有可枚举数据属性写入，绕过 `__proto__` 等动态键在普通对象赋值时
 * 触发的原型语义（`obj.__proto__ = x` 会改原型且不产生自有属性）。
 */
function defineOwnProperty(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true
  })
  return target
}

/** 把用户确认的字段按 schema 类型转成 buildPageProperties 需要的结构。 */
function buildConfirmedProperties(fields, mapping, properties) {
  const out = {}
  for (const field of FIELD_ORDER) {
    const target = mapping[field]
    if (!nonEmptyString(target)) continue
    const name = target.trim()
    const value = fields[field]
    if (isBlankFieldValue(value)) continue

    const type = properties[name].type
    if (type === 'title' || type === 'rich_text') {
      defineOwnProperty(out, name, {
        type,
        value: [{ type: 'text', text: { content: String(value) } }]
      })
    } else if (type === 'select') {
      defineOwnProperty(out, name, { type, value: { name: String(value) } })
    } else if (type === 'multi_select') {
      defineOwnProperty(out, name, {
        type,
        value: value.map(item => ({ name: String(item) }))
      })
    } else if (type === 'date') {
      defineOwnProperty(out, name, { type, value: { start: String(value) } })
    }
  }
  return out
}

/**
 * 把正文转成 Notion 块。任何不支持的结构都在调用 client 前失败。
 * 返回 { ok: true, children } 或 { ok: false, result }。
 */
function buildChildren(body) {
  let parsed
  try {
    parsed = parseMarkdown(body)
  } catch (error) {
    return {
      ok: false,
      result: failure('conversion_failed')
    }
  }
  const diagnostics = sanitizeDiagnostics(parsed.diagnostics)
  const parseErrors = diagnostics.filter(item => item.severity === 'error')
  if (parseErrors.length > 0) {
    return {
      ok: false,
      result: failure('content_rejected', { diagnostics })
    }
  }

  // 图片只收集在 parsed.images 里，不会成为块；本切片不做媒体解析/上传，
  // 直接写入会静默丢图，因此在调用 client 前拒绝。
  if (Array.isArray(parsed.images) && parsed.images.length > 0) {
    return {
      ok: false,
      result: failure('media_unsupported', { diagnostics })
    }
  }

  let children
  try {
    children = parsed.blocks.map(block => toNotionBlock(block))
  } catch (error) {
    return {
      ok: false,
      result: failure('conversion_failed', {
        diagnostics: diagnostics.concat([
          {
            severity: 'error',
            code:
              error && typeof error.code === 'string'
                ? error.code
                : 'notion_write.conversion-failed',
            message: FAILURE_TEXT.conversion_failed
          }
        ])
      })
    }
  }

  const nodeCount = countBlockNodes(children)
  if (nodeCount > NOTION_MAX_CHILDREN) {
    return {
      ok: false,
      result: failure('slice_limit', {
        diagnostics,
        limit: {
          maxChildren: NOTION_MAX_CHILDREN,
          actualChildren: nodeCount,
          reason:
            '当前切片只支持一次 pages.create 完整提交，不支持分块 append；不会先创建残页。'
        }
      })
    }
  }

  return { ok: true, children, diagnostics }
}

function isConfirmedPage(response) {
  if (!isPlainObject(response)) return false
  if (!nonEmptyString(response.id)) return false
  if (response.object !== undefined && response.object !== 'page') return false
  return true
}

function pageLink(response) {
  const url = response && response.url
  if (typeof url !== 'string') return null
  if (!/^https?:\/\//i.test(url)) return null
  return url
}

/**
 * 可选的本地超时：create 在超时前没有落定就返回结果未知。
 * 不取消底层请求，也不重试；迟到的成功/失败只被吞掉，避免未处理拒绝。
 */
function runWithTimeout(call, timeoutMs) {
  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    return Promise.resolve()
      .then(call)
      .then(
        value => ({ timedOut: false, value }),
        () => ({
          timedOut: false,
          failed: true
        })
      )
  }
  return new Promise(resolve => {
    let settled = false
    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      resolve({ timedOut: true })
    }, timeoutMs)
    if (timer && typeof timer.unref === 'function') timer.unref()
    Promise.resolve(call()).then(
      value => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ timedOut: false, value })
      },
      () => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ timedOut: false, failed: true })
      }
    )
  })
}

/**
 * 递归查找载荷中任一 rich-text 条目 text.content 超过 Notion 上限。
 * 覆盖字段属性、正文块、表格单元格与 code/image caption 等所有条目。
 * 返回 { actualChars } 或 null；只回传长度，不回传内容。
 */
function findOverlongRichText(node) {
  if (!node || typeof node !== 'object') return null
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findOverlongRichText(item)
      if (found) return found
    }
    return null
  }
  if (
    node.text &&
    typeof node.text === 'object' &&
    typeof node.text.content === 'string' &&
    node.text.content.length > NOTION_MAX_RICH_TEXT
  ) {
    return { actualChars: node.text.content.length }
  }
  for (const key of Object.keys(node)) {
    const found = findOverlongRichText(node[key])
    if (found) return found
  }
  return null
}

/**
 * 把用户确认的正文与字段写入目标 Notion 库（只调用一次 pages.create）。
 *
 * @param {object} input
 * @param {boolean} input.authorized 必须显式为 true 才可能调用 client。
 * @param {object} input.client 注入的 SDK 形状 client（需要 pages.create）。
 * @param {string} input.databaseId 用户确认的目标 database id。
 * @param {object} input.mapping 本地字段 → 目标属性名（只允许已确认字段）。
 * @param {object} input.schema { properties: { [name]: { type, options? } } }。
 * @param {object} input.fields 用户确认的字段值（不含默认状态/类型）。
 * @param {string} input.body 用户确认的 Markdown 正文。
 * @param {number} [input.timeoutMs] 可选的本地等待上限；到点返回结果未知。
 */
async function writeArticleToNotion(input) {
  const source = isPlainObject(input) ? input : {}

  const invalid = validateInput(source)
  if (invalid) return failure(invalid.reason, invalid.extra)

  const built = buildChildren(source.body)
  if (!built.ok) return built.result

  const properties = buildConfirmedProperties(
    source.fields,
    source.mapping,
    source.schema.properties
  )

  let payload
  try {
    payload = buildCreatePayload({
      databaseId: source.databaseId,
      properties,
      children: built.children
    })
  } catch (error) {
    return failure('conversion_failed', { diagnostics: built.diagnostics })
  }

  // M1：字段值与正文派生的每条 rich-text 都必须 ≤ 2000 字符；超限在写入前拒绝。
  const overlong = findOverlongRichText(payload)
  if (overlong) {
    return failure('rich_text_too_long', {
      diagnostics: built.diagnostics,
      limit: {
        maxChars: NOTION_MAX_RICH_TEXT,
        actualChars: overlong.actualChars
      }
    })
  }

  let response
  try {
    const outcome = await runWithTimeout(
      () => source.client.pages.create(payload),
      source.timeoutMs
    )
    if (outcome.timedOut || outcome.failed) {
      return unknown(built.diagnostics)
    }
    response = outcome.value
  } catch (error) {
    // 异常可能含 token/正文/请求体：不上抛、不重试，按结果未知关闭。
    return unknown(built.diagnostics)
  }

  if (!isConfirmedPage(response)) {
    return unknown(built.diagnostics)
  }

  return buildResult('written', {
    code: FAILURE_CODE.ok,
    message: FAILURE_TEXT.written,
    notionWritten: true,
    pageId: response.id,
    pageUrl: pageLink(response),
    diagnostics: built.diagnostics
  })
}

/**
 * 注入式工厂：客户端只从构造参数进入，不读 env/磁盘/网络。
 */
function createNotionWriter(options = {}) {
  const injected = isPlainObject(options) ? options.client : null
  return {
    transport: TRANSPORT_KIND,
    hasClient: isValidClient(injected),
    write: input =>
      writeArticleToNotion(
        isPlainObject(input) && input.client === undefined && injected
          ? Object.assign({}, input, { client: injected })
          : input
      )
  }
}

module.exports = {
  FAILURE_CODE,
  FAILURE_TEXT,
  NOTION_MAX_CHILDREN,
  NOTION_MAX_RICH_TEXT,
  TRANSPORT_KIND,
  createNotionWriter,
  isValidClient,
  sanitizeDiagnostic,
  sanitizeDiagnostics,
  validateInput,
  writeArticleToNotion
}
