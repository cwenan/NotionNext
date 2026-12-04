import { sendJson } from '@/lib/article-assistant/http'
import { guardRemoteApi } from '@/lib/article-assistant/remote-guard'
import {
  getAiSettings,
  FAILURE_CODE as CREDENTIAL_FAILURE
} from '@/lib/article-assistant/server-credentials'
import { createAiTransport } from '@/lib/article-assistant/ai-transport'
import { createAiProviderAdapter } from '@/lib/article-assistant/ai-provider-adapter'
import {
  isJsonContentType,
  isPlainObject,
  readJsonBody
} from '@/lib/article-assistant/request-body'

/**
 * POST /api/article-assistant/ai-fill
 *
 * AI 自动填表。浏览器只传正文与现有字段；AI 的 endpoint/model/key 全部来自服务端
 * 环境变量，密钥不会下发浏览器、不写日志、不回显。
 *
 * - 鉴权走 remote guard（公网需密码门）。
 * - 生成逻辑复用 ai-provider-adapter（fail-closed、响应白名单），
 *   transport 用受限的 https 实现，只发往已校验的 endpoint。
 * - 只把空字段交给 AI 结果补齐，手填字段不被覆盖（由页面负责合并）；
 *   这里只返回 AI 生成的草稿字段，不修改任何本地文件。
 * - 返回体只含白名单字段 + 脱敏 readiness，不含正文、endpoint 或 key。
 */
export const config = {
  api: {
    bodyParser: false
  }
}

const MAX_RAW_BODY_BYTES = 2 * 1024 * 1024
const ALLOWED_FIELDS = ['title', 'summary', 'tags', 'category']
const TOP_LEVEL_KEYS = ['body', 'fields']

function errorResponse(res, status, code, message) {
  return sendJson(res, status, { ok: false, error: code, message })
}

function badRequest(res, code, message) {
  return errorResponse(res, 400, code, message)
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
  const bodyKeys = Object.keys(body)
  if (bodyKeys.some(key => !TOP_LEVEL_KEYS.includes(key))) {
    return badRequest(res, 'invalid_schema', '请求体只能包含 body 与 fields。')
  }
  if (typeof body.body !== 'string' || body.body.trim() === '') {
    return badRequest(res, 'invalid_body', '正文不能为空。')
  }

  const credentials = getAiSettings()
  if (!credentials.ok) {
    return errorResponse(
      res,
      503,
      credentials.code === CREDENTIAL_FAILURE.ai_invalid
        ? 'ai_config_invalid'
        : 'ai_not_configured',
      credentials.message
    )
  }

  let transport
  try {
    transport = createAiTransport(credentials.settings)
  } catch (error) {
    return errorResponse(res, 503, 'ai_transport_unavailable', 'AI 服务暂不可用，未生成草稿。')
  }

  let result
  try {
    const adapter = createAiProviderAdapter({ transport })
    result = await adapter.generateDraft({
      body: body.body,
      settings: {
        endpoint: credentials.settings.endpoint,
        protocol: credentials.settings.protocol,
        model: credentials.settings.model,
        key: credentials.settings.key
      }
    })
  } catch (error) {
    return errorResponse(res, 502, 'ai_call_failed', 'AI 调用失败，未生成草稿。')
  }

  if (!result.ok) {
    const status = result.status === 'transport_error' ? 502 : 422
    return sendJson(res, status, {
      ok: false,
      error: `ai_${result.status || 'failed'}`,
      message: result.message || 'AI 未返回可用草稿。',
      fields: {}
    })
  }

  // 只回白名单字段，绝不回传正文、endpoint 或 key。
  const fields = {}
  for (const key of ALLOWED_FIELDS) {
    const entry = result.fields && result.fields[key]
    if (entry && entry.value !== undefined) {
      fields[key] = entry.value
    }
  }
  return sendJson(res, 200, {
    ok: true,
    fields,
    note: 'AI 草稿仅供参考；未写入任何文件，也未发布到 Notion。请检查后再保存。'
  })
}
