'use strict'

const {
  runSchemaPreflight
} = require('../../scripts/publish-articles/lib/preflight')

/**
 * 只读 schema preflight 的本地集成适配层（离线 fixture，纯逻辑）。
 *
 * 复用旧流水线 scripts/publish-articles/lib/preflight.js（runSchemaPreflight），
 * 但不走 live-client.js 的真实 client 工厂：本层从不 require('@notionhq/client')、
 * 不读取任何环境变量、不读磁盘、不发网络请求。
 *
 * 安全边界：
 * - 失败关闭：只有 `authorized === true` 且注入了 SDK 形状 client
 *   （databases.retrieve）时才会调用 runSchemaPreflight；其余情况一律不发调用。
 * - 默认无 client、无 SDK、无 env、无网络；未满足条件时返回固定 code + 固定文案。
 * - 即使满足条件，也只在注入的 fixture client 上工作，因此结果永远标注
 *   transport: 'injected_fixture'、remoteVerified: false、publishReady: false；
 *   若 preflight 内部把 remoteVerified 置为 true（source: 'live'），对外统一
 *   sanitize 为 false 并标注 verifiedSource: 'fixture'。
 * - schema 校验有 error 时失败关闭（ok: false），不冒充可写/可发布。
 * - preflight 抛出的异常（可能含 token/正文/请求体）一律不上抛、不回显，
 *   只映射成稳定的 code 与固定文案。
 * - 对外只保留白的 properties 与 diagnostics 字段，供 UI 安全渲染。
 */

const TRANSPORT_KIND = 'injected_fixture'
const VERIFIED_SOURCE = 'fixture'

const FAILURE_TEXT = {
  unauthorized: '未获得显式授权，不会读取 Notion schema。',
  missing_client: '未注入 Notion client，本模块不会发起真实请求。',
  invalid_client:
    '注入的 Notion client 形状不合法（需要 databases.retrieve）。',
  invalid_database_id: '缺少用户确认的目标 database id。',
  invalid_mapping: '字段映射/mapping 取值不合法。',
  invalid_values: '字段取值映射不合法。',
  invalid_article: '文章数据不合法（需要 frontmatter）。',
  invalid_schema_allowlist: '本地 schema allowlist 结构不合法。',
  preflight_rejected: 'schema preflight 未通过，禁止写入/发布。',
  preflight_exception: 'schema preflight 异常，已安全失败。'
}

// 固定失败 code（稳定、与文案分离，方便调用点分类而不解析文本）。
const FAILURE_CODE = {
  unauthorized: 'notion_preflight.unauthorized',
  missing_client: 'notion_preflight.missing-client',
  invalid_client: 'notion_preflight.invalid-client',
  invalid_database_id: 'notion_preflight.database-required',
  invalid_mapping: 'notion_preflight.mapping-invalid',
  invalid_values: 'notion_preflight.values-invalid',
  invalid_article: 'notion_preflight.article-invalid',
  invalid_schema_allowlist: 'notion_preflight.schema-allowlist-invalid',
  preflight_rejected: 'notion_preflight.rejected',
  preflight_exception: 'notion_preflight.exception'
}

// schema preflight 自身抛出的稳定 code 白名单；白名单之外只保留分类 code。
const PREFLIGHT_ERROR_CODES = [
  'preflight.database-required',
  'preflight.client-invalid',
  'preflight.remote-fetch-failed',
  'preflight.remote-schema-invalid'
]

// 对外保留的 diagnostic 字段白名单（不含任何原始错误/正文/请求体）。
const DIAGNOSTIC_KEYS = [
  'severity',
  'code',
  'file',
  'line',
  'message',
  'suggestion'
]
const SEVERITIES = ['error', 'warning', 'info']

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** 只读就绪事实：注入 fixture 永远不是真实远端核验，也不代表可发布。 */
function buildReadiness() {
  return {
    transport: TRANSPORT_KIND,
    verifiedSource: VERIFIED_SOURCE,
    remoteVerified: false,
    notionWritten: false,
    publishReady: false
  }
}

/** 固定失败结果：不含 client/异常原文/token/正文。 */
function failure(reason, extra) {
  return Object.assign(
    {
      ok: false,
      status: 'failed',
      code: FAILURE_CODE[reason],
      message: FAILURE_TEXT[reason]
    },
    buildReadiness(),
    extra && isPlainObject(extra) ? extra : {}
  )
}

/** 只保留白名单字段的 diagnostic；未知 severity 收敛为 info。 */
function sanitizeDiagnostic(item) {
  if (!isPlainObject(item)) return null
  const clean = {}
  for (const key of DIAGNOSTIC_KEYS) {
    if (item[key] === undefined) continue
    if (key === 'severity') {
      clean.severity = SEVERITIES.includes(item.severity)
        ? item.severity
        : 'info'
      continue
    }
    clean[key] = item[key]
  }
  if (!clean.severity) clean.severity = 'info'
  if (typeof clean.code !== 'string') clean.code = 'diagnostic.unknown'
  if (typeof clean.message !== 'string') clean.message = ''
  return clean
}

function sanitizeDiagnostics(diagnostics) {
  if (!Array.isArray(diagnostics)) return []
  return diagnostics.map(sanitizeDiagnostic).filter(Boolean)
}

