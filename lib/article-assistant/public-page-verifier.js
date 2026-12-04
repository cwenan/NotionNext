'use strict'

/**
 * 公开页核验（服务端，纯逻辑 + 注入 transport）。
 *
 * 用途：作为「已发布」的唯一依据——对公开页面执行真实 HTTP GET，并确认
 * 页面内容是期望文章（标题、可选摘要、可选唯一标记）。
 *
 * 安全边界：
 * - 本模块不内置任何 transport，也不引用 global fetch；未注入 transport 时
 *   一律安全失败（missing_transport），绝不回退到真实网络。
 * - URL 校验只做「字符串 + 结构」层：仅 HTTPS（测试可显式 allowHttpForTests）、
 *   拒绝 username/password、fragment、非 http(s)、localhost / loopback /
 *   private / link-local / unspecified IP literal、超长 URL。
 * - 必须禁用 redirects；重定向一律视为失败。
 * - 响应限制：status 必须 200、content-type 必须 text/html、body 最大 1MiB、
 *   body 必须是有效 UTF-8。
 * - transport 抛错时不采用、不上抛原始错误（可能含 URL/headers/body），
 *   只返回固定 code 与脱敏文本。
 * - 结果只可能有 verified / pending_confirmation / failed 三种状态；任何状态都
 *   不宣称 Notion 就绪或可发布（notionReady / publishReady 恒为 false）。
 *
 * 已知不可由纯字符串校验证明的部分：DNS rebinding 与「公网域名解析到私网 IP」。
 * 这必须由真实 transport 层保证（见 buildTransportContract()）：followRedirects
 * 必须为 false、解析结果必须为公网 IP，否则安全失败。本模块只校验契约声明，
 * 不信任、也不替代 transport 的实际行为。
 */

const { TextDecoder: NodeTextDecoder } = require('util')

const VERIFICATION_STATUS = {
  VERIFIED: 'verified',
  PENDING_CONFIRMATION: 'pending_confirmation',
  FAILED: 'failed'
}

const MAX_URL_LENGTH = 2048
const MAX_BODY_BYTES = 1024 * 1024
const MAX_TITLE_BYTES = 1000
const MAX_SUMMARY_BYTES = 4000
const MAX_MARKER_BYTES = 200

const TRANSPORT_CONTRACT_VERSION = 'public-page-get-v1'

// 失败结果固定文案：只描述类别，不含 URL 原文、异常原文、请求头或正文。
const FAILURE_TEXT = {
  missing_transport: '未注入 transport，本模块不会发起真实请求。',
  invalid_url: '页面地址不合法，未发起请求。',
  non_http_scheme: '只接受 http(s) 页面地址，未发起请求。',
  insecure_url: '只接受 HTTPS 页面地址，未发起请求。',
  url_too_long: '页面地址过长，未发起请求。',
  url_credentials: '页面地址不得包含用户名或密码，未发起请求。',
  url_fragment: '页面地址不得包含片段（#），未发起请求。',
  blocked_host: '页面地址指向本机或私网地址，已拒绝。',
  invalid_criteria: '核验条件不合法，未发起请求。',
  transport_contract_violation: 'transport 契约不满足，已安全失败。',
  transport_error: '页面请求失败，未能核验。',
  redirect_not_allowed: '页面发生重定向，已按禁用重定向失败。',
  invalid_response: '页面响应结构不合法，未能核验。',
  unexpected_status: '页面响应状态不是 200，未能核验。',
  wrong_content_type: '页面响应不是 HTML，未能核验。',
  body_too_large: '页面内容超过 1MiB 上限，未能核验。',
  invalid_utf8: '页面内容不是有效 UTF-8，未能核验。',
  title_mismatch: '页面内容未包含期望标题。',
  summary_mismatch: '页面内容未包含期望摘要。',
  marker_mismatch: '页面内容未包含期望标记。'
}

