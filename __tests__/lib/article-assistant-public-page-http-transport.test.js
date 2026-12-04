const { EventEmitter } = require('events')
const http = require('http')

const {
  FAILURE_TEXT,
  MAX_BODY_BYTES,
  TRANSPORT_CONTRACT_VERSION,
  buildTransportContract,
  createPublicPageVerifier,
  verifyPublicPage
} = require('@/lib/article-assistant/public-page-verifier')
const {
  DEFAULT_TIMEOUT_MS,
  FAILURE_TEXT: TRANSPORT_FAILURE_TEXT,
  MAX_TIMEOUT_MS,
  createHttpTransport,
  createPublicPageHttpTransport
} = require('@/lib/article-assistant/public-page-http-transport')

const TITLE = '公开页核验标题'
const SUMMARY = '这是摘要中的唯一句子。'
const MARKER = 'marker-7f3c9a1b-verify-only'
const EXPECTED = { title: TITLE, summary: SUMMARY, marker: MARKER }
const PUBLIC_URL = 'https://blog.example.com/posts/hello-world'
const PUBLIC_IP = '93.184.216.34'
const PUBLIC_IP_2 = '93.184.216.35'
const PUBLIC_IPV6 = '2606:2800:220:1:248:1893:25c8:1946'
const SECRET = 'secret-token-SHOULD-NOT-LEAK-1a2b3c'

function htmlPage() {
  return [
    '<!doctype html><html lang="zh-CN"><head>',
    `<title>${TITLE} | Demo Blog</title>`,
    '<meta charset="utf-8">',
    '</head><body><main>',
    '<h1>公开页核验标题</h1>',
    `<p>${SUMMARY}</p>`,
    `<span data-marker="${MARKER}"></span>`,
    '</main></body></html>'
  ].join('\n')
}

function htmlResponse(overrides = {}) {
  return Object.assign(
    {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      chunks: [Buffer.from(htmlPage(), 'utf8')]
    },
    overrides
  )
}

/** Fake response stream：只在测试显式 emit 时产生 data/end。 */
function createFakeResponse({ status = 200, headers = {}, chunks = [] } = {}) {
  const res = new EventEmitter()
  res.statusCode = status
  res.headers = headers
  res.destroyed = false
  res.destroy = jest.fn(() => {
    res.destroyed = true
  })
  res.chunks = chunks
  res.emitChunks = list => {
    for (const chunk of list) {
      if (res.destroyed) return
      res.emit('data', chunk)
    }
  }
  return res
}

/**
 * Fake HTTP(S) requester：记录 options，返回 fake ClientRequest，不建立任何连接。
 * responder 返回如下之一，由 req.end() 编排：
 * - { response }：立即把该 fake 响应交给 transport
 * - { error }：发出连接错误
 * - 'hang'：不响应，直到测试手动驱动
 */
function createFakeHttp(responder) {
  const calls = []
  const request = jest.fn((options, onResponse) => {
    const req = new EventEmitter()
    req.options = options
    req.onResponse = onResponse
    req.destroyed = false
    req.ended = false
    req.setTimeout = jest.fn((ms, handler) => {
      req.timeoutMs = ms
      req.timeoutHandler = handler
      return req
    })
    req.destroy = jest.fn(() => {
      req.destroyed = true
    })
    req.end = jest.fn(() => {
      req.ended = true
      const outcome =
        typeof responder === 'function' ? responder(options, req) : responder
      if (!outcome || outcome === 'hang') return
      Promise.resolve().then(() => {
        if (outcome.error) {
          req.emit(
            'error',
            new Error(`connect ECONNREFUSED ${PUBLIC_IP} auth ${SECRET}`)
          )
          return
        }
        if (outcome.response) onResponse(outcome.response)
      })
    })
    calls.push({ options, req })
    return req
  })
  request.calls = calls
  return request
}

/**
 * Fake lookup：记录 hostname 与 options，按队列返回全部 A/AAAA。
 * 队列末项会重复使用，便于模拟「二次解析返回私网」。
 */
function createFakeLookup(answers) {
  const queue = Array.isArray(answers) ? answers.slice() : [answers]
  const calls = []
  const lookup = jest.fn((hostname, options, callback) => {
    calls.push({ hostname, options })
    const next = queue.length > 1 ? queue.shift() : queue[0]
    if (next && next.error) {
      callback(new Error(next.error))
      return
    }
    callback(null, next)
  })
  lookup.calls = calls
  return lookup
}

function publicLookup() {
  return createFakeLookup([{ address: PUBLIC_IP, family: 4 }])
}

/** Lookup 完全由测试手动驱动（调用时不回调），用于验证 DNS 阶段的统一截止期限。 */
function createManualLookup() {
  const calls = []
  const lookup = jest.fn((hostname, options, callback) => {
    calls.push({ hostname, options, callback })
  })
  lookup.calls = calls
  return lookup
}

/** 组合 fake lookup + fake request 构造 transport，并返回各 fake 以便断言。 */
function setup(overrides = {}) {
  const request =
    overrides.request ||
    createFakeHttp(
      overrides.responder ||
        (() => ({ response: createFakeResponse(htmlResponse()) }))
    )
  const lookup = overrides.lookup || publicLookup()
  const httpRequest =
    overrides.httpRequest ||
    createFakeHttp(() => ({ response: createFakeResponse(htmlResponse()) }))
  const transport = createPublicPageHttpTransport({
    request,
    lookup,
    httpRequest,
    timeoutMs: overrides.timeoutMs,
    maxResponseBytes: overrides.maxResponseBytes,
    allowHttpForTests: overrides.allowHttpForTests
  })
  return { transport, request, lookup, httpRequest }
}

/** 推进若干轮微任务（fake 响应在 end 后以微任务编排）。 */
async function flush(times = 30) {
  for (let i = 0; i < times; i += 1) {
    await Promise.resolve()
  }
}

