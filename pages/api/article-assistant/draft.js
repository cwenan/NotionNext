import {
  guardApi,
  isJsonContentType,
  isPlainObject,
  sendJson
} from '@/lib/article-assistant/http'
import { buildMetadataDraft } from '@/lib/article-assistant/metadata-draft'
import { MAX_ARTICLE_BYTES } from '@/lib/article-assistant/path-safety'

/**
 * 本地字段草稿 API（POST /api/article-assistant/draft）。
 *
 * 只把未保存的正文与表单值交给纯函数 buildMetadataDraft，返回可审核的字段
 * 草稿：不写文件、不读写配置、不读环境变量、不联网、不调用 AI / Notion。
 * 所有 readiness 都来自纯函数，永远是 schemaVerified=false、readyToSubmit=false、
 * remoteState='unknown'：本接口不能证明字段可提交，也不知道远端状态。
 */

// 与 document.js 相同的做法：自己读原始请求体，让回环/同源/限流 guard 在解析
// 之前执行；超限请求体不会绕过本接口的 no-store 与安全头。
export const config = {
  api: {
    bodyParser: false
  }
}

// 原始请求体上限沿用 document POST 的 8 MiB：1 MiB 正文 JSON 转义后最多约 6x
// 膨胀，仍在界内；但任何超过此值的请求体在解析前就被拒绝。
const MAX_RAW_BODY_BYTES = 8 * 1024 * 1024

// 单个表单文本字段的字节上限。足够容纳标题/摘要/路径，又避免客户端用超大字段
// 撑大解析与响应。
const MAX_FIELD_BYTES = 16 * 1024
const MAX_TAGS = 100
const MAX_URL_OPTION_BYTES = 2048
const MAX_CATEGORY_PREFIX_ENTRIES = 100

const FIELD_KEYS = [
  'id',
  'title',
  'slug',
  'summary',
  'category',
  'tags',
  'date',
  'cover'
]
const TEXT_FIELD_KEYS = [
  'id',
  'title',
  'slug',
  'summary',
  'category',
  'date',
  'cover'
]
const TOP_LEVEL_KEYS = ['body', 'fields', 'options']
const OPTION_KEYS = [
  'siteUrl',
  'postUrlPrefix',
  'categoryPrefixMap',
  'pseudoStatic',
  'registeredSlug'
]
const READINESS = {
  schemaVerified: false,
  readyToSubmit: false,
  remoteState: 'unknown'
}

async function readBoundedBody(req, maxBytes) {
  let total = 0
  const chunks = []
  try {
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buffer.length
      if (total > maxBytes) return { ok: false, code: 'body_too_large' }
      chunks.push(buffer)
    }
  } catch (error) {
    return { ok: false, code: 'invalid_body' }
  }
  return { ok: true, buffer: Buffer.concat(chunks) }
}

async function readJsonBody(req, maxBytes) {
  const read = await readBoundedBody(req, maxBytes)
  if (!read.ok) return read
  if (read.buffer.length === 0) return { ok: false, code: 'invalid_body' }

  const text = read.buffer.toString('utf8')
  if (!Buffer.from(text, 'utf8').equals(read.buffer)) {
    return { ok: false, code: 'invalid_body' }
  }

  try {
    return { ok: true, body: JSON.parse(text) }
  } catch (error) {
    return { ok: false, code: 'invalid_body' }
  }
}

function byteLength(value) {
  return Buffer.byteLength(value, 'utf8')
}

function hasOnlyKeys(object, allowed) {
  const keys = Object.keys(object)
  return (
    keys.length <= allowed.length && keys.every(key => allowed.includes(key))
  )
}

function invalidSchema(res, message) {
  return sendJson(res, 400, {
    ok: false,
    error: 'invalid_schema',
    message
  })
}

