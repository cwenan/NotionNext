'use strict'

/**
 * Local-only HTTP guard for /api/article-assistant/*.
 *
 * The API is intended for a Next server bound to loopback. Each handler rejects
 * non-loopback peers and non-loopback Host values. State-changing requests must
 * also carry an Origin header that exactly matches the request Host and the
 * actual socket scheme. Next may add forwarding metadata from the original
 * request; accept it only when it agrees with the socket and validated Host.
 */

const MAX_RESPONSE_BYTES = 4 * 1024 * 1024

const RATE_LIMITS = {
  configGet: { limit: 60, windowMs: 60 * 1000 },
  configPost: { limit: 12, windowMs: 60 * 1000 },
  list: { limit: 60, windowMs: 60 * 1000 },
  preview: { limit: 120, windowMs: 60 * 1000 }
}

const rateBuckets = new Map()

function getRemoteAddress(req) {
  return (
    (req && req.socket && req.socket.remoteAddress) ||
    (req && req.connection && req.connection.remoteAddress) ||
    ''
  )
}

function stripZone(address) {
  const index = address.indexOf('%')
  return index === -1 ? address : address.slice(0, index)
}

function isLoopbackAddress(address) {
  if (typeof address !== 'string') return false
  const value = stripZone(address.trim().toLowerCase())
  if (!value) return false
  if (value === '::1' || value === '0:0:0:0:0:0:0:1') return true
  if (value.startsWith('::ffff:')) {
    const mapped = value.slice('::ffff:'.length)
    if (mapped === '7f00:1') return true
    return /^127\./.test(mapped)
  }
  return /^127\./.test(value)
}

function isLoopbackHostname(hostname) {
  if (typeof hostname !== 'string') return false
  const value = hostname.toLowerCase()
  const unwrapped =
    value.startsWith('[') && value.endsWith(']') ? value.slice(1, -1) : value
  if (unwrapped === 'localhost') return true
  if (unwrapped === '::1' || unwrapped === '0:0:0:0:0:0:0:1') return true
  return /^127\./.test(unwrapped)
}