/** 等待 transport 的结果；成功返回响应，失败返回脱敏的 transportFailure。 */
async function settle(promise) {
  try {
    return { ok: true, response: await promise }
  } catch (error) {
    return { ok: false, failure: error.transportFailure, error }
  }
}

/**
 * 按 Node 的 lookup 契约调用注入的固定 resolver，返回归一化结果：
 * { address, family }（单值）、{ addresses }（all:true）或 { error }。
 */
function callLookup(lookup, hostname, options) {
  return new Promise(resolve => {
    lookup(hostname, options || {}, (error, address, family) => {
      if (error) {
        resolve({ error, code: error.code, message: error.message })
        return
      }
      if (Array.isArray(address)) {
        resolve({ addresses: address })
        return
      }
      resolve({ address, family })
    })
  })
}

/**
 * 调用 transport 并等待 lookup + 请求发出。
 * 返回 { pending }：包一层对象，避免 async 返回 promise 时被 await 自动 adopt（会死锁）。
 */
async function start(url, setupResult) {
  const pending = settle(setupResult.transport(url, { method: 'GET' }))
  await flush()
  return { pending }
}

function expectRedactedFailure(outcome, code) {
  expect(outcome.ok).toBe(false)
  expect(outcome.failure).toEqual({
    ok: false,
    code,
    message: TRANSPORT_FAILURE_TEXT[code]
  })
  // 抛出的错误本身也只能带固定 code 与固定文案，且不带 cause。
  expect(outcome.error.name).toBe('PublicPageTransportError')
  expect(outcome.error.code).toBe(code)
  expect(outcome.error.cause).toBeUndefined()
  const serialized = JSON.stringify({
    message: outcome.error.message,
    code: outcome.error.code,
    failure: outcome.failure,
    ownKeys: Object.keys(outcome.error)
  })
  expect(serialized).not.toContain('example.com')
  expect(serialized).not.toContain(PUBLIC_IP)
  expect(serialized).not.toContain('ECONNREFUSED')
  expect(serialized).not.toContain(SECRET)
  expect(serialized).not.toContain('content-type')
  expect(outcome.error.stack).toBeDefined()
}

/** 通过 verifier 跑一次完整核验，返回 verifier 的结果（失败一律 pending/failed）。 */
async function verifyThrough(
  outcomeFactory,
  { url = PUBLIC_URL, lookup } = {}
) {
  const request = createFakeHttp(outcomeFactory)
  const { transport } = setup({ request, lookup })
  const verifier = createPublicPageVerifier({ transport })
  expect(verifier.hasTransport).toBe(true)
  const promise = verifier.verify({ url, expected: EXPECTED })
  // 等 verifier -> transport 发出请求。
  for (let i = 0; i < 8 && request.calls.length === 0; i += 1) {
    await flush(4)
  }
  if (request.calls.length > 0) {
    const { req } = request.calls[0]
    const driven = outcomeFactory(req.options, req)
    if (driven && driven.response) {
      const res = driven.response
      req.onResponse(res)
      res.emitChunks(res.chunks)
      res.emit('end')
    }
  }
  return promise
}

