import { sendJson } from '@/lib/article-assistant/http'
import { guardRemoteApi } from '@/lib/article-assistant/remote-guard'
import {
  getNotionSettings,
  FAILURE_CODE as CREDENTIAL_FAILURE
} from '@/lib/article-assistant/server-credentials'
import { createNotionClient } from '@/lib/article-assistant/notion-client'
import { runSchemaPreflight, PreflightError } from '@/scripts/publish-articles/lib/preflight'
import { writeArticleToNotion } from '@/lib/article-assistant/notion-write'
import { DEFAULT_PROPERTY_MAPPING, DEFAULT_VALUE_MAPPING } from '@/scripts/publish-articles/lib/mapping'
import {
  isJsonContentType,
  isPlainObject,
  readJsonBody
} from '@/lib/article-assistant/request-body'

/**
 * POST /api/article-assistant/publish
 *
 * 显式发布到 Notion。浏览器只传 fields + body；Notion token 与 database id 全部来自
 * 服务端环境变量，密钥不下发浏览器、不写日志、不回显。
 *
 * 流程（全部失败关闭）：
 * 1. remote guard 鉴权（公网需密码门）。
 * 2. 读取服务端 env 凭据；缺失返回 503，不发起任何网络请求。
 * 3. 建真实 Notion client（惰性 require SDK）。
 * 4. databases.retrieve 读目标库 schema，校验字段映射与选项是否匹配；不匹配即拒绝。
 * 5. writeArticleToNotion 一次 pages.create；不重试；结果不确定时如实返回 unknown。
 * 6. 响应只含 pageId/pageUrl 与稳定 code，不含 token、正文或原始异常。
 *
 * 注意：mapping 用项目默认值（title/slug/summary/category/tags/date/status/type）。
 * 目标库列名必须与默认映射一致，否则 preflight 会拒绝并给出诊断，不会静默丢字段。
 */
export const config = {
  api: {
    bodyParser: false
  }
}

const MAX_RAW_BODY_BYTES = 2 * 1024 * 1024
const TOP_LEVEL_KEYS = ['fields', 'body']
// 注意：cover 不在此列——本地封面无法上传，且不在默认属性映射里，
// 带上非空 cover 会被 writer 以 unmapped_field 拒绝。
const FIELD_KEYS = [
  'title',
  'slug',
  'summary',
  'category',
  'tags',
  'date',
  'status',
  'type'
]

function errorResponse(res, status, code, message, extra) {
  return sendJson(res, status, {
    ok: false,
    error: code,
    message,
    ...(extra && isPlainObject(extra) ? extra : {})
  })
}

function badRequest(res, code, message) {
  return errorResponse(res, 400, code, message)
}

function normalizeFields(raw) {
  const out = {}
  for (const key of FIELD_KEYS) {
    const value = raw[key]
    if (key === 'tags') {
      out[key] = Array.isArray(value)
        ? value.map(item => String(item).trim()).filter(Boolean).slice(0, 100)
        : []
      continue
    }
    out[key] = value === undefined || value === null ? '' : String(value)
  }
  // 发布固定使用默认映射的 status_publish / type_post 值。
  out.status = DEFAULT_VALUE_MAPPING.status_publish
  out.type = DEFAULT_VALUE_MAPPING.type_post
  return out
}