// fields 只做结构校验：白名单键、类型与尺寸。字段值本身的语义（日期格式、
// tags 内容、类型异常）交给纯函数分类，保证手填值优先并如实标出 invalid/pending。
function validateFields(res, fields) {
  if (!isPlainObject(fields)) {
    return {
      ok: false,
      response: invalidSchema(res, 'fields 必须是 JSON 对象。')
    }
  }
  if (!hasOnlyKeys(fields, FIELD_KEYS)) {
    return {
      ok: false,
      response: invalidSchema(res, `fields 只能包含 ${FIELD_KEYS.join('、')}。`)
    }
  }

  for (const key of TEXT_FIELD_KEYS) {
    const value = fields[key]
    if (value === undefined) continue
    if (typeof value === 'string' && byteLength(value) > MAX_FIELD_BYTES) {
      return {
        ok: false,
        response: sendJson(res, 413, {
          ok: false,
          error: 'field_too_large',
          message: `${key} 超过 ${MAX_FIELD_BYTES} 字节上限。`
        })
      }
    }
  }

  if (fields.tags !== undefined) {
    if (Array.isArray(fields.tags)) {
      if (fields.tags.length > MAX_TAGS) {
        return {
          ok: false,
          response: sendJson(res, 413, {
            ok: false,
            error: 'field_too_large',
            message: `tags 最多 ${MAX_TAGS} 项。`
          })
        }
      }
      for (const tag of fields.tags) {
        if (typeof tag === 'string' && byteLength(tag) > MAX_FIELD_BYTES) {
          return {
            ok: false,
            response: sendJson(res, 413, {
              ok: false,
              error: 'field_too_large',
              message: `tags 单项超过 ${MAX_FIELD_BYTES} 字节上限。`
            })
          }
        }
      }
    }
  }

  return { ok: true }
}

// options 只允许既有 URL preview 选项，且只做类型/尺寸白名单；客户端传来的
// URL 选项是“推算参数”，不是已发布验证结果（响应里 url.verified 永远是 false）。
function validateOptions(res, options) {
  if (!isPlainObject(options)) {
    return {
      ok: false,
      response: invalidSchema(res, 'options 必须是 JSON 对象。')
    }
  }
  if (!hasOnlyKeys(options, OPTION_KEYS)) {
    return {
      ok: false,
      response: invalidSchema(
        res,
        `options 只能包含 ${OPTION_KEYS.join('、')}。`
      )
    }
  }

  for (const key of ['siteUrl', 'postUrlPrefix', 'registeredSlug']) {
    const value = options[key]
    if (value === undefined) continue
    if (typeof value !== 'string') {
      return {
        ok: false,
        response: invalidSchema(res, `options.${key} 必须是字符串。`)
      }
    }
    if (byteLength(value) > MAX_URL_OPTION_BYTES) {
      return {
        ok: false,
        response: sendJson(res, 413, {
          ok: false,
          error: 'options_too_large',
          message: `options.${key} 超过 ${MAX_URL_OPTION_BYTES} 字节上限。`
        })
      }
    }
  }

  if (
    options.pseudoStatic !== undefined &&
    typeof options.pseudoStatic !== 'boolean'
  ) {
    return {
      ok: false,
      response: invalidSchema(res, 'options.pseudoStatic 必须是布尔值。')
    }
  }

  if (options.categoryPrefixMap !== undefined) {
    const map = options.categoryPrefixMap
    if (!isPlainObject(map)) {
      return {
        ok: false,
        response: invalidSchema(res, 'options.categoryPrefixMap 必须是对象。')
      }
    }
    const entries = Object.entries(map)
    if (entries.length > MAX_CATEGORY_PREFIX_ENTRIES) {
      return {
        ok: false,
        response: sendJson(res, 413, {
          ok: false,
          error: 'options_too_large',
          message: `options.categoryPrefixMap 最多 ${MAX_CATEGORY_PREFIX_ENTRIES} 项。`
        })
      }
    }
    for (const [key, value] of entries) {
      if (typeof value !== 'string') {
        return {
          ok: false,
          response: invalidSchema(
            res,
            'options.categoryPrefixMap 的值必须是字符串。'
          )
        }
      }
      if (
        byteLength(key) > MAX_URL_OPTION_BYTES ||
        byteLength(value) > MAX_URL_OPTION_BYTES
      ) {
        return {
          ok: false,
          response: sendJson(res, 413, {
            ok: false,
            error: 'options_too_large',
            message: `options.categoryPrefixMap 单项超过 ${MAX_URL_OPTION_BYTES} 字节上限。`
          })
        }
      }
    }
  }

  return { ok: true }
}