/** 只保留 { type, options? } 的属性结构；丢弃 id/name/颜色等无关字段。 */
function sanitizeProperties(properties) {
  if (!isPlainObject(properties)) return null
  const out = {}
  for (const [name, property] of Object.entries(properties)) {
    if (!isPlainObject(property) || typeof property.type !== 'string') continue
    const entry = { type: property.type }
    if (Array.isArray(property.options)) {
      entry.options = property.options.filter(
        option => typeof option === 'string'
      )
    }
    out[name] = entry
  }
  return out
}

function hasError(diagnostics) {
  return diagnostics.some(item => item && item.severity === 'error')
}

/** 校验注入 client 的最小形状（只读 databases.retrieve）。 */
function isValidClient(client) {
  return Boolean(
    client &&
    typeof client === 'object' &&
    client.databases &&
    typeof client.databases.retrieve === 'function'
  )
}

/**
 * 校验必填输入。只做结构判断，不读取任何全局状态。
 * 返回 null 表示通过，否则返回 { reason, field? }。
 */
function validateInput(source) {
  if (source.authorized !== true) return { reason: 'unauthorized' }
  if (source.client === undefined || source.client === null) {
    return { reason: 'missing_client' }
  }
  if (!isValidClient(source.client)) return { reason: 'invalid_client' }
  if (
    typeof source.databaseId !== 'string' ||
    source.databaseId.trim() === ''
  ) {
    return { reason: 'invalid_database_id' }
  }
  if (!isPlainObject(source.mapping)) return { reason: 'invalid_mapping' }
  if (!isPlainObject(source.values)) return { reason: 'invalid_values' }
  if (
    !isPlainObject(source.article) ||
    !isPlainObject(source.article.frontmatter)
  ) {
    return { reason: 'invalid_article' }
  }
  const allowlist = source.schemaAllowlist
  if (
    allowlist !== undefined &&
    allowlist !== null &&
    !isPlainObject(allowlist)
  ) {
    return { reason: 'invalid_schema_allowlist' }
  }
  return null
}

/**
 * 只读 schema preflight 适配入口（失败关闭）。
 *
 * @param {object} input
 * @param {boolean} [input.authorized] 必须显式为 true 才可能调用 client。
 * @param {object} [input.client] SDK 形状 client（测试用注入 fake）。
 * @param {string} input.databaseId 用户确认的目标 database id。
 * @param {object} input.mapping 字段映射（fixture 显式提供）。
 * @param {object} input.values 字段取值映射。
 * @param {object} input.article loadArticle() 形状的文章数据。
 * @param {object|null} [input.schemaAllowlist] 本地 allowlist，仅做交叉核对。
 */
async function inspectSchemaPreflight(input) {
  const source = isPlainObject(input) ? input : {}

  const invalid = validateInput(source)
  if (invalid) {
    return failure(invalid.reason)
  }

  let result
  try {
    result = await runSchemaPreflight({
      client: source.client,
      source: 'live',
      databaseId: source.databaseId,
      mapping: source.mapping,
      values: source.values,
      article: source.article,
      schemaAllowlist: source.schemaAllowlist || null
    })
  } catch (error) {
    // 原始错误可能含 token/正文/请求体/URL：不上抛、不回显，只给稳定 code。
    const reason =
      error && PREFLIGHT_ERROR_CODES.includes(error.code)
        ? error.code
        : FAILURE_CODE.preflight_exception
    return failure('preflight_exception', { reason })
  }

  const diagnostics = sanitizeDiagnostics(result && result.diagnostics)
  const properties =
    result && result.allowlist
      ? sanitizeProperties(result.allowlist.properties)
      : null
  const ok = Boolean(result && result.ok) && !hasError(diagnostics)

  return {
    // 注入 fixture + 不可发布：无论 preflight 内部声称什么，对外都收敛。
    ok,
    status: ok ? 'schema_checked' : 'blocked',
    code: ok ? 'notion_preflight.ok' : FAILURE_CODE.preflight_rejected,
    message: ok
      ? '已用注入的 fixture client 读取 schema 并交叉校验（不代表真实远端核验）。'
      : FAILURE_TEXT.preflight_rejected,
    ...buildReadiness(),
    databaseId: source.databaseId,
    // 确实读取了注入 client 的 schema，但来自 fixture，不算远端核验。
    remoteSchemaFetched: true,
    payloadVerified: Boolean(
      result && result.payload && result.payload.verified
    ),
    properties,
    diagnostics
  }
}

function createNotionPreflightAdapter(options = {}) {
  const injected = isPlainObject(options) ? options.client : null
  return {
    transport: TRANSPORT_KIND,
    hasClient: isValidClient(injected),
    inspect: input =>
      inspectSchemaPreflight(
        isPlainObject(input) && input.client === undefined && injected
          ? Object.assign({}, input, { client: injected })
          : input
      )
  }
}

module.exports = {
  FAILURE_CODE,
  FAILURE_TEXT,
  TRANSPORT_KIND,
  VERIFIED_SOURCE,
  buildReadiness,
  createNotionPreflightAdapter,
  inspectSchemaPreflight,
  sanitizeDiagnostic,
  sanitizeDiagnostics,
  sanitizeProperties,
  validateInput
}