export default async function handler(req, res) {
  const guarded = guardRemoteApi(req, res, {
    method: 'POST',
    allow: ['POST'],
    requireSameOrigin: true,
    rateLimit: 'configPost'
  })
  if (!guarded.ok) return

  if (!isJsonContentType(req.headers['content-type'])) {
    return errorResponse(res, 415, 'unsupported_media_type', '请求体必须是 application/json。')
  }
  const contentLength = Number(req.headers['content-length'] || 0)
  if (Number.isFinite(contentLength) && contentLength > MAX_RAW_BODY_BYTES) {
    return errorResponse(res, 413, 'body_too_large', '请求体过大。')
  }

  const parsed = await readJsonBody(req, MAX_RAW_BODY_BYTES)
  if (!parsed.ok) {
    if (parsed.code === 'body_too_large') {
      return errorResponse(res, 413, 'body_too_large', '请求体过大。')
    }
    return badRequest(res, 'invalid_body', '请求体必须是合法的 JSON 对象。')
  }
  const body = parsed.body
  if (Object.keys(body).some(key => !TOP_LEVEL_KEYS.includes(key))) {
    return badRequest(res, 'invalid_schema', '请求体只能包含 fields 与 body。')
  }
  if (!isPlainObject(body.fields)) {
    return badRequest(res, 'invalid_fields', 'fields 必须是对象。')
  }
  if (typeof body.body !== 'string' || body.body.trim() === '') {
    return badRequest(res, 'invalid_body', '正文不能为空。')
  }
  const fields = normalizeFields(body.fields)
  if (!fields.title.trim()) {
    return badRequest(res, 'invalid_fields', '标题不能为空，无法发布。')
  }

  const credentials = getNotionSettings()
  if (!credentials.ok) {
    return errorResponse(
      res,
      503,
      credentials.code === CREDENTIAL_FAILURE.notion_missing
        ? 'notion_not_configured'
        : 'notion_config_invalid',
      credentials.message
    )
  }

  let client
  try {
    client = createNotionClient({ token: credentials.settings.token })
  } catch (error) {
    return errorResponse(res, 503, 'notion_client_unavailable', 'Notion 客户端不可用，未发布。')
  }

  // 读远端 schema 并校验字段映射；任何不匹配都在写入前拒绝。
  let schemaResult
  try {
    schemaResult = await runSchemaPreflight({
      client,
      source: 'live',
      databaseId: credentials.settings.databaseId,
      mapping: DEFAULT_PROPERTY_MAPPING,
      values: DEFAULT_VALUE_MAPPING,
      article: { frontmatter: fields },
      schemaAllowlist: null
    })
  } catch (error) {
    const code = error instanceof PreflightError ? error.code : 'preflight_error'
    const message =
      error instanceof PreflightError
        ? '目标数据库校验未通过，未发布。请检查 integration 是否已授权该库、列名是否与默认映射一致。'
        : '目标数据库校验失败，未发布。'
    const diagnostics =
      error instanceof PreflightError && Array.isArray(error.details)
        ? error.details
            .filter(item => typeof item === 'string')
            .map(item => ({
              severity: 'error',
              code,
              message: item.slice(0, 500)
            }))
        : []
    return errorResponse(res, 409, code, message, { diagnostics })
  }

  if (!schemaResult.ok) {
    return errorResponse(res, 409, 'notion_schema_mismatch', '目标数据库结构与字段不匹配，未发布。', {
      diagnostics: schemaResult.diagnostics || []
    })
  }

  // 用远端真实 schema 写入。
  let result
  try {
    result = await writeArticleToNotion({
      authorized: true,
      client,
      databaseId: credentials.settings.databaseId,
      mapping: DEFAULT_PROPERTY_MAPPING,
      schema: { properties: schemaResult.allowlist.properties },
      fields,
      body: body.body,
      timeoutMs: 20 * 1000
    })
  } catch (error) {
    return errorResponse(res, 502, 'notion_write_failed', 'Notion 写入失败，请稍后核对。')
  }

  if (!result.ok) {
    const status = result.status === 'unknown' ? 504 : 422
    return sendJson(res, status, {
      ok: false,
      error: result.code || 'notion_write_failed',
      message: result.message || '未发布到 Notion。',
      pageId: null,
      pageUrl: null
    })
  }

  return sendJson(res, 200, {
    ok: true,
    pageId: result.pageId,
    pageUrl: result.pageUrl,
    note: '已创建 Notion 页面。站点数据刷新后（默认 60 秒）文章会出现在博客上。'
  })
}
