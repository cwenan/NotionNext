'use strict'

/**
 * 公开页核验的真实 HTTP(S) GET transport（SSRF 边界模块）。
 *
 * 用途：给 public-page-verifier 提供可显式创建、显式注入的 transport，使「已发布」
 * 能由真实 HTTP GET + 内容确认支撑。本模块不实现发布，不读配置 / 凭据 / 环境变量，
 * 不写文件、不打日志。
 *
 * 安全边界（与 verifier 的 buildTransportContract() 对齐）：
 * - 只能由显式 factory（createPublicPageHttpTransport）创建；模块加载不联网、不解析
 *   DNS、不引用 global fetch，也不提供任何默认 / 全局 transport。
 * - URL 复用 verifier 的 validatePublicUrl（仅 HTTPS；凭据 / 片段 / localhost /
 *   IP 字面量本机私网一律拒绝）。http 仅在 allowHttpForTests 且显式注入
 *   httpRequest 时可用。
 * - DNS 用 lookup({ all: true }) 取全部 A/AAAA，任一结果被 verifier 导出的
 *   isBlockedHostname 判为私网即整单拒绝（混合 A + AAAA 也拒绝）；连接固定到首个
 *   已校验 IP：request options 只保留原 hostname，并注入固定的 lookup 回调，
 *   由该回调把 Node 的解析请求钉死到预校验 IP（非原 hostname 或 family 不符一律
 *   ENOTFOUND）。Host 头与 TLS SNI 仍用原主机名。只做一次外部解析，pinned
 *   lookup 不再查询 resolver，因此解析结果变化不会改变已 pin 的连接目标
 *   （DNS rebinding）。
 * - 禁重定向：3xx 或任何 Location 头一律失败，不跟随、不读取重定向后的内容。
 * - 超时：统一截止期限从本次调用开始计时，DNS 解析、连接与读取共用同一
 *   timeoutMs 预算；到点即清理计时器、destroy 本 transport 自己创建的请求 / 响应
 *   并失败。DNS 永不回调也会超时失败；超时后迟到的 DNS 结果（成功或失败）一律
 *   忽略，绝不再拨号。
 * - 响应体按流式累计，超过 MAX_BODY_BYTES（1MiB，只能收紧）立即 destroy 并失败，
 *   超限内容不会被完整读入内存。
 * - 失败一律抛固定、脱敏的 PublicPageTransportError：只有固定 code 与固定中文文案，
 *   不含 URL / IP / headers / 正文 / errno / 异常原文，也不带 cause。verifier 的
 *   既有 try/catch 会把任何 transport 抛错统一降级为 transport_error，不上抛原文。
 *   失败在 verifier 层统一表现为「页面请求失败」，而不是任何 verified 结果。
 */

const http = require('http')
const https = require('https')
const { isIP } = require('net')
const { URL } = require('url')

const {
  MAX_BODY_BYTES,
  buildTransportContract,
  isBlockedHostname,
  validatePublicUrl
} = require('./public-page-verifier')

const DEFAULT_TIMEOUT_MS = 10 * 1000
const MAX_TIMEOUT_MS = 60 * 1000
const REDIRECT_MIN_STATUS = 300
const REDIRECT_MAX_STATUS = 400
// 只保留核验需要的响应头；其余头（可能含 Set-Cookie 等）不向上传递。
const RESPONSE_HEADERS = ['content-type', 'content-length', 'location']

const FAILURE_TEXT = {
  invalid_url: '页面地址不合法，未发起请求。',
  blocked_host: '页面地址指向本机或私网地址，已拒绝。',
  dns_failed: '页面域名解析失败或返回非公网地址，已拒绝。',
  invalid_response: '页面响应结构不合法，未能核验。',
  request_failed: '页面请求失败，未能核验。',
  redirect_not_allowed: '页面发生重定向，已按禁用重定向失败。',
  timeout: '页面请求超时，已中止。',
  body_too_large: '页面内容超过 1MiB 上限，未能核验。',
  aborted: '页面请求被中止，未能核验。'
}