describe('article assistant public page http transport (fake lookup + fake request)', () => {
  describe('factory and default wiring', () => {
    test('module only exposes an explicit factory and no default transport', () => {
      expect(typeof createPublicPageHttpTransport).toBe('function')
      expect(createHttpTransport).toBe(createPublicPageHttpTransport)
      expect(MAX_TIMEOUT_MS).toBe(60000)
      expect(DEFAULT_TIMEOUT_MS).toBe(10000)
      const exported = require('@/lib/article-assistant/public-page-http-transport')
      expect(exported.defaultTransport).toBeUndefined()
      expect(exported.transport).toBeUndefined()
      expect(exported.createTransport).toBeUndefined()
    })

    test('loading this module performs no network and no DNS resolution', () => {
      const fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(() => {
        throw new Error('network access is forbidden in this fixture')
      })
      jest.isolateModules(() => {
        const fresh = require('@/lib/article-assistant/public-page-http-transport')
        expect(typeof fresh.createPublicPageHttpTransport).toBe('function')
      })
      expect(fetchSpy).not.toHaveBeenCalled()
      fetchSpy.mockRestore()
    })

    test('without injected request/lookup it fails closed and never dials', async () => {
      const transport = createPublicPageHttpTransport({ timeoutMs: 50 })
      expect(transport.configured).toBe(false)
      const outcome = await settle(transport(PUBLIC_URL, { method: 'GET' }))
      expectRedactedFailure(outcome, 'invalid_url')

      // 只给 request 或只给 lookup 都不构成可用的 transport。
      const onlyRequest = createPublicPageHttpTransport({
        request: createFakeHttp(() => 'hang')
      })
      expect(onlyRequest.configured).toBe(false)
      expect((await settle(onlyRequest(PUBLIC_URL))).failure.code).toBe(
        'invalid_url'
      )

      const onlyLookup = createPublicPageHttpTransport({
        lookup: publicLookup()
      })
      expect(onlyLookup.configured).toBe(false)
      expect((await settle(onlyLookup(PUBLIC_URL))).failure.code).toBe(
        'invalid_url'
      )

      // allowHttpForTests 但没有 httpRequest：不可用，也不会降级去用 https request。
      const request = createFakeHttp(() => 'hang')
      const noHttp = createPublicPageHttpTransport({
        request,
        lookup: publicLookup(),
        allowHttpForTests: true
      })
      expect(noHttp.configured).toBe(false)
      expect(request).not.toHaveBeenCalled()
    })

    test('default verifier still has no transport and never calls the fake request', async () => {
      const http = createFakeHttp(() => 'hang')
      const lookup = publicLookup()
      // 创建 transport 但绝不注入给默认 verifier。
      createPublicPageHttpTransport({ request: http, lookup })

      const verifier = createPublicPageVerifier()
      expect(verifier.hasTransport).toBe(false)
      expect(buildTransportContract().resolveToPublicIp).toBe(true)
      const result = await verifier.verify({
        url: PUBLIC_URL,
        expected: EXPECTED
      })
      expect(result.ok).toBe(false)
      expect(result.status).not.toBe('verified')
      expect(result.code).toBe('no_transport')
      expect(result.message).toBe(FAILURE_TEXT.missing_transport)

      const moduleLevel = await verifyPublicPage({
        url: PUBLIC_URL,
        expected: EXPECTED
      })
      expect(moduleLevel.code).toBe('no_transport')
      expect(http).not.toHaveBeenCalled()
      expect(lookup).not.toHaveBeenCalled()
    })

    test('contract() equals the verifier declaration', () => {
      const { transport } = setup()
      expect(transport.contract()).toEqual(buildTransportContract())
      expect(transport.contract().version).toBe(TRANSPORT_CONTRACT_VERSION)
      expect(transport.contract().method).toBe('GET')
      expect(transport.contract().followRedirects).toBe(false)
      expect(transport.contract().resolveToPublicIp).toBe(true)
      expect(transport.contract().maxResponseBytes).toBe(MAX_BODY_BYTES)
      expect(transport.maxResponseBytes).toBe(MAX_BODY_BYTES)
      expect(transport.timeoutMs).toBe(DEFAULT_TIMEOUT_MS)
      expect(transport.configured).toBe(true)
    })

    test('maxResponseBytes / timeoutMs can only be tightened, never relaxed', () => {
      expect(setup({ maxResponseBytes: 2048 }).transport.maxResponseBytes).toBe(
        2048
      )
      expect(
        setup({ maxResponseBytes: 10 * 1024 * 1024 }).transport.maxResponseBytes
      ).toBe(MAX_BODY_BYTES)
      expect(setup({ maxResponseBytes: -1 }).transport.maxResponseBytes).toBe(
        MAX_BODY_BYTES
      )
      expect(setup({ timeoutMs: 10 * 60 * 1000 }).transport.timeoutMs).toBe(
        MAX_TIMEOUT_MS
      )
      expect(setup({ timeoutMs: -5 }).transport.timeoutMs).toBe(
        DEFAULT_TIMEOUT_MS
      )
    })
  })

  describe('URL and DNS safety', () => {
    test('rejects non-https, credentials, fragments and blocked hosts before any lookup', async () => {
      const cases = [
        ['http://blog.example.com/a', 'invalid_url'],
        ['https://user:pass@blog.example.com/a', 'invalid_url'],
        ['https://blog.example.com/a#frag', 'invalid_url'],
        ['ftp://blog.example.com/a', 'invalid_url'],
        ['not a url', 'invalid_url'],
        ['https://127.0.0.1/a', 'blocked_host'],
        ['https://localhost/a', 'blocked_host'],
        ['https://[::1]/a', 'blocked_host'],
        ['https://10.1.2.3/a', 'blocked_host'],
        ['https://169.254.169.254/a', 'blocked_host'],
        ['https://192.168.1.1/a', 'blocked_host']
      ]
      for (const [url, code] of cases) {
        const result = setup()
        const outcome = await settle(result.transport(url, { method: 'GET' }))
        expectRedactedFailure(outcome, code)
        expect(result.lookup).not.toHaveBeenCalled()
        expect(result.request).not.toHaveBeenCalled()
      }
    })

    test('http is only usable when allowHttpForTests injects an explicit httpRequest', async () => {
      const strict = setup()
      expectRedactedFailure(
        await settle(
          strict.transport('http://blog.example.com/a', { method: 'GET' })
        ),
        'invalid_url'
      )
      expect(strict.lookup).not.toHaveBeenCalled()
      expect(strict.request).not.toHaveBeenCalled()
      expect(strict.httpRequest).not.toHaveBeenCalled()

      const fixture = setup({ allowHttpForTests: true })
      const { pending } = await start('http://blog.example.com/a', fixture)
      // http 必须走 httpRequest，绝不走 https request。
      expect(fixture.request).not.toHaveBeenCalled()
      expect(fixture.httpRequest).toHaveBeenCalledTimes(1)
      expect(fixture.lookup.calls[0]).toEqual({
        hostname: 'blog.example.com',
        options: { all: true }
      })
      const { req } = fixture.httpRequest.calls[0]
      expect(req.options.host).toBeUndefined()
      expect(req.options.hostname).toBe('blog.example.com')
      expect(req.options.port).toBe(80)
      expect(req.options.servername).toBeUndefined()
      expect(req.options.headers.host).toBe('blog.example.com')
      expect(
        await callLookup(req.options.lookup, 'blog.example.com', { all: true })
      ).toEqual({
        addresses: [{ address: PUBLIC_IP, family: 4 }]
      })
      const res = createFakeResponse(htmlResponse())
      req.onResponse(res)
      res.emitChunks(res.chunks)
      res.emit('end')
      const outcome = await pending
      expect(outcome.ok).toBe(true)
      expect(outcome.response.redirected).toBe(false)
    })

    test('pins the connection to the validated IP while keeping Host header and SNI', async () => {
      const result = setup()
      const { pending } = await start(PUBLIC_URL, result)

      // DNS：只查一次，且必须以 all:true 取全部 A/AAAA。
      expect(result.lookup).toHaveBeenCalledTimes(1)
      expect(result.lookup.calls[0]).toEqual({
        hostname: 'blog.example.com',
        options: { all: true }
      })

      expect(result.request).toHaveBeenCalledTimes(1)
      const { options, req } = result.request.calls[0]
      // 不再把 IP 塞进 host；Node 的解析由固定 lookup 接管，连接目标即预校验 IP。
      expect(options.host).toBeUndefined()
      expect(options.hostname).toBe('blog.example.com')
      expect(options.port).toBe(443)
      expect(options.path).toBe('/posts/hello-world')
      expect(options.method).toBe('GET')
      expect(options.agent).toBe(false)
      expect(options.autoSelectFamily).toBe(false)
      // Host 头与 TLS SNI 仍是原主机名。
      expect(options.servername).toBe('blog.example.com')
      expect(options.headers).toEqual({
        accept: 'text/html',
        host: 'blog.example.com'
      })
      // Node 调用该 lookup 只会拿到预校验 IP，不会重新查询 DNS。
      expect(typeof options.lookup).toBe('function')
      expect(
        await callLookup(options.lookup, 'blog.example.com', { all: true })
      ).toEqual({
        addresses: [{ address: PUBLIC_IP, family: 4 }]
      })
      expect(
        await callLookup(options.lookup, 'blog.example.com', { family: 4 })
      ).toEqual({
        address: PUBLIC_IP,
        family: 4
      })
      expect(result.lookup).toHaveBeenCalledTimes(1)

      const res = createFakeResponse(htmlResponse())
      req.onResponse(res)
      res.emitChunks(res.chunks)
      res.emit('end')

      const outcome = await pending
      expect(outcome.ok).toBe(true)
      expect(outcome.response).toEqual({
        status: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
        body: Buffer.from(htmlPage(), 'utf8'),
        redirected: false
      })
    })

    test('keeps an explicit port in Host header and dials the pinned IP with that port', async () => {
      const result = setup()
      const { pending } = await start(
        'https://blog.example.com:8443/a?x=1',
        result
      )
      const { options, req } = result.request.calls[0]
      expect(options.host).toBeUndefined()
      expect(options.hostname).toBe('blog.example.com')
      expect(options.port).toBe(8443)
      expect(options.path).toBe('/a?x=1')
      expect(options.headers.host).toBe('blog.example.com:8443')
      expect(options.servername).toBe('blog.example.com')
      expect(await callLookup(options.lookup, 'blog.example.com', {})).toEqual({
        address: PUBLIC_IP,
        family: 4
      })
      // 正常结束响应：显式端口不影响响应读取。
      const res = createFakeResponse(htmlResponse())
      req.onResponse(res)
      res.emitChunks(res.chunks)
      res.emit('end')
      const outcome = await pending
      expect(outcome.ok).toBe(true)
    })

    test('accepts a public AAAA-only answer and pins the IPv6 address', async () => {
      const lookup = createFakeLookup([{ address: PUBLIC_IPV6, family: 6 }])
      const result = setup({
        lookup,
        responder: () => ({ response: createFakeResponse(htmlResponse()) })
      })
      const { pending } = await start(PUBLIC_URL, result)
      const { req } = result.request.calls[0]
      const res = createFakeResponse(htmlResponse())
      req.onResponse(res)
      res.emitChunks(res.chunks)
      res.emit('end')
      const outcome = await pending
      expect(outcome.ok).toBe(true)
      const { options } = result.request.calls[0]
      expect(options.host).toBeUndefined()
      expect(options.hostname).toBe('blog.example.com')
      expect(options.servername).toBe('blog.example.com')
      expect(
        await callLookup(options.lookup, 'blog.example.com', { all: true })
      ).toEqual({
        addresses: [{ address: PUBLIC_IPV6, family: 6 }]
      })
      expect(
        await callLookup(options.lookup, 'blog.example.com', { family: 6 })
      ).toEqual({
        address: PUBLIC_IPV6,
        family: 6
      })
    })

    test('uses the first validated address when several public addresses are returned', async () => {
      const lookup = createFakeLookup([
        [
          { address: PUBLIC_IP, family: 4 },
          { address: PUBLIC_IP_2, family: 4 },
          { address: PUBLIC_IPV6, family: 6 }
        ]
      ])
      const result = setup({ lookup })
      const { pending } = await start(PUBLIC_URL, result)
      const { options, req } = result.request.calls[0]
      expect(options.host).toBeUndefined()
      // 全部地址都通过校验，但连接只 pin 首个。
      expect(
        await callLookup(options.lookup, 'blog.example.com', { all: true })
      ).toEqual({
        addresses: [{ address: PUBLIC_IP, family: 4 }]
      })
      expect(
        await callLookup(options.lookup, 'blog.example.com', { family: 4 })
      ).toEqual({
        address: PUBLIC_IP,
        family: 4
      })
      // 结束请求，避免残留超时计时器。
      const res = createFakeResponse(htmlResponse())
      req.onResponse(res)
      res.emitChunks(res.chunks)
      res.emit('end')
      expect((await pending).ok).toBe(true)
    })

    test('rejects private or mixed A + AAAA answers without dialing', async () => {
      const answers = [
        [{ address: '10.0.0.5', family: 4 }],
        [{ address: '127.0.0.1', family: 4 }],
        [{ address: '169.254.169.254', family: 4 }],
        [{ address: '0.0.0.0', family: 4 }],
        [{ address: '::1', family: 6 }],
        [{ address: 'fd12:3456::1', family: 6 }],
        [
          [
            { address: PUBLIC_IPV6, family: 6 },
            { address: 'fe80::1', family: 6 }
          ]
        ],
        [],
        [{ address: 'not-an-ip', family: 4 }],
        [{ address: '93.184.216.999', family: 4 }]
      ]
      for (const answer of answers) {
        const result = setup({ lookup: createFakeLookup(answer) })
        const outcome = await settle(
          result.transport(PUBLIC_URL, { method: 'GET' })
        )
        expectRedactedFailure(outcome, 'dns_failed')
        expect(result.request).not.toHaveBeenCalled()
      }

      // 混合 A 公网 + AAAA 私网：即便首个是公网也必须整单拒绝。
      const mixed = setup({
        lookup: createFakeLookup([
          [
            { address: PUBLIC_IP, family: 4 },
            { address: 'fc00::1', family: 6 }
          ]
        ])
      })
      expectRedactedFailure(
        await settle(mixed.transport(PUBLIC_URL, { method: 'GET' })),
        'dns_failed'
      )
      expect(mixed.request).not.toHaveBeenCalled()
    })

    test('rejects lookup errors and throwing lookups without leaking errno', async () => {
      const lookups = [
        createFakeLookup([{ error: 'ENOTFOUND blog.example.com' }]),
        jest.fn(() => {
          throw new Error(`getaddrinfo EAI_AGAIN blog.example.com ${SECRET}`)
        })
      ]
      for (const lookup of lookups) {
        const result = setup({ lookup })
        const outcome = await settle(
          result.transport(PUBLIC_URL, { method: 'GET' })
        )
        expectRedactedFailure(outcome, 'dns_failed')
        expect(result.request).not.toHaveBeenCalled()
      }
    })

    test('DNS rebinding: one lookup only, and a later private answer never becomes the dial target', async () => {
      // 同一连接只用一次解析结果；resolver 队列下一项是私网，也不会被二次查询。
      const lookup = createFakeLookup([
        [{ address: PUBLIC_IP, family: 4 }],
        [{ address: '10.0.0.5', family: 4 }]
      ])
      const result = setup({ lookup })
      const { pending } = await start(PUBLIC_URL, result)
      expect(lookup).toHaveBeenCalledTimes(1)
      expect(result.request).toHaveBeenCalledTimes(1)
      const { options, req } = result.request.calls[0]
      expect(options.host).toBeUndefined()
      expect(options.hostname).toBe('blog.example.com')
      // 连接前再次要求解析（Node 可能调用多次）：仍只返回首次校验 IP。
      expect(
        await callLookup(options.lookup, 'blog.example.com', { all: true })
      ).toEqual({
        addresses: [{ address: PUBLIC_IP, family: 4 }]
      })
      expect(
        await callLookup(options.lookup, 'blog.example.com', { all: true })
      ).toEqual({
        addresses: [{ address: PUBLIC_IP, family: 4 }]
      })
      // pinned lookup 不会重新查询已注入的 resolver（其队列下一项是私网）。
      expect(lookup).toHaveBeenCalledTimes(1)

      // 结束该请求，避免残留超时计时器；链接目标保持首次校验的 IP。
      const res = createFakeResponse(htmlResponse())
      req.onResponse(res)
      res.emitChunks(res.chunks)
      res.emit('end')
      expect((await pending).ok).toBe(true)

      // resolver 已被污染为私网后，下一次请求整体拒绝，绝不连私网。
      const rebound = setup({
        lookup: createFakeLookup([{ address: '10.0.0.5', family: 4 }])
      })
      expectRedactedFailure(
        await settle(rebound.transport(PUBLIC_URL, { method: 'GET' })),
        'dns_failed'
      )
      expect(rebound.request).not.toHaveBeenCalled()
    })

    test('pinned resolver refuses a foreign host or a mismatched family and never re-resolves DNS', async () => {
      const request = createFakeHttp(() => 'hang')
      const result = setup({ request })
      const { pending } = await start(PUBLIC_URL, result)
      const { options, req } = result.request.calls[0]

      const foreign = await callLookup(options.lookup, 'evil.example.com', {
        all: true
      })
      expect(foreign.code).toBe('ENOTFOUND')
      expect(foreign.message).not.toContain('example.com')
      expect(foreign.message).not.toContain(PUBLIC_IP)

      // pinned 是 IPv4：要求 family 6 时拒绝，绝不连到未校验 family。
      const wrongFamily = await callLookup(options.lookup, 'blog.example.com', {
        family: 6
      })
      expect(wrongFamily.code).toBe('ENOTFOUND')

      // Node 的两参数形式（hostname, callback）同样只返回 pin 的 IP。
      const twoArg = await new Promise(resolve => {
        options.lookup('blog.example.com', (error, address, family) => {
          resolve({ error, address, family })
        })
      })
      expect(twoArg).toEqual({ error: null, address: PUBLIC_IP, family: 4 })

      // 以上都未触发已注入 resolver 的第二次查询。
      expect(result.lookup).toHaveBeenCalledTimes(1)

      const res = createFakeResponse(htmlResponse())
      req.onResponse(res)
      res.emitChunks(res.chunks)
      res.emit('end')
      expect((await pending).ok).toBe(true)
    })

    test('Node real request options use the original hostname and the pinned resolver', async () => {
      const request = createFakeHttp(() => 'hang')
      const result = setup({ request })
      const { pending } = await start(PUBLIC_URL, result)
      const { options: captured, req } = result.request.calls[0]

      // 用真实 http.Agent 走 Node 的选项归一化与 createSocket 路径；自定义
      // createConnection 返回假 socket，不建立任何真实连接，也不做真实 DNS。
      const agent = new http.Agent()
      let finalOptions
      agent.createConnection = (opts, callback) => {
        finalOptions = opts
        const socket = new EventEmitter()
        socket.destroyed = false
        socket.destroy = () => {}
        socket.setTimeout = () => socket
        socket.setNoDelay = () => {}
        socket.setKeepAlive = () => socket
        socket.write = () => true
        socket.end = () => {}
        socket.resume = () => {}
        process.nextTick(() => callback(null, socket))
        return socket
      }
      const realRequest = http.request(Object.assign({}, captured, { agent }))
      realRequest.on('error', () => {})
      realRequest.end()
      await new Promise(resolve => {
        setTimeout(resolve, 0)
      })
      realRequest.destroy()

      // Node 实际拨号用的是原 hostname（不是 IP），且固定 lookup 被原样带入。
      expect(finalOptions.host).toBe('blog.example.com')
      expect(finalOptions.hostname).toBe('blog.example.com')
      expect(finalOptions.lookup).toBe(captured.lookup)
      expect(
        await callLookup(finalOptions.lookup, finalOptions.host, { all: true })
      ).toEqual({
        addresses: [{ address: PUBLIC_IP, family: 4 }]
      })
      // SNI 与 Host 头不退化。
      expect(captured.servername).toBe('blog.example.com')
      expect(captured.headers.host).toBe('blog.example.com')

      const res = createFakeResponse(htmlResponse())
      req.onResponse(res)
      res.emitChunks(res.chunks)
      res.emit('end')
      expect((await pending).ok).toBe(true)
    })
  })

  describe('response handling', () => {
    test('fails on any 3xx or Location header without following it', async () => {
      const cases = [
        { status: 301, headers: { location: 'https://evil.example/a' } },
        { status: 302, headers: {} },
        { status: 307, headers: { 'content-type': 'text/html' } },
        { status: 308, headers: { location: '/next' } },
        {
          status: 200,
          headers: { 'content-type': 'text/html', location: '/next' }
        }
      ]
      for (const response of cases) {
        const request = createFakeHttp(() => 'hang')
        const result = setup({ request })
        const { pending } = await start(PUBLIC_URL, result)
        const { req } = request.calls[0]
        const res = createFakeResponse({ ...response, chunks: [] })
        req.onResponse(res)
        expectRedactedFailure(await pending, 'redirect_not_allowed')
        // 只发一次请求，绝不跟随；重定向响应被立即 destroy。
        expect(request).toHaveBeenCalledTimes(1)
        expect(res.destroyed).toBe(true)
      }
    })

    test('aborts a hung request at timeoutMs and returns a fixed failure', async () => {
      jest.useFakeTimers()
      try {
        const request = createFakeHttp(() => 'hang')
        const result = setup({ request, timeoutMs: 25 })
        const pending = settle(result.transport(PUBLIC_URL, { method: 'GET' }))
        await flush()
        const { req } = request.calls[0]
        expect(req.ended).toBe(true)
        expect(req.setTimeout).toHaveBeenCalledWith(25, expect.any(Function))

        jest.advanceTimersByTime(25)
        const outcome = await pending
        expectRedactedFailure(outcome, 'timeout')
        expect(req.destroyed).toBe(true)
      } finally {
        jest.useRealTimers()
      }
    })

    test('connection timeout also destroys an in-flight response', async () => {
      jest.useFakeTimers()
      try {
        const request = createFakeHttp(() => 'hang')
        const result = setup({ request, timeoutMs: 40 })
        const pending = settle(result.transport(PUBLIC_URL, { method: 'GET' }))
        await flush()
        const { req } = request.calls[0]
        const res = createFakeResponse(htmlResponse())
        req.onResponse(res)
        // 连接超时回调与总时长超时共用同一 handler。
        req.timeoutHandler()
        expectRedactedFailure(await pending, 'timeout')
        expect(res.destroyed).toBe(true)
        expect(req.destroyed).toBe(true)
        jest.advanceTimersByTime(40)
      } finally {
        jest.useRealTimers()
      }
    })

    test('destroys the response as soon as the streamed body crosses 1MiB', async () => {
      const request = createFakeHttp(() => 'hang')
      const result = setup({ request })
      const { pending } = await start(PUBLIC_URL, result)
      const { req } = request.calls[0]
      const res = createFakeResponse(htmlResponse())
      req.onResponse(res)

      const half = Buffer.alloc(512 * 1024, 0x61)
      res.emitChunks([half])
      // 已累计一半，未超限：仍在读取。
      expect(res.destroyed).toBe(false)
      res.emitChunks([half])
      // 正好 1MiB：允许。
      expect(res.destroyed).toBe(false)
      res.emitChunks([Buffer.alloc(1, 0x62)])
      // 越过 1MiB 立即 destroy，不再继续读取。
      expect(res.destroyed).toBe(true)

      expectRedactedFailure(await pending, 'body_too_large')
      // destroy 后即使 fake 继续吐数据也不会改变结果。
      res.emit('data', Buffer.alloc(1024, 0x63))
      res.emit('end')
    })

    test('accepts a body exactly at the 1MiB limit', async () => {
      const request = createFakeHttp(() => 'hang')
      const result = setup({ request })
      const { pending } = await start(PUBLIC_URL, result)
      const { req } = request.calls[0]
      const res = createFakeResponse(htmlResponse())
      req.onResponse(res)
      res.emitChunks([Buffer.alloc(MAX_BODY_BYTES, 0x61)])
      res.emit('end')
      const outcome = await pending
      expect(outcome.ok).toBe(true)
      expect(outcome.response.body.length).toBe(MAX_BODY_BYTES)
    })

    test('honours a lower maxResponseBytes override', async () => {
      const request = createFakeHttp(() => 'hang')
      const result = setup({ request, maxResponseBytes: 16 })
      const { pending } = await start(PUBLIC_URL, result)
      const { req } = request.calls[0]
      const res = createFakeResponse(htmlResponse())
      req.onResponse(res)
      res.emitChunks([Buffer.alloc(17, 0x61)])
      expectRedactedFailure(await pending, 'body_too_large')
      expect(res.destroyed).toBe(true)
    })

    test('passes only whitelisted response headers upstream', async () => {
      const request = createFakeHttp(() => 'hang')
      const result = setup({ request })
      const { pending } = await start(PUBLIC_URL, result)
      const { req } = request.calls[0]
      const res = createFakeResponse({
        status: 200,
        headers: {
          'content-type': 'text/html',
          'content-length': '2',
          'set-cookie': `session=${SECRET}`
        },
        chunks: [Buffer.from('<h1>公开页核验标题</h1>')]
      })
      req.onResponse(res)
      res.emitChunks(res.chunks)
      res.emit('end')
      const outcome = await pending
      expect(outcome.ok).toBe(true)
      expect(outcome.response.headers).toEqual({
        'content-type': 'text/html',
        'content-length': '2'
      })
      expect(JSON.stringify(outcome.response.headers)).not.toContain(SECRET)
    })

    test('reports request / response errors as fixed failures without error text', async () => {
      const failing = createFakeHttp(() => ({ error: 'ECONNREFUSED' }))
      const first = setup({ request: failing })
      expectRedactedFailure(
        await settle(first.transport(PUBLIC_URL, { method: 'GET' })),
        'request_failed'
      )

      const request = createFakeHttp(() => 'hang')
      const second = setup({ request })
      const { pending } = await start(PUBLIC_URL, second)
      const { req } = request.calls[0]
      const res = createFakeResponse(htmlResponse())
      req.onResponse(res)
      res.emit('error', new Error(`read ECONNRESET ${PUBLIC_IP} ${SECRET}`))
      expectRedactedFailure(await pending, 'request_failed')
    })

    test('reports a throwing requester and an aborted response as fixed failures', async () => {
      const throwing = createPublicPageHttpTransport({
        request: () => {
          throw new Error(`cannot dial ${PUBLIC_IP} ${SECRET}`)
        },
        lookup: publicLookup()
      })
      expectRedactedFailure(
        await settle(throwing(PUBLIC_URL, { method: 'GET' })),
        'request_failed'
      )

      const request = createFakeHttp(() => 'hang')
      const result = setup({ request })
      const { pending } = await start(PUBLIC_URL, result)
      const { req } = request.calls[0]
      const res = createFakeResponse(htmlResponse())
      req.onResponse(res)
      res.emit('aborted')
      expectRedactedFailure(await pending, 'aborted')
    })

    test('treats a non-buffer body chunk as an invalid response', async () => {
      const request = createFakeHttp(() => 'hang')
      const result = setup({ request })
      const { pending } = await start(PUBLIC_URL, result)
      const { req } = request.calls[0]
      const res = createFakeResponse(htmlResponse())
      req.onResponse(res)
      res.emit('data', 42)
      expectRedactedFailure(await pending, 'invalid_response')
    })

    test('stops reading after a settled failure and never resolves twice', async () => {
      const request = createFakeHttp(() => 'hang')
      const result = setup({ request })
      const { pending } = await start(PUBLIC_URL, result)
      const { req } = request.calls[0]
      const res = createFakeResponse(htmlResponse())
      req.onResponse(res)
      res.emitChunks([Buffer.alloc(MAX_BODY_BYTES + 1)])
      const outcome = await pending
      expect(outcome.ok).toBe(false)
      // 后续事件不再改变已确定的结果。
      res.emit('end')
      expect(outcome.failure.code).toBe('body_too_large')
    })
  })

  describe('unified deadline covers DNS, connect and read (fake timers)', () => {
    test('a lookup that never calls back times out instead of hanging forever', async () => {
      jest.useFakeTimers()
      try {
        const lookup = createManualLookup()
        const result = setup({ lookup, timeoutMs: 30 })
        const pending = settle(result.transport(PUBLIC_URL, { method: 'GET' }))
        await flush()
        expect(lookup).toHaveBeenCalledTimes(1)
        expect(result.request).not.toHaveBeenCalled()

        jest.advanceTimersByTime(30)
        const outcome = await pending
        expectRedactedFailure(outcome, 'timeout')
        // DNS 阶段超时绝不拨号，且计时器已清理、没有残留。
        expect(result.request).not.toHaveBeenCalled()
        expect(jest.getTimerCount()).toBe(0)
      } finally {
        jest.useRealTimers()
      }
    })

    test('a late DNS success after the deadline never dials', async () => {
      jest.useFakeTimers()
      try {
        const lookup = createManualLookup()
        const result = setup({ lookup, timeoutMs: 20 })
        const pending = settle(result.transport(PUBLIC_URL, { method: 'GET' }))
        await flush()
        jest.advanceTimersByTime(20)
        expectRedactedFailure(await pending, 'timeout')
        expect(jest.getTimerCount()).toBe(0)

        // 迟到回调：即便给出的是公网地址，也不得再发起连接。
        lookup.calls[0].callback(null, [{ address: PUBLIC_IP, family: 4 }])
        await flush()
        expect(result.request).not.toHaveBeenCalled()
        expect(jest.getTimerCount()).toBe(0)
      } finally {
        jest.useRealTimers()
      }
    })

    test('a late DNS failure after the deadline keeps the timeout result and never dials', async () => {
      jest.useFakeTimers()
      try {
        const lookup = createManualLookup()
        const result = setup({ lookup, timeoutMs: 20 })
        const pending = settle(result.transport(PUBLIC_URL, { method: 'GET' }))
        await flush()
        jest.advanceTimersByTime(20)
        expectRedactedFailure(await pending, 'timeout')

        lookup.calls[0].callback(new Error(`getaddrinfo ENOTFOUND ${SECRET}`))
        await flush()
        expect(result.request).not.toHaveBeenCalled()
        expect(jest.getTimerCount()).toBe(0)
      } finally {
        jest.useRealTimers()
      }
    })

    test('DNS time is deducted so the request only gets the remaining budget', async () => {
      jest.useFakeTimers()
      try {
        const request = createFakeHttp(() => 'hang')
        const lookup = createManualLookup()
        const result = setup({ request, lookup, timeoutMs: 100 })
        const pending = settle(result.transport(PUBLIC_URL, { method: 'GET' }))
        await flush()

        // DNS 耗掉 60ms 后才返回公网地址。
        jest.advanceTimersByTime(60)
        lookup.calls[0].callback(null, [{ address: PUBLIC_IP, family: 4 }])
        await flush()

        expect(request).toHaveBeenCalledTimes(1)
        const { req } = request.calls[0]
        expect(req.ended).toBe(true)
        // 连接 / 读取只剩 100 - 60 = 40ms，不会被重置成完整预算。
        expect(req.setTimeout).toHaveBeenCalledWith(40, expect.any(Function))

        jest.advanceTimersByTime(40)
        const outcome = await pending
        expectRedactedFailure(outcome, 'timeout')
        expect(req.destroyed).toBe(true)
        expect(jest.getTimerCount()).toBe(0)
      } finally {
        jest.useRealTimers()
      }
    })
  })

  describe('environment isolation', () => {
    test('never reads process.env and never writes files', async () => {
      const originalEnv = process.env
      const reads = []
      process.env = new Proxy(originalEnv, {
        get(target, key) {
          if (typeof key === 'string') reads.push(key)
          return target[key]
        },
        has(target, key) {
          if (typeof key === 'string') reads.push(key)
          return key in target
        }
      })
      const fs = require('fs')
      const fsWrite = jest.spyOn(fs, 'writeFileSync')
      const fsWriteAsync = jest.spyOn(fs, 'writeFile')
      try {
        const result = setup()
        const { pending } = await start(PUBLIC_URL, result)
        expect(result.request).toHaveBeenCalledTimes(1)
        expect(reads).toEqual([])
        expect(fsWrite).not.toHaveBeenCalled()
        expect(fsWriteAsync).not.toHaveBeenCalled()
        expect(typeof pending.then).toBe('function')
      } finally {
        process.env = originalEnv
        fsWrite.mockRestore()
        fsWriteAsync.mockRestore()
      }
    })
  })

  describe('end-to-end through the verifier parser (fake transport only)', () => {
    test('reaches verified with matching content and the contract response shape', async () => {
      const result = await verifyThrough(() => ({
        response: createFakeResponse(htmlResponse())
      }))
      expect(result.status).toBe('verified')
      expect(result.ok).toBe(true)
      expect(result.checks).toEqual(['title', 'summary', 'marker'])
      expect(result.readiness).toEqual({
        verificationStatus: 'verified',
        notionReady: false,
        publishReady: false
      })
    })

    test('non-200 and non-HTML responses fail through the verifier', async () => {
      const notFound = await verifyThrough(() => ({
        response: createFakeResponse({
          status: 404,
          headers: { 'content-type': 'text/html' },
          chunks: [Buffer.from('<html>missing</html>')]
        })
      }))
      expect(notFound.status).toBe('unexpected_status')
      expect(notFound.verified).toBe(false)

      const json = await verifyThrough(() => ({
        response: createFakeResponse({
          status: 200,
          headers: { 'content-type': 'application/json' },
          chunks: [Buffer.from('{}')]
        })
      }))
      expect(json.status).toBe('wrong_content_type')
      expect(json.verified).toBe(false)
    })

    test('invalid UTF-8 body fails at the verifier decode layer', async () => {
      const invalid = Buffer.concat([
        Buffer.from('<html><body>', 'utf8'),
        Buffer.from([0xff, 0xfe, 0xc3, 0x28]),
        Buffer.from('</body></html>', 'utf8')
      ])
      const result = await verifyThrough(() => ({
        response: createFakeResponse({
          status: 200,
          headers: { 'content-type': 'text/html' },
          chunks: [invalid]
        })
      }))
      expect(result.status).toBe('invalid_utf8')
      expect(result.verified).toBe(false)
    })

    test('redirect and oversized bodies fail through the verifier', async () => {
      const redirect = await verifyThrough(() => ({
        response: createFakeResponse({ status: 302, headers: {}, chunks: [] })
      }))
      expect(redirect.status).not.toBe('verified')
      expect(redirect.ok).toBe(false)

      const oversized = await verifyThrough(() => ({
        response: createFakeResponse({
          status: 200,
          headers: { 'content-type': 'text/html' },
          chunks: [Buffer.alloc(MAX_BODY_BYTES + 1, 0x61)]
        })
      }))
      expect(oversized.status).not.toBe('verified')
      expect(oversized.ok).toBe(false)
    })

    test('content mismatch on a fetched page is pending_confirmation, never verified', async () => {
      const result = await verifyThrough(() => ({
        response: createFakeResponse({
          status: 200,
          headers: { 'content-type': 'text/html' },
          chunks: [Buffer.from('<html><body><h1>别的标题</h1></body></html>')]
        })
      }))
      expect(result.status).toBe('title_mismatch')
      expect(result.verified).toBe(false)
      expect(result.readiness.verificationStatus).toBe('pending_confirmation')
    })

    test('a private DNS answer surfaces as a redacted verifier failure', async () => {
      const lookup = createFakeLookup([{ address: '10.0.0.5', family: 4 }])
      const { transport, request } = setup({ lookup })
      const verifier = createPublicPageVerifier({ transport })
      const result = await verifier.verify({
        url: PUBLIC_URL,
        expected: EXPECTED
      })
      expect(result.status).not.toBe('verified')
      expect(result.code).toBe('transport_threw')
      expect(result.message).toBe(FAILURE_TEXT.transport_error)
      expect(result.verified).toBe(false)
      expect(result.readiness.publishReady).toBe(false)
      expect(request).not.toHaveBeenCalled()
      const serialized = JSON.stringify(result)
      expect(serialized).not.toContain('10.0.0.5')
      expect(serialized).not.toContain(SECRET)
    })

    test('any transport failure is reported as redacted transport_error, never verified', async () => {
      // 超时：verifier 看不到任何地址或原始错误，只报固定 transport 失败。
      jest.useFakeTimers()
      try {
        const request = createFakeHttp(() => 'hang')
        const { transport } = setup({ request, timeoutMs: 15 })
        const verifier = createPublicPageVerifier({ transport })
        const pending = verifier.verify({ url: PUBLIC_URL, expected: EXPECTED })
        await flush()
        jest.advanceTimersByTime(15)
        const result = await pending
        expect(result.status).toBe('transport_error')
        expect(result.code).toBe('transport_threw')
        expect(result.message).toBe(FAILURE_TEXT.transport_error)
        expect(result.verified).toBe(false)
        const serialized = JSON.stringify(result)
        expect(serialized).not.toContain('example.com')
        expect(serialized).not.toContain(PUBLIC_IP)
        expect(serialized).not.toContain(SECRET)
      } finally {
        jest.useRealTimers()
      }
    })
  })
})