// 失败原因的稳定 code（与 status 分离，方便调用点做细分类而无需解析文案）。
const FAILURE_CODE = {
  missing_transport: 'no_transport',
  transport_error: 'transport_threw',
  transport_contract_violation: 'contract_violation',
  invalid_response: 'not_response',
  redirect_not_allowed: 'redirected',
  unexpected_status: 'unexpected_status',
  wrong_content_type: 'wrong_content_type',
  body_too_large: 'body_too_large',
  invalid_utf8: 'invalid_utf8',
  title_mismatch: 'title_missing',
  summary_mismatch: 'summary_missing',
  marker_mismatch: 'marker_missing'
}

// 只拦真正会破坏结构或注入的控制字符；允许 \t \n \r。
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/
const URL_CONTROL_OR_SPACE = /[\u0000-\u0020\u007f]/

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function byteLength(value) {
  return Buffer.byteLength(value, 'utf8')
}

function normalizeText(value) {
  return value.replace(/\s+/g, ' ').trim()
}

function parseIpv4(value) {
  const parts = value.split('.')
  if (parts.length !== 4) return null
  const octets = []
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    // 拒绝前导零形式（如 0127.0.0.1），避免与解析器语义不一致。
    if (part.length > 1 && part[0] === '0') return null
    const number = Number(part)
    if (number > 255) return null
    octets.push(number)
  }
  return octets
}

function isBlockedIpv4(value) {
  const octets = parseIpv4(value)
  if (!octets) return false
  const [a, b] = octets
  if (a === 0) return true // 0.0.0.0/8，含未指定
  if (a === 10) return true // 10.0.0.0/8
  if (a === 127) return true // loopback
  if (a === 169 && b === 254) return true // link-local
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12
  if (a === 192 && b === 168) return true // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true // CGNAT 100.64.0.0/10
  if (a === 192 && b === 0) return true // 192.0.0.0/24 + 192.0.2.0/24
  if (a === 198 && (b === 18 || b === 19)) return true // benchmark
  if (a >= 224) return true // multicast / reserved / broadcast
  return false
}

/**
 * 展开 IPv6 字面量为 8 个 16-bit 组；不支持或无法可靠解析时返回 null。
 * 不合法 IPv6 字面量按「不安全」处理，由调用方阻断。
 */
function expandIpv6(value) {
  let input = value
  const zoneIndex = input.indexOf('%')
  if (zoneIndex !== -1) input = input.slice(0, zoneIndex)
  if (input === '' || input.includes('%')) return null

  let tailGroups = []
  const lastColon = input.lastIndexOf(':')
  const maybeIpv4 = input.slice(lastColon + 1)
  if (maybeIpv4.includes('.')) {
    const octets = parseIpv4(maybeIpv4)
    if (!octets) return null
    tailGroups = [(octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]]
    input = input.slice(0, lastColon + 1)
  }

  const doubleIndex = input.indexOf('::')
  if (doubleIndex !== -1 && input.indexOf('::', doubleIndex + 1) !== -1) {
    return null
  }

  const parseGroups = text => {
    if (text === '') return []
    return text.split(':').map(group => {
      if (!/^[0-9a-f]{1,4}$/i.test(group)) return NaN
      return parseInt(group, 16)
    })
  }

  const headText = doubleIndex === -1 ? input : input.slice(0, doubleIndex)
  const tailText = doubleIndex === -1 ? '' : input.slice(doubleIndex + 2)
  const head = parseGroups(headText)
  const tail = parseGroups(tailText)
  if (head.some(Number.isNaN) || tail.some(Number.isNaN)) return null

  let groups
  if (doubleIndex === -1) {
    groups = head.concat(tail, tailGroups)
  } else {
    const explicitHead = doubleIndex === 0 ? [] : head
    const explicitTail = tailText === '' ? [] : tail
    const fill =
      8 - tailGroups.length - explicitHead.length - explicitTail.length
    if (fill < 0) return null
    groups = explicitHead.concat(
      new Array(fill).fill(0),
      explicitTail,
      tailGroups
    )
  }

  if (groups.length !== 8) return null
  return groups
}