/** 固定、脱敏的 transport 失败；不含任何原始错误、地址或响应内容。 */
function transportFailure(code) {
  const message = FAILURE_TEXT[code] || FAILURE_TEXT.request_failed
  const error = new Error(message)
  error.name = 'PublicPageTransportError'
  error.code = code
  // 便于调用方读取固定的失败对象，而无需触碰原始错误。
  error.transportFailure = { ok: false, code, message }
  return error
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** 正数才采用（向下取整），否则返回 null，由调用方决定默认值。 */
function positiveInteger(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return null
  }
  return Math.floor(value)
}

/**
 * 把 lookup 结果归一成 IP 字符串数组。
 * 支持 { all: true } 的数组、单个 { address } 对象、以及字符串地址。
 */
function normalizeLookupResult(result) {
  if (typeof result === 'string') return [result]
  if (Array.isArray(result)) {
    return result.map(entry =>
      isPlainObject(entry) && typeof entry.address === 'string'
        ? entry.address
        : null
    )
  }
  if (isPlainObject(result) && typeof result.address === 'string') {
    return [result.address]
  }
  return null
}

function clearTimers(state) {
  if (state.timer) {
    clearTimeout(state.timer)
    state.timer = null
  }
}

/** 主机名归一化：小写、去 IPv6 方括号、去尾点；仅用于比较。 */
function normalizeHostname(value) {
  if (typeof value !== 'string') return ''
  let host = value.toLowerCase()
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1)
  if (host.endsWith('.')) host = host.slice(0, -1)
  return host
}

function pinnedLookupError() {
  // 固定、脱敏：不含 hostname / IP；Node 只会把它当作连接失败，transport 再降级
  // 为固定的 request_failed。
  const error = new Error('getaddrinfo ENOTFOUND')
  error.code = 'ENOTFOUND'
  return error
}

/**
 * 构造交给 Node 的固定 resolver：只对预先校验过的原 hostname 生效，且只返回
 * 预先校验过的单个 IP。这样即便 request options 里的 hostname 仍是原域名，
 * Node 的 DNS 解析也完全被替换，不会重新查询真实 DNS，DNS rebinding 不成立。
 *
 * 兼容 Node lookup 契约：
 * - lookup(hostname, options, callback)；options.all === true 时 callback(null, [{address, family}])
 * - 否则 callback(null, address, family)
 * - options.family 为 4/6 且与 pinned IP 不符时返回 ENOTFOUND（绝不连到未校验 family）
 */
function createPinnedLookup(expectedHostname, pinnedAddress) {
  const expected = normalizeHostname(expectedHostname)
  const family = isIP(pinnedAddress)

  return function pinnedLookup(host, options, callback) {
    let config = options
    let done = callback
    if (typeof options === 'function') {
      done = options
      config = {}
    }
    if (typeof done !== 'function') return

    const requested = normalizeHostname(host)
    if (requested === '' || requested !== expected || family === 0) {
      done(pinnedLookupError())
      return
    }

    const requestedFamily =
      isPlainObject(config) && (config.family === 4 || config.family === 6)
        ? config.family
        : 0
    if (requestedFamily !== 0 && requestedFamily !== family) {
      done(pinnedLookupError())
      return
    }

    if (isPlainObject(config) && config.all === true) {
      done(null, [{ address: pinnedAddress, family }])
      return
    }
    done(null, pinnedAddress, family)
  }
}

/**
 * 创建 transport。request / lookup 必须由调用方显式注入（测试用 fake，生产用
 * https.request 与本机 resolver）；本模块不加载默认网络实现，也不自动联网。
 *
 * @param {object} options
 * @param {Function} options.request      形如 https.request(options, callback)。
 * @param {Function} options.lookup       形如 dns.lookup；以 all:true 取全部 A/AAAA。
 * @param {Function} [options.httpRequest] 形如 http.request，仅 allowHttpForTests 时使用。
 * @param {number} [options.timeoutMs]    从调用开始的统一截止期限（DNS + 连接 + 读取，
 *                                        默认 10s，硬上限 60s）。
 * @param {number} [options.maxResponseBytes] body 上限，只能收紧，不超过 verifier 的 1MiB。
 * @param {boolean} [options.allowHttpForTests] 仅测试 fixture 放开 http 协议。
 */
