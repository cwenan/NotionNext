import {
  guardApi,
  isJsonContentType,
  isPlainObject,
  sendJson
} from '@/lib/article-assistant/http'
import {
  clearSection,
  getRedactedSettings,
  isIntegrationAction,
  isIntegrationSection,
  saveSection
} from '@/lib/article-assistant/integration-settings'

/**
 * 本机集成设置 API（GET / POST /api/article-assistant/integration-settings）。
 *
 * GET 只返回脱敏状态：密钥/令牌不以任何形式返回，只给出是否已配置的布尔值。
 * POST 由页面显式保存或清除 ai / notion 一组设置，全部只写入当前服务进程内存：
 * 不写浏览器、不写磁盘、不写日志，重启即清除。保存成功只表示语法配置已被记录，
 * 不做连接测试、不联网、不读取真实凭据，也不代表可发布。
 */

// 关闭框架自带解析器，让回环 / 同源 / 限流 guard 在读取请求体之前执行。
export const config = {
  api: {
    bodyParser: false
  }
}

// 单次设置请求很小：一组字段加一个较长的密钥也远低于此上限。
const MAX_RAW_BODY_BYTES = 16 * 1024

const TOP_LEVEL_KEYS = ['section', 'action', 'settings']

const SECTION_LABELS = {
  ai: 'AI',
  notion: 'Notion'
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

function hasOnlyKeys(object, allowed) {
  const keys = Object.keys(object)
  return keys.length > 0 && keys.every(key => allowed.includes(key))
}

function statusPayload(note) {
  return {
    ok: true,
    ...getRedactedSettings(),
    note
  }
}

function invalidSchema(res, message) {
  return sendJson(res, 400, {
    ok: false,
    error: 'invalid_schema',
    message
  })
}

function handleGet(res) {
  return sendJson(
    res,
    200,
    statusPayload(
      '仅显示脱敏状态：密钥/令牌不会返回。设置只存在于当前服务进程内存，重启即清除；未做连接测试，不代表可发布。'
    )
  )
}

async function handlePost(req, res) {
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
    return invalidSchema(res, '请求体只能包含 section、action、settings。')
  }
  if (!isIntegrationSection(body.section)) {
    return invalidSchema(res, 'section 只能是 ai 或 notion。')
  }
  if (!isIntegrationAction(body.action)) {
    return invalidSchema(res, 'action 只能是 save 或 clear。')
  }

  const section = body.section
  const label = SECTION_LABELS[section]

  if (body.action === 'clear') {
    if (body.settings !== undefined) {
      return invalidSchema(res, '清除设置时不能携带 settings。')
    }
    clearSection(section)
    return sendJson(res, 200, statusPayload(`已清除 ${label} 的内存设置。`))
  }

  if (body.settings === undefined) {
    return invalidSchema(res, '保存设置时必须提供 settings。')
  }

  const saved = saveSection(section, body.settings)
  if (!saved.ok) {
    const status = saved.code === 'too_large' ? 413 : 400
    return sendJson(res, status, {
      ok: false,
      error: saved.code,
      message: saved.message
    })
  }

  return sendJson(
    res,
    200,
    statusPayload(
      `已保存 ${label} 设置到当前服务进程内存；未做连接测试、未写入磁盘，重启即清除。`
    )
  )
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

  const isPost = req.method === 'POST'
  const guarded = guardApi(req, res, {
    method: req.method,
    allow: ['GET', 'POST'],
    requireSameOrigin: isPost,
    rateLimit: isPost ? 'configPost' : 'configGet'
  })
  if (!guarded.ok) return

  if (!isPost) return handleGet(res)
  return handlePost(req, res)
}