function ipv4FromGroups(high, low) {
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`
}

function isBlockedIpv6(value) {
  const groups = expandIpv6(value)
  if (!groups) return true // 无法可靠解析的 IPv6 字面量一律阻断
  const [g0, g1] = groups
  const g6 = groups[6]
  const g7 = groups[7]

  if (groups.every(group => group === 0)) return true // :: 未指定
  if (groups.slice(0, 7).every(group => group === 0) && g7 === 1) {
    return true // ::1 loopback
  }
  if (groups.slice(0, 5).every(group => group === 0) && groups[5] === 0xffff) {
    return isBlockedIpv4(ipv4FromGroups(g6, g7)) // ::ffff:a.b.c.d
  }
  if (groups.slice(0, 6).every(group => group === 0) && (g6 !== 0 || g7 > 1)) {
    return isBlockedIpv4(ipv4FromGroups(g6, g7)) // ::a.b.c.d 兼容形式
  }
  if (g0 === 0x64 && g1 === 0xff9b) return true // NAT64 64:ff9b::/96
  if ((g0 & 0xfe00) === 0xfc00) return true // 唯一本地 fc00::/7
  if ((g0 & 0xffc0) === 0xfe80) return true // 链路本地 fe80::/10
  if ((g0 & 0xff00) === 0xff00) return true // 组播 ff00::/8
  return false
}

/**
 * 从 hostname 字面量识别本机 / 回环 / 私网 / 链路本地 / 未指定地址。
 * 只处理 IP 字面量与 localhost；域名解析到私网 IP 的情况由 transport 层负责。
 */
function isBlockedHostname(hostname) {
  if (typeof hostname !== 'string' || hostname === '') return true
  let value = hostname.toLowerCase()
  if (value.startsWith('[') && value.endsWith(']')) {
    value = value.slice(1, -1)
  }
  if (value.endsWith('.')) value = value.slice(0, -1)

  if (value === 'localhost' || value.endsWith('.localhost')) return true
  if (value.includes('*')) return true

  if (value.includes(':')) return isBlockedIpv6(value)
  return isBlockedIpv4(value)
}

function fail(status, extra) {
  return Object.assign(
    {
      ok: false,
      status,
      code: FAILURE_CODE[status] || status,
      message: FAILURE_TEXT[status] || FAILURE_TEXT.invalid_url
    },
    extra || {}
  )
}

/**
 * 纯函数：校验并归一化公开页 URL。
 * 返回 { ok: true, url, hostname, scheme } 或 { ok: false, status, code, message }。
 */
function validatePublicUrl(input, options = {}) {
  const allowHttpForTests =
    Boolean(options) && options.allowHttpForTests === true

  if (typeof input !== 'string' || input.trim() === '') {
    return fail('invalid_url', { reason: 'missing_url' })
  }
  const raw = input.trim()
  if (raw.length > MAX_URL_LENGTH || byteLength(raw) > MAX_URL_LENGTH) {
    return fail('url_too_long')
  }
  if (URL_CONTROL_OR_SPACE.test(raw)) {
    return fail('invalid_url', { reason: 'control_or_space' })
  }
  // 先按字符串拦截：URL 解析会丢掉 fragment，不能只依赖解析后的 hash。
  if (raw.includes('#')) {
    return fail('url_fragment')
  }
  // 解析前拦截含凭据或协议头的明显异常，避免 URL 归一化带来歧义。
  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):(\/\/)?/.exec(raw)
  if (!schemeMatch) {
    return fail('invalid_url', { reason: 'missing_scheme' })
  }
  const scheme = schemeMatch[1].toLowerCase()
  if (scheme !== 'https' && scheme !== 'http') {
    return fail('non_http_scheme')
  }
  if (scheme === 'http' && !allowHttpForTests) {
    return fail('insecure_url')
  }

  let parsed
  try {
    parsed = new URL(raw)
  } catch (error) {
    return fail('invalid_url', { reason: 'parse_error' })
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return fail('non_http_scheme')
  }
  if (parsed.username !== '' || parsed.password !== '') {
    return fail('url_credentials')
  }
  if (parsed.hash !== '') {
    return fail('url_fragment')
  }
  if (parsed.hostname === '') {
    return fail('invalid_url', { reason: 'missing_host' })
  }
  if (isBlockedHostname(parsed.hostname)) {
    return fail('blocked_host')
  }

  return {
    ok: true,
    url: parsed.toString(),
    hostname: parsed.hostname,
    scheme: parsed.protocol.slice(0, -1)
  }
}

/**
 * 纯函数：校验期望内容条件。
 * title 必填；summary / marker 可选，一旦提供必须非空、无控制字符、有限长度。
 */
function validateCriteria(input) {
  if (!isPlainObject(input)) {
    return fail('invalid_criteria', { reason: 'not_object' })
  }
  const rules = [
    { key: 'title', required: true, maxBytes: MAX_TITLE_BYTES },
    { key: 'summary', required: false, maxBytes: MAX_SUMMARY_BYTES },
    { key: 'marker', required: false, maxBytes: MAX_MARKER_BYTES }
  ]
  const allowed = rules.map(rule => rule.key)
  if (Object.keys(input).some(key => !allowed.includes(key))) {
    return fail('invalid_criteria', { reason: 'unknown_key' })
  }

  const value = {}
  const checks = []
  for (const rule of rules) {
    const raw = input[rule.key]
    if (raw === undefined || raw === null) {
      if (rule.required) {
        return fail('invalid_criteria', { reason: 'missing', field: rule.key })
      }
      continue
    }
    if (typeof raw !== 'string' || raw.trim() === '') {
      return fail('invalid_criteria', { reason: 'empty', field: rule.key })
    }
    if (byteLength(raw) > rule.maxBytes) {
      return fail('invalid_criteria', { reason: 'too_large', field: rule.key })
    }
    if (CONTROL_CHARS.test(raw)) {
      return fail('invalid_criteria', { reason: 'control', field: rule.key })
    }
    value[rule.key] = normalizeText(raw)
    checks.push(rule.key)
  }

  return { ok: true, criteria: value, checks }
}

/**
 * 真实 transport 必须遵守（并声明）的契约。本模块只校验声明，无法证明其实际
 * 行为；但缺任何一项即安全失败，不提供「默认信任」。
 */
function buildTransportContract() {
  return {
    version: TRANSPORT_CONTRACT_VERSION,
    method: 'GET',
    followRedirects: false,
    resolveToPublicIp: true,
    requestHeaders: { accept: 'text/html' },
    maxResponseBytes: MAX_BODY_BYTES
  }
}

/** 校验 transport 的契约声明；transport.contract() 缺失或不匹配一律拒绝调用。 */
function checkTransportContract(transport) {
  if (!transport || typeof transport.contract !== 'function') {
    return fail('transport_contract_violation', { reason: 'no_contract' })
  }
  let declared
  try {
    declared = transport.contract()
  } catch (error) {
    return fail('transport_contract_violation', { reason: 'contract_threw' })
  }
  if (!isPlainObject(declared)) {
    return fail('transport_contract_violation', { reason: 'not_object' })
  }
  if (declared.version !== TRANSPORT_CONTRACT_VERSION) {
    return fail('transport_contract_violation', { reason: 'version_mismatch' })
  }
  if (declared.method !== 'GET') {
    return fail('transport_contract_violation', { reason: 'method_mismatch' })
  }
  if (declared.followRedirects !== false) {
    return fail('transport_contract_violation', {
      reason: 'redirect_not_disabled'
    })
  }
  if (declared.resolveToPublicIp !== true) {
    return fail('transport_contract_violation', {
      reason: 'public_ip_resolve_not_declared'
    })
  }
  return { ok: true, contract: buildTransportContract() }
}

/** 构造传给 transport 的第二参数；真实 transport 必须按此执行且不得跟随重定向。 */
function buildTransportRequest(url) {
  const contract = buildTransportContract()
  return {
    method: contract.method,
    url,
    redirect: 'manual',
    followRedirects: false,
    headers: Object.assign({}, contract.requestHeaders)
  }
}

function toBuffer(value) {
  if (typeof value === 'string') return Buffer.from(value, 'utf8')
  if (Buffer.isBuffer(value)) return Buffer.from(value)
  if (value instanceof Uint8Array) return Buffer.from(value)
  return null
}

function readHeader(headers, name) {
  if (!isPlainObject(headers)) return undefined
  const wanted = name.toLowerCase()
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() !== wanted) continue
    const value = headers[key]
    if (Array.isArray(value)) return value.join(', ')
    return value
  }
  return undefined
}

function isHtmlContentType(value) {
  if (typeof value !== 'string') return false
  return /^text\/html(?:\s*;.*)?$/i.test(value.trim())
}

/**
 * 纯函数：校验并解码 transport 响应。
 * 返回 { ok: true, html } 或 { ok: false, status, code, message }。
 */
function parsePageResponse(response) {
  if (!isPlainObject(response)) {
    return fail('invalid_response', { reason: 'not_response' })
  }

  const location = readHeader(response.headers, 'location')
  if (response.redirected === true || location !== undefined) {
    return fail('redirect_not_allowed', { reason: 'redirected' })
  }

  if (response.status !== 200) {
    return fail('unexpected_status', {
      httpStatus: typeof response.status === 'number' ? response.status : null
    })
  }

  const contentType = readHeader(response.headers, 'content-type')
  if (!isHtmlContentType(contentType)) {
    return fail('wrong_content_type', { reason: 'not_html' })
  }

  const buffer = toBuffer(response.body)
  if (!buffer) {
    return fail('invalid_response', { reason: 'body_not_bytes' })
  }
  if (buffer.length > MAX_BODY_BYTES) {
    return fail('body_too_large', { reason: 'over_limit' })
  }

  let html
  try {
    // 用 Node 内建解码器的 fatal 模式判定 UTF-8 合法性。不使用全局 TextDecoder：
    // jsdom 等测试环境注入的实现会忽略 fatal，把非法字节静默降级为 U+FFFD。
    html = new NodeTextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch (error) {
    return fail('invalid_utf8', { reason: 'decode_failed' })
  }

  return { ok: true, html }
}

/**
 * 纯函数：在 HTML 里定位期望内容。
 * 比较前统一解码常见实体、去标签、压缩空白，按「整段包含」判断。
 */
function decodeEntities(text) {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;/gi, "'")
    .replace(/&amp;/gi, '&')
}

function stripTags(html) {
  // 抽取标签内的属性值（如 data-marker="..."）：唯一标记常放在属性里，不能丢。
  const attributeValues = []
  const textOnly = html.replace(/<[^>]*>/g, tag => {
    const attrPattern = /=\s*(?:"([^"]*)"|'([^']*)')/g
    let match
    while ((match = attrPattern.exec(tag)) !== null) {
      attributeValues.push(match[1] !== undefined ? match[1] : match[2])
    }
    return ' '
  })
  return decodeEntities(`${attributeValues.join('\n')}\n${textOnly}`)
}

// 行内标签会把一段文字拆开（如 `公开页<span>核验</span>标题`），因此在「包含」判断前
// 去掉所有空白再比较，避免标签边界被当作词间空格导致误判。
function squashWhitespace(value) {
  return value.replace(/\s+/g, '')
}

function containsNormalized(haystack, needle) {
  const target = squashWhitespace(needle)
  if (target === '') return false
  return squashWhitespace(haystack).includes(target)
}

/** 返回 { ok: true } 或首个不满足的条件（title → summary → marker 顺序）。 */
function matchExpectedContent(html, criteria) {
  const text = stripTags(html)
  for (const key of ['title', 'summary', 'marker']) {
    if (criteria[key] === undefined) continue
    if (!containsNormalized(text, criteria[key])) {
      return fail(`${key}_mismatch`, { reason: `${key}_missing`, field: key })
    }
  }
  return { ok: true }
}

/**
 * 给结果补 readiness：只有 status === verified 时 verificationStatus 为 verified，
 * 其余一律 pending_confirmation；publishReady / notionReady 恒为 false。
 */
function attachReadiness(result) {
  const verified =
    result.status === VERIFICATION_STATUS.VERIFIED && result.ok === true
  return Object.assign({}, result, {
    verified,
    readiness: {
      verificationStatus: verified
        ? VERIFICATION_STATUS.VERIFIED
        : VERIFICATION_STATUS.PENDING_CONFIRMATION,
      notionReady: false,
      publishReady: false
    }
  })
}

/**
 * 构造公开页核验器。
 *
 * @param {object} options
 * @param {(url: string, options: object) => Promise<object>} [options.transport]
 *   发起真实 GET 的唯一出口。实现必须遵守 buildTransportContract()。
 * @param {boolean} [options.allowHttpForTests] 仅测试 fixture 使用。
 */
function createPublicPageVerifier(options = {}) {
  const transport =
    options && typeof options.transport === 'function'
      ? options.transport
      : null
  const allowHttpForTests =
    Boolean(options) && options.allowHttpForTests === true

  /** 核验入口：{ url, expected } → verified / pending_confirmation / failed。 */
  async function verify(input) {
    const source = isPlainObject(input) ? input : {}

    const urlResult = validatePublicUrl(source.url, { allowHttpForTests })
    if (!urlResult.ok) {
      return attachReadiness(urlResult)
    }

    const criteriaResult = validateCriteria(source.expected)
    if (!criteriaResult.ok) {
      return attachReadiness(criteriaResult)
    }

    if (!transport) {
      return attachReadiness(fail('missing_transport'))
    }

    const contractResult = checkTransportContract(transport)
    if (!contractResult.ok) {
      return attachReadiness(contractResult)
    }

    let response
    try {
      response = await transport(
        urlResult.url,
        buildTransportRequest(urlResult.url)
      )
    } catch (error) {
      // 原始错误（可能含 URL / headers / 内网地址 / 响应片段）一律不采用、不上抛。
      return attachReadiness(
        fail('transport_error', { reason: 'transport_threw' })
      )
    }

    const parsed = parsePageResponse(response)
    if (!parsed.ok) {
      return attachReadiness(parsed)
    }

    const matched = matchExpectedContent(parsed.html, criteriaResult.criteria)
    if (!matched.ok) {
      return attachReadiness(matched)
    }

    return attachReadiness({
      ok: true,
      status: VERIFICATION_STATUS.VERIFIED,
      code: 'verified',
      message: '公开页已核验：页面内容与期望一致。',
      url: urlResult.url,
      checks: criteriaResult.checks
    })
  }

  return {
    hasTransport: Boolean(transport),
    contract: buildTransportContract(),
    verify
  }
}

/** 模块级入口：未注入 transport 时安全失败；不读取任何全局网络实现。 */
function verifyPublicPage(input = {}) {
  const source = isPlainObject(input) ? input : {}
  const verifier = createPublicPageVerifier({
    transport: source.transport,
    allowHttpForTests: source.allowHttpForTests === true
  })
  return verifier.verify({ url: source.url, expected: source.expected })
}

module.exports = {
  FAILURE_TEXT,
  MAX_BODY_BYTES,
  MAX_URL_LENGTH,
  TRANSPORT_CONTRACT_VERSION,
  VERIFICATION_STATUS,
  buildTransportContract,
  buildTransportRequest,
  checkTransportContract,
  createPublicPageVerifier,
  isBlockedHostname,
  matchExpectedContent,
  parsePageResponse,
  validateCriteria,
  validatePublicUrl,
  verifyPublicPage
}
