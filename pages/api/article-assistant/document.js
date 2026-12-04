import { readConfig } from '@/lib/article-assistant/config-store'
import {
  readArticleDocument,
  saveArticleDocument
} from '@/lib/article-assistant/articles'
import {
  applySecurityHeaders,
  guardApi,
  isJsonContentType,
  isPlainObject,
  sendJson
} from '@/lib/article-assistant/http'
import {
  MAX_ARTICLE_BYTES,
  MAX_DIR_NAME_LENGTH,
  isSafeDirName,
  resolveExistingDirectory
} from '@/lib/article-assistant/path-safety'

const MAX_DOCUMENT_BODY_BYTES = 8 * 1024 * 1024
// A valid, savable 1 MiB article can expand up to ~6x when JSON-escaped
// (every 0x00-0x1F byte becomes a six-byte \u00XX escape). Allow the document
// read response a bounded budget for that expansion while keeping every other
// route on the global 4 MiB default in lib/article-assistant/http.
const MAX_DOCUMENT_RESPONSE_BYTES = 8 * 1024 * 1024
const BASE_HASH_PATTERN = /^[0-9a-f]{64}$/i

// Read the raw request body ourselves so the loopback/origin/rate-limit guard
// runs before any parsing, and an oversized body can never be rejected by the
// framework outside this API's no-store/security headers.
export const config = {
  api: {
    bodyParser: false
  }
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

function sendDocumentJson(res, status, body) {
  applySecurityHeaders(res)

  let payload
  try {
    payload = JSON.stringify(body)
  } catch (error) {
    status = 500
    payload = JSON.stringify({
      ok: false,
      error: 'internal_error',
      message: '响应序列化失败。'
    })
  }

  if (Buffer.byteLength(payload, 'utf8') > MAX_DOCUMENT_RESPONSE_BYTES) {
    status = 413
    payload = JSON.stringify({
      ok: false,
      error: 'response_too_large',
      message: '响应超过允许的大小。'
    })
  }

  if (res.status && typeof res.status === 'function') res.status(status)
  else res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(payload)
  return payload
}

function readDirQuery(req) {
  const raw = req.query && req.query.dir
  if (Array.isArray(raw)) return { ok: false, code: 'invalid_dir' }
  if (typeof raw === 'string') return { ok: true, dir: raw }
  return { ok: false, code: 'missing_dir' }
}

function sendDocumentError(res, result) {
  switch (result.code) {
    case 'invalid_dir':
    case 'invalid_markdown':
      return sendJson(res, 400, {
        ok: false,
        error: result.code,
        message: 'dir 必须是待发布根目录下的单级目录名。'
      })
    case 'article_too_large':
      return sendJson(res, 413, {
        ok: false,
        error: 'article_too_large',
        message: 'article.md 超过 1 MB 上限。'
      })
    case 'invalid_encoding':
      return sendJson(res, 422, {
        ok: false,
        error: 'invalid_encoding',
        message: 'article.md 不是有效的 UTF-8 文本。'
      })
    case 'not_found':
      return sendJson(res, 404, {
        ok: false,
        error: 'not_found',
        message: '未找到该文章目录或 article.md。'
      })
    case 'unsafe_entry':
    case 'outside_root':
      return sendJson(res, 404, {
        ok: false,
        error: 'not_found',
        message: '未找到可安全访问的 article.md。'
      })
    case 'conflict':
      return sendJson(res, 409, {
        ok: false,
        error: 'conflict',
        message: 'article.md 已在本地被修改，请重新读取后再保存。',
        currentHash: result.currentHash || null,
        updatedAt: result.updatedAt || null
      })
    default:
      return sendJson(res, 500, {
        ok: false,
        error: result.code === 'write_failed' ? 'write_failed' : 'read_failed',
        message:
          result.code === 'write_failed'
            ? '无法写入 article.md。'
            : '无法读取 article.md。'
      })
  }
}

async function handleGet(req, res) {
  const guarded = guardApi(req, res, {
    method: 'GET',
    allow: ['GET'],
    rateLimit: 'preview'
  })
  if (!guarded.ok) return

  const query = readDirQuery(req)
  if (!query.ok) {
    return sendJson(res, 400, {
      ok: false,
      error: query.code,
      message: '缺少有效的 dir 参数。'
    })
  }
  if (query.dir.length > MAX_DIR_NAME_LENGTH || !isSafeDirName(query.dir)) {
    return sendJson(res, 400, {
      ok: false,
      error: 'invalid_dir',
      message: 'dir 必须是待发布根目录下的单级目录名。'
    })
  }

  const current = await readConfig()
  if (!current.root) {
    return sendJson(res, 409, {
      ok: false,
      error: 'not_configured',
      message: '尚未配置待发布根目录。'
    })
  }

  const resolved = await resolveExistingDirectory(current.root)
  if (!resolved.ok) {
    return sendJson(res, 409, {
      ok: false,
      error: 'root_unavailable',
      message: '配置的待发布目录当前不可用，请重新设置。'
    })
  }

  const result = await readArticleDocument(resolved.root, query.dir)
  if (!result.ok) return sendDocumentError(res, result)

  return sendDocumentJson(res, 200, {
    ok: true,
    document: result.document,
    note: '正文来自本地 article.md 原文，保存时需带回本响应的 sha256 基线。'
  })
}

async function handlePost(req, res) {
  const guarded = guardApi(req, res, {
    method: 'POST',
    allow: ['POST'],
    requireSameOrigin: true,
    rateLimit: 'configPost'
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
  if (
    Number.isFinite(contentLength) &&
    contentLength > MAX_DOCUMENT_BODY_BYTES
  ) {
    return sendJson(res, 413, {
      ok: false,
      error: 'body_too_large',
      message: '请求体过大。'
    })
  }

  const parsed = await readJsonBody(req, MAX_DOCUMENT_BODY_BYTES)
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

  const keys = Object.keys(body)
  const allowedKeys = ['baseHash', 'dir', 'markdown']
  if (
    keys.length !== allowedKeys.length ||
    !allowedKeys.every(key => keys.includes(key))
  ) {
    return sendJson(res, 400, {
      ok: false,
      error: 'invalid_schema',
      message: '请求体只能包含 dir、markdown、baseHash。'
    })
  }
  if (typeof body.dir !== 'string') {
    return sendJson(res, 400, {
      ok: false,
      error: 'invalid_schema',
      message: 'dir 必须是字符串。'
    })
  }
  if (typeof body.markdown !== 'string') {
    return sendJson(res, 400, {
      ok: false,
      error: 'invalid_schema',
      message: 'markdown 必须是字符串。'
    })
  }
  if (
    typeof body.baseHash !== 'string' ||
    !BASE_HASH_PATTERN.test(body.baseHash)
  ) {
    return sendJson(res, 400, {
      ok: false,
      error: 'invalid_base_hash',
      message: 'baseHash 必须是 64 位十六进制 sha256。'
    })
  }
  if (body.dir.length > MAX_DIR_NAME_LENGTH || !isSafeDirName(body.dir)) {
    return sendJson(res, 400, {
      ok: false,
      error: 'invalid_dir',
      message: 'dir 必须是待发布根目录下的单级目录名。'
    })
  }
  if (Buffer.byteLength(body.markdown, 'utf8') > MAX_ARTICLE_BYTES) {
    return sendJson(res, 413, {
      ok: false,
      error: 'article_too_large',
      message: 'article.md 超过 1 MB 上限。'
    })
  }

  const current = await readConfig()
  if (!current.root) {
    return sendJson(res, 409, {
      ok: false,
      error: 'not_configured',
      message: '尚未配置待发布根目录。'
    })
  }

  const resolved = await resolveExistingDirectory(current.root)
  if (!resolved.ok) {
    return sendJson(res, 409, {
      ok: false,
      error: 'root_unavailable',
      message: '配置的待发布目录当前不可用，请重新设置。'
    })
  }

  const result = await saveArticleDocument(
    resolved.root,
    body.dir,
    body.markdown,
    body.baseHash
  )
  if (!result.ok) {
    if (result.code === 'write_failed') {
      console.error('[article-assistant] document write failed')
    }
    return sendDocumentError(res, result)
  }

  return sendJson(res, 200, {
    ok: true,
    document: result.document,
    note: '已按显式保存写入本地 article.md，未修改素材或元数据。'
  })
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return sendJson(res, 405, {
      ok: false,
      error: 'method_not_allowed',
      message: '仅支持 GET, POST。'
    })
  }

  if (req.method === 'POST') return handlePost(req, res)
  return handleGet(req, res)
}