async function handlePost(req, res) {
  const guarded = guardApi(req, res, {
    method: 'POST',
    allow: ['POST'],
    requireSameOrigin: true,
    rateLimit: 'preview'
  })
  if (!guarded.ok) return

  if (!isJsonContentType(req.headers['content-type'])) {
    return sendJson(res, 415, {
      ok: false,
      error: 'unsupported_media_type',
      message: '请求体必须是 application/json。'
    })
  }

  const contentLength = Number(req.headers['content-length'] || 0)
  if (Number.isFinite(contentLength) && contentLength > MAX_RAW_BODY_BYTES) {
    return sendJson(res, 413, {
      ok: false,
      error: 'body_too_large',
      message: '请求体过大。'
    })
  }

  const parsed = await readJsonBody(req, MAX_RAW_BODY_BYTES)
  if (!parsed.ok) {
    if (parsed.code === 'body_too_large') {
      return sendJson(res, 413, {
        ok: false,
        error: 'body_too_large',
        message: '请求体过大。'
      })
    }
    return sendJson(res, 400, {
      ok: false,
      error: 'invalid_body',
      message: '请求体必须是合法的 JSON 对象。'
    })
  }

  const body = parsed.body
  if (!isPlainObject(body)) {
    return sendJson(res, 400, {
      ok: false,
      error: 'invalid_body',
      message: '请求体必须是 JSON 对象。'
    })
  }

  if (!hasOnlyKeys(body, TOP_LEVEL_KEYS)) {
    return invalidSchema(res, '请求体只能包含 body、fields、options。')
  }
  if (typeof body.body !== 'string') {
    return invalidSchema(res, 'body 必须是字符串。')
  }
  if (body.fields === undefined) {
    return invalidSchema(res, '缺少 fields。')
  }

  const fields = validateFields(res, body.fields)
  if (!fields.ok) return

  let options = {}
  if (body.options !== undefined) {
    const checked = validateOptions(res, body.options)
    if (!checked.ok) return
    options = body.options
  }

  if (byteLength(body.body) > MAX_ARTICLE_BYTES) {
    return sendJson(res, 413, {
      ok: false,
      error: 'article_too_large',
      message: '正文超过 1 MB 上限。'
    })
  }

  const draft = buildMetadataDraft(
    { body: body.body, fields: body.fields },
    options
  )

  // 正文不回显：它已在客户端手里，回显只会在控制字符密集时放大响应，也扩大
  // 不该离开本地页面的文本副本。这里的字段只来自纯函数输出。
  return sendJson(res, 200, {
    ok: true,
    source: 'offline_deterministic',
    draft: {
      fields: draft.fields,
      pending: draft.pending,
      diagnostics: draft.diagnostics,
      url: draft.url,
      readiness: READINESS,
      algorithm: draft.algorithm,
      summaryHash: draft.summaryHash,
      notes: draft.notes
    },
    note: '字段草稿仅按本地确定性规则生成：未校验 Notion schema、未提交、未查询远端，正文未发送到任何 AI 或外部服务。'
  })
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return sendJson(res, 405, {
      ok: false,
      error: 'method_not_allowed',
      message: '仅支持 POST。'
    })
  }

  return handlePost(req, res)
}