function createPublicPageHttpTransport(options = {}) {
  const source = isPlainObject(options) ? options : {}
  const requestFn = typeof source.request === 'function' ? source.request : null
  const lookupFn = typeof source.lookup === 'function' ? source.lookup : null
  const allowHttpForTests = source.allowHttpForTests === true
  const httpRequestFn =
    allowHttpForTests && typeof source.httpRequest === 'function'
      ? source.httpRequest
      : null

  const requestedTimeout = positiveInteger(source.timeoutMs)
  const timeoutMs = Math.min(
    requestedTimeout || DEFAULT_TIMEOUT_MS,
    MAX_TIMEOUT_MS
  )
  const requestedMax = positiveInteger(source.maxResponseBytes)
  const maxResponseBytes = Math.min(
    requestedMax || MAX_BODY_BYTES,
    MAX_BODY_BYTES
  )

  // 只有显式注入 request + lookup（http 测试模式下还要 httpRequest）才允许发请求。
  const activeRequest = Boolean(
    requestFn && lookupFn && (!allowHttpForTests || httpRequestFn !== null)
  )

  /**
   * 解析主机名并校验全部结果都是公网 IP。
   * 成功返回 IP 数组，失败抛脱敏的 dns_failed。
   */
  function resolvePublicAddress(hostname) {
    return new Promise((resolve, reject) => {
      let settled = false
      const done = (error, addresses) => {
        if (settled) return
        settled = true
        if (error) reject(transportFailure('dns_failed'))
        else resolve(addresses)
      }

      const accept = result => {
        if (settled) return
        const addresses = normalizeLookupResult(result)
        if (!addresses || addresses.length === 0) {
          done(new Error('no_address'))
          return
        }
        // 任一结果非公网即整单拒绝（混合 A + AAAA 也拒绝）。
        const blocked = addresses.some(
          address =>
            address === null ||
            isIP(address) === 0 ||
            isBlockedHostname(address)
        )
        if (blocked) done(new Error('blocked_address'))
        else done(null, addresses)
      }

      let pending
      try {
        pending = lookupFn(hostname, { all: true }, (error, result) => {
          if (error) done(error)
          else accept(result)
        })
      } catch (error) {
        done(error)
        return
      }

      // 回调式 lookup 为主；若注入的是 Promise 式实现，同样按全部结果校验。
      if (pending && typeof pending.then === 'function') {
        pending.then(accept, error => done(error))
      }
    })
  }

  /** 发起一次 GET 并流式读取；成功 resolve verifier 契约响应，失败抛脱敏错误。 */
  function requestOnce(rawUrl) {
    const urlResult = validatePublicUrl(rawUrl, { allowHttpForTests })
    if (!urlResult.ok) {
      // 复用 verifier 的判定结果，只区分「被阻断的主机」与「其他非法地址」。
      throw transportFailure(
        urlResult.status === 'blocked_host' ? 'blocked_host' : 'invalid_url'
      )
    }

    const parsed = new URL(urlResult.url)
    const isHttps = parsed.protocol === 'https:'
    const requester = isHttps ? requestFn : httpRequestFn
    if (!requester) throw transportFailure('invalid_url')

    const hostname = parsed.hostname
    const port = parsed.port ? Number(parsed.port) : isHttps ? 443 : 80
    const path = `${parsed.pathname}${parsed.search}`
    const hostHeader = parsed.host

    // 统一截止期限从本次调用开始计时：DNS 解析、连接与读取共用同一份预算。
    // DNS 挂起（永不回调或迟到回调）同样受这份预算约束，不会把总时长拖长。
    const deadlineAt = Date.now() + timeoutMs

    return new Promise((resolve, reject) => {
      const state = { timer: null, finished: false, req: null, res: null }
      const succeed = response => {
        if (state.finished) return
        state.finished = true
        clearTimers(state)
        resolve(response)
      }
      const abortWith = code => {
        if (state.finished) return
        state.finished = true
        clearTimers(state)
        reject(transportFailure(code))
      }
      const hardTimeout = () => {
        // 只清理本 transport 自己创建的计时器 / 请求 / 响应。
        try {
          if (state.res) state.res.destroy()
          if (state.req) state.req.destroy()
        } catch (error) {
          // destroy 失败不改变脱敏结果。
        }
        abortWith('timeout')
      }

      // 计时器在任何网络动作之前启动：DNS 阶段挂起也会到点中止整单。
      state.timer = setTimeout(hardTimeout, timeoutMs)

      const onResponse = res => {
        state.res = res
        if (state.finished) {
          res.destroy()
          return
        }

        const status = res.statusCode
        const headers = {}
        for (const name of RESPONSE_HEADERS) {
          const value = res.headers ? res.headers[name] : undefined
          if (value !== undefined) headers[name] = value
        }

        if (
          headers.location !== undefined ||
          (typeof status === 'number' &&
            status >= REDIRECT_MIN_STATUS &&
            status < REDIRECT_MAX_STATUS)
        ) {
          // 不跟随重定向，也不读取其内容。
          res.destroy()
          abortWith('redirect_not_allowed')
          return
        }

        const chunks = []
        let total = 0
        const toParts = chunk => {
          if (Buffer.isBuffer(chunk)) return [chunk]
          if (typeof chunk === 'string') return [Buffer.from(chunk, 'utf8')]
          if (chunk instanceof Uint8Array) return [Buffer.from(chunk)]
          return null
        }

        res.on('data', chunk => {
          if (state.finished) return
          const parts = toParts(chunk)
          if (!parts) {
            res.destroy()
            abortWith('invalid_response')
            return
          }
          for (const part of parts) {
            if (total + part.length > maxResponseBytes) {
              // 先 destroy 再失败：超限内容不会继续读入内存。
              res.destroy()
              abortWith('body_too_large')
              return
            }
            total += part.length
            chunks.push(part)
          }
        })
        res.on('error', () => abortWith('request_failed'))
        res.on('aborted', () => abortWith('aborted'))
        res.on('end', () => {
          if (state.finished) return
          succeed({
            status,
            headers,
            body: Buffer.concat(chunks, total),
            redirected: false
          })
        })
      }

      /** 拿到已校验地址后才拨号；迟到的 DNS 结果绝不能再建立连接。 */
      const dial = addresses => {
        if (state.finished) return
        const remaining = deadlineAt - Date.now()
        if (remaining <= 0) {
          hardTimeout()
          return
        }

        // 连接固定到首个已校验 IP：Host/SNI 用原主机名，但 Node 的 DNS 解析被
        // 固定的 lookup 回调替换，只返回该 IP，绝不重新解析原域名。
        const pinnedAddress = addresses[0]
        const requestOptions = {
          method: 'GET',
          hostname,
          port,
          path,
          headers: { accept: 'text/html', host: hostHeader },
          agent: false,
          autoSelectFamily: false,
          lookup: createPinnedLookup(hostname, pinnedAddress),
          servername: isHttps ? hostname : undefined
        }

        let req
        try {
          req = requester(requestOptions, onResponse)
          state.req = req
        } catch (error) {
          abortWith('request_failed')
          return
        }

        req.on('error', () => abortWith('request_failed'))
        if (typeof req.setTimeout === 'function') {
          // 连接与读取只能用 DNS 之后剩下的预算。
          req.setTimeout(remaining, hardTimeout)
        }
        if (typeof req.end === 'function') req.end()
      }

      resolvePublicAddress(hostname).then(dial, () => {
        // 超时后迟到的 DNS 失败只是被忽略，不覆盖已确定的 timeout 结果。
        if (state.finished) return
        abortWith('dns_failed')
      })
    })
  }

  const transport = function publicPageHttpTransport(rawUrl) {
    if (!activeRequest) return Promise.reject(transportFailure('invalid_url'))
    let pending
    try {
      pending = requestOnce(rawUrl)
    } catch (error) {
      return Promise.reject(
        error && error.transportFailure
          ? error
          : transportFailure('request_failed')
      )
    }
    return pending.catch(error => {
      throw error && error.transportFailure
        ? error
        : transportFailure('request_failed')
    })
  }

  // verifier 只信任 contract() 的声明；此处如实声明（禁重定向、解析到公网 IP）。
  transport.contract = buildTransportContract
  transport.configured = activeRequest
  transport.timeoutMs = timeoutMs
  transport.maxResponseBytes = maxResponseBytes
  return transport
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  FAILURE_TEXT,
  MAX_TIMEOUT_MS,
  createHttpTransport: createPublicPageHttpTransport,
  createPublicPageHttpTransport
}
