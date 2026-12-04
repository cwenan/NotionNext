'use strict'

/**
 * 公网可用的 AI / 发布接口鉴权守卫。
 *
 * 背景：/api/article-assistant/* 旧接口用 http.js 的 guardApi，只允许本机回环，
 * 公网一律 403。新的 ai-fill / publish 需要用户在公网页面上操作，因此有独立守卫。
 *
 * 安全模型（fail-closed）：
 * - 本机回环请求：放行（保留本地开发体验，与旧接口一致）。
 * - 非回环请求：只有在设置了 ARTICLE_ASSISTANT_PASSWORD 时才放行。
 *   该密码由 middleware.js 强制 Basic Auth 校验；API 层再次确认「密码门开着」，
 *   避免有人关掉密码后公网接口裸露。请求体来自同源页面，浏览器会带上 Basic Auth。
 * - 写请求额外要求 same-origin（防 CSRF）；始终附带 no-store 等安全头。
 *
 * 注意：本模块只判断「鉴权前置条件」，不解析 Basic Auth 头本身（那是 middleware 的职责）。
 */

const {
  RATE_LIMITS,
  applySecurityHeaders,
  getRemoteAddress,
  isLoopbackAddress,
  isSameOrigin,
  parseHostHeader,
  sendJson,
  takeRateLimit
} = require('./http')

const FAILURE = {
  method: {
    code: 'method_not_allowed',
    message: '请求方法不被允许。'
  },
  auth: {
    code: 'password_gate_required',
    message:
      '公网调用必须先设置 ARTICLE_ASSISTANT_PASSWORD 开启密码门；未设置时仅允许本机访问。'
  },
  origin: {
    code: 'invalid_origin',
    message: '写请求必须来自同一来源。'
  },
  rate: {
    code: 'rate_limited',
    message: '请求过于频繁，请稍后再试。'
  }
}

function checkBasicAuthHeader(header, password) {
  if (!password || typeof header !== 'string') return false
  if (!header.startsWith('Basic ')) return false
  let decoded
  try {
    decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8')
  } catch (error) {
    return false
  }
  const separator = decoded.indexOf(':')
  if (separator < 0) return false
  return decoded.slice(separator + 1) === password
}

/**
 * @param {object} req Next.js request
 * @param {object} res Next.js response
 * @param {object} options { method, allow?, requireSameOrigin?, rateLimit? }
 */
function guardRemoteApi(req, res, options = {}) {
  const {
    method = 'POST',
    allow = [method],
    requireSameOrigin = true,
    rateLimit = null
  } = options
  applySecurityHeaders(res)

  if (req.method !== method) {
    res.setHeader('Allow', allow.join(', '))
    sendJson(res, 405, {
      ok: false,
      error: FAILURE.method.code,
      message: `仅支持 ${allow.join(', ')}。`
    })
    return { ok: false }
  }

  const remoteAddress = getRemoteAddress(req)
  const isLocal = isLoopbackAddress(remoteAddress)
  const password = process.env.ARTICLE_ASSISTANT_PASSWORD || ''

  if (!isLocal) {
    // 公网：必须开启密码门，且请求本身带正确的 Basic Auth。
    // 双保险：middleware 已拦一道，这里再校验一次，防止 middleware 未命中。
    if (!password || !checkBasicAuthHeader(req.headers?.authorization, password)) {
      sendJson(res, 401, {
        ok: false,
        error: FAILURE.auth.code,
        message: FAILURE.auth.message
      })
      return { ok: false }
    }
  }

  const hostInfo = parseHostHeader(req.headers?.host)
  if (requireSameOrigin && (!hostInfo || !isSameOrigin(req, hostInfo))) {
    sendJson(res, 403, {
      ok: false,
      error: FAILURE.origin.code,
      message: FAILURE.origin.message
    })
    return { ok: false }
  }

  if (rateLimit && RATE_LIMITS[rateLimit]) {
    const verdict = takeRateLimit(rateLimit, remoteAddress || 'remote')
    if (!verdict.ok) {
      res.setHeader('Retry-After', String(verdict.retryAfter))
      sendJson(res, 429, {
        ok: false,
        error: FAILURE.rate.code,
        message: FAILURE.rate.message
      })
      return { ok: false }
    }
  }

  return { ok: true, isLocal }
}

module.exports = {
  FAILURE,
  checkBasicAuthHeader,
  guardRemoteApi
}