function parseHostHeader(host) {
  if (typeof host !== 'string') return null
  const value = host.trim()
  if (!value || value.length > 255) return null
  if (/[\/\\?#@\s]/.test(value)) return null

  let parsed
  try {
    parsed = new URL(`http://${value}`)
  } catch (error) {
    return null
  }
  if (parsed.username || parsed.password) return null
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) return null
  if (!isLoopbackHostname(parsed.hostname)) return null

  return {
    host: parsed.host.toLowerCase(),
    hostname: parsed.hostname.toLowerCase()
  }
}

function normalizeAddress(address) {
  if (typeof address !== 'string') return ''
  const value = stripZone(address.trim().toLowerCase())
  if (value.startsWith('::ffff:')) return value.slice('::ffff:'.length)
  return value
}

function hasForwardedHeaders(headers = {}, req, hostInfo) {
  if (headers.forwarded !== undefined || headers['x-real-ip'] !== undefined) {
    return true
  }

  const remoteAddress = getRemoteAddress(req)
  if (headers['x-forwarded-for'] !== undefined) {
    const forwardedFor = headers['x-forwarded-for']
    if (
      typeof forwardedFor !== 'string' ||
      forwardedFor.includes(',') ||
      normalizeAddress(forwardedFor) !== normalizeAddress(remoteAddress)
    )
      return true
  }

  if (headers['x-forwarded-host'] !== undefined) {
    const forwardedHost = parseHostHeader(headers['x-forwarded-host'])
    if (!forwardedHost || forwardedHost.host !== hostInfo.host) return true
  }

  if (headers['x-forwarded-proto'] !== undefined) {
    const expected = req.socket && req.socket.encrypted ? 'https' : 'http'
    if (headers['x-forwarded-proto'] !== expected) return true
  }
  return false
}

function isSameOrigin(req, hostInfo) {
  const headers = req.headers || {}
  const origin = headers.origin
  if (typeof origin !== 'string' || !origin || origin === 'null') return false

  let parsed
  try {
    parsed = new URL(origin)
  } catch (error) {
    return false
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
  if (parsed.username || parsed.password) return false
  if (parsed.pathname !== '/' || parsed.search || parsed.hash) return false
  if (parsed.host.toLowerCase() !== hostInfo.host) return false

  const encrypted = Boolean(req.socket && req.socket.encrypted)
  const expectedProtocol = encrypted ? 'https:' : 'http:'
  return parsed.protocol === expectedProtocol
}

function applySecurityHeaders(res) {
  if (!res || typeof res.setHeader !== 'function') return
  res.setHeader('Cache-Control', 'no-store, max-age=0')
  res.setHeader('Pragma', 'no-cache')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'no-referrer')
}

function sendJson(res, status, body) {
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

  if (Buffer.byteLength(payload, 'utf8') > MAX_RESPONSE_BYTES) {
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

function resetRateLimitsForTests() {
  rateBuckets.clear()
}

function takeRateLimit(name, key) {
  const rule = RATE_LIMITS[name]
  if (!rule) return { ok: true }
  const now = Date.now()
  const bucketKey = `${name}:${key || 'local'}`
  let bucket = rateBuckets.get(bucketKey)
  if (!bucket || now - bucket.startedAt >= rule.windowMs) {
    bucket = { startedAt: now, count: 0 }
    rateBuckets.set(bucketKey, bucket)
  }
  bucket.count += 1
  if (bucket.count > rule.limit) {
    return {
      ok: false,
      retryAfter: Math.max(
        1,
        Math.ceil((rule.windowMs - (now - bucket.startedAt)) / 1000)
      )
    }
  }
  return { ok: true }
}

/**
 * Guard a request. Returns { ok: true, host } when the handler may continue.
 * On failure the JSON response has already been written.
 */
function guardApi(req, res, options) {
  const {
    method,
    allow = [method],
    requireSameOrigin = false,
    rateLimit = null
  } = options

  applySecurityHeaders(res)

  if (req.method !== method) {
    res.setHeader('Allow', allow.join(', '))
    sendJson(res, 405, {
      ok: false,
      error: 'method_not_allowed',
      message: `仅支持 ${allow.join(', ')}。`
    })
    return { ok: false }
  }

  const remoteAddress = getRemoteAddress(req)
  if (!isLoopbackAddress(remoteAddress)) {
    sendJson(res, 403, {
      ok: false,
      error: 'forbidden_peer',
      message: '此接口仅接受本机回环请求。'
    })
    return { ok: false }
  }

  const headers = req.headers || {}
  const hostInfo = parseHostHeader(headers.host)
  if (!hostInfo) {
    sendJson(res, 403, {
      ok: false,
      error: 'invalid_host',
      message: '只接受 localhost 或回环地址的 Host。'
    })
    return { ok: false }
  }

  if (hasForwardedHeaders(headers, req, hostInfo)) {
    sendJson(res, 403, {
      ok: false,
      error: 'proxy_headers_rejected',
      message: '不接受经代理转发的请求。'
    })
    return { ok: false }
  }

  if (requireSameOrigin && !isSameOrigin(req, hostInfo)) {
    sendJson(res, 403, {
      ok: false,
      error: 'invalid_origin',
      message: '写请求必须来自同一来源。'
    })
    return { ok: false }
  }

  if (rateLimit) {
    const result = takeRateLimit(rateLimit, remoteAddress)
    if (!result.ok) {
      res.setHeader('Retry-After', String(result.retryAfter))
      sendJson(res, 429, {
        ok: false,
        error: 'rate_limited',
        message: '请求过于频繁，请稍后再试。'
      })
      return { ok: false }
    }
  }

  return { ok: true, host: hostInfo }
}

function isJsonContentType(value) {
  if (typeof value !== 'string') return false
  return /^application\/json(?:\s*;.*)?$/i.test(value.trim())
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

module.exports = {
  MAX_RESPONSE_BYTES,
  RATE_LIMITS,
  applySecurityHeaders,
  getRemoteAddress,
  guardApi,
  hasForwardedHeaders,
  isJsonContentType,
  isLoopbackAddress,
  isLoopbackHostname,
  isPlainObject,
  isSameOrigin,
  parseHostHeader,
  resetRateLimitsForTests,
  sendJson,
  takeRateLimit
}
