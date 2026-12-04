const {
  FAILURE_TEXT,
  MAX_BODY_BYTES,
  TRANSPORT_CONTRACT_VERSION,
  VERIFICATION_STATUS,
  buildTransportContract,
  buildTransportRequest,
  checkTransportContract,
  createPublicPageVerifier,
  isBlockedHostname,
  parsePageResponse,
  validateCriteria,
  validatePublicUrl,
  verifyPublicPage
} = require('@/lib/article-assistant/public-page-verifier')

const TITLE = '公开页核验标题'
const SUMMARY = '这是摘要中的唯一句子。'
const MARKER = 'marker-7f3c9a1b-verify-only'

const EXPECTED = { title: TITLE, summary: SUMMARY, marker: MARKER }

function htmlPage(bodyHtml) {
  return [
    '<!doctype html><html lang="zh-CN"><head>',
    `<title>${TITLE} | Demo Blog</title>`,
    '<meta charset="utf-8">',
    '</head><body><main>',
    '<h1>公开页核验标题</h1>',
    `<p>${SUMMARY}</p>`,
    `<span data-marker="${MARKER}"></span>`,
    bodyHtml || '',
    '</main></body></html>'
  ].join('\n')
}

function pageResponse(overrides = {}) {
  return Object.assign(
    {
      status: 200,
      redirected: false,
      headers: { 'content-type': 'text/html; charset=utf-8' },
      body: Buffer.from(htmlPage(), 'utf8')
    },
    overrides
  )
}

/**
 * Fake transport：遵守公开页 transport 契约（contract() 声明），
 * 记录调用参数，返回固定响应。绝不联网。
 */
function createFakeTransport(responder, contractOverrides) {
  const calls = []
  const transport = jest.fn((url, options) => {
    calls.push({ url, options })
    if (typeof responder === 'function') return responder(url, options)
    return Promise.resolve(responder)
  })
  transport.calls = calls
  transport.contract = () => ({
    ...buildTransportContract(),
    ...(contractOverrides || {})
  })
  return transport
}

function expectSafeFailure(result, status) {
  expect(result.ok).toBe(false)
  expect(result.status).not.toBe(VERIFICATION_STATUS.VERIFIED)
  expect(result.verified).toBe(false)
  expect(result.readiness).toEqual({
    verificationStatus: VERIFICATION_STATUS.PENDING_CONFIRMATION,
    notionReady: false,
    publishReady: false
  })
  if (status) {
    expect(result.status).toBe(status)
    expect(result.message).toBe(FAILURE_TEXT[status])
  }
}

describe('article assistant public page verifier (fixture transport)', () => {
  describe('URL safety', () => {
    test('accepts an https public URL and pins transport options to no redirects', async () => {
      const transport = createFakeTransport(pageResponse())
      const verifier = createPublicPageVerifier({ transport })

      const result = await verifier.verify({
        url: 'https://blog.example.com/posts/hello-world',
        expected: EXPECTED
      })

      expect(result.status).toBe(VERIFICATION_STATUS.VERIFIED)
      expect(transport).toHaveBeenCalledTimes(1)
      const { url, options } = transport.calls[0]
      expect(url).toBe('https://blog.example.com/posts/hello-world')
      expect(options).toEqual({
        method: 'GET',
        url: 'https://blog.example.com/posts/hello-world',
        redirect: 'manual',
        followRedirects: false,
        headers: { accept: 'text/html' }
      })
    })

    test('rejects HTTP unless the injected test flag allows it', async () => {
      const transport = createFakeTransport(pageResponse())

      const strict = createPublicPageVerifier({ transport })
      const rejected = await strict.verify({
        url: 'http://blog.example.com/posts/hello-world',
        expected: EXPECTED
      })
      expectSafeFailure(rejected, 'insecure_url')
      expect(transport).not.toHaveBeenCalled()

      const fixture = createPublicPageVerifier({
        transport,
        allowHttpForTests: true
      })
      const allowed = await fixture.verify({
        url: 'http://127.0.0.1:4321/fixture.html',
        expected: EXPECTED
      })
      // allowHttpForTests 只放开协议；回环 IP 字面量仍然阻断。
      expectSafeFailure(allowed, 'blocked_host')
      expect(transport).not.toHaveBeenCalled()

      const loopbackName = await fixture.verify({
        url: 'http://localhost:4321/fixture.html',
        expected: EXPECTED
      })
      expectSafeFailure(loopbackName, 'blocked_host')
      expect(transport).not.toHaveBeenCalled()
    })

    test('rejects credentials, fragments and non-http(s) schemes', async () => {
      const transport = createFakeTransport(pageResponse())
      const verifier = createPublicPageVerifier({ transport })

      const cases = [
        ['https://user:pass@blog.example.com/a', 'url_credentials'],
        ['https://user@blog.example.com/a', 'url_credentials'],
        ['https://blog.example.com/a#section', 'url_fragment'],
        ['file:///etc/passwd', 'non_http_scheme'],
        ['ftp://blog.example.com/a', 'non_http_scheme'],
        ['javascript:alert(1)', 'non_http_scheme'],
        ['data:text/html,<h1>x</h1>', 'non_http_scheme'],
        ['not a url', 'invalid_url'],
        ['', 'invalid_url'],
        ['//blog.example.com/a', 'invalid_url']
      ]

      for (const [url, status] of cases) {
        const result = await verifier.verify({ url, expected: EXPECTED })
        expectSafeFailure(result, status)
      }
      expect(transport).not.toHaveBeenCalled()
    })

    test('rejects loopback, private, link-local and unspecified hosts', async () => {
      const blocked = [
        'https://localhost/a',
        'https://api.localhost/a',
        'https://127.0.0.1/a',
        'https://127.9.9.9/a',
        'https://0.0.0.0/a',
        'https://10.1.2.3/a',
        'https://172.16.0.1/a',
        'https://172.31.255.254/a',
        'https://192.168.1.1/a',
        'https://169.254.169.254/a',
        'https://100.64.0.1/a',
        'https://[::1]/a',
        'https://[::]/a',
        'https://[::ffff:127.0.0.1]/a',
        'https://[fe80::1]/a',
        'https://[fc00::1]/a',
        'https://[fd12:3456::1]/a'
      ]

      const transport = createFakeTransport(pageResponse())
      const verifier = createPublicPageVerifier({ transport })

      for (const url of blocked) {
        const result = await verifier.verify({ url, expected: EXPECTED })
        expectSafeFailure(result, 'blocked_host')
      }
      expect(transport).not.toHaveBeenCalled()

      // 公网 IP 字面量与普通域名不被误伤。
      expect(validatePublicUrl('https://93.184.216.34/a').ok).toBe(true)
      expect(validatePublicUrl('https://172.32.0.1/a').ok).toBe(true)
      expect(
        validatePublicUrl('https://[2606:2800:220:1:248:1893:25c8:1946]/a').ok
      ).toBe(true)
      expect(isBlockedHostname('blog.example.com')).toBe(false)
    })

    test('rejects over-long URLs and whitespace/control payloads', async () => {
      const transport = createFakeTransport(pageResponse())
      const verifier = createPublicPageVerifier({ transport })

      const long = `https://blog.example.com/${'a'.repeat(2100)}`
      expectSafeFailure(
        await verifier.verify({ url: long, expected: EXPECTED }),
        'url_too_long'
      )

      const injected = 'https://blog.example.com/a\r\nHost: evil.example'
      const result = await verifier.verify({
        url: injected,
        expected: EXPECTED
      })
      expectSafeFailure(result, 'invalid_url')
      expect(transport).not.toHaveBeenCalled()
    })
  })

  describe('expected content criteria', () => {
    test('requires a title and rejects unknown or unsafe criteria', async () => {
      const transport = createFakeTransport(pageResponse())
      const verifier = createPublicPageVerifier({ transport })
      const url = 'https://blog.example.com/a'

      expectSafeFailure(
        await verifier.verify({ url, expected: {} }),
        'invalid_criteria'
      )
      expectSafeFailure(
        await verifier.verify({ url, expected: { title: 'x', extra: 'y' } }),
        'invalid_criteria'
      )
      expectSafeFailure(
        await verifier.verify({ url, expected: { title: '   ' } }),
        'invalid_criteria'
      )
      expect(transport).not.toHaveBeenCalled()

      expect(validateCriteria({ title: TITLE }).ok).toBe(true)
      expect(validateCriteria({ title: TITLE, marker: MARKER }).checks).toEqual(
        ['title', 'marker']
      )
    })
  })

  describe('response handling', () => {
    let transport
    let verifier
    const url = 'https://blog.example.com/a'

    beforeEach(() => {
      transport = createFakeTransport(pageResponse())
      verifier = createPublicPageVerifier({ transport })
    })

    test('marks verified/published only when content matches', async () => {
      const result = await verifier.verify({ url, expected: EXPECTED })

      expect(result).toEqual({
        ok: true,
        status: 'verified',
        code: 'verified',
        message: expect.any(String),
        url,
        checks: ['title', 'summary', 'marker'],
        verified: true,
        readiness: {
          verificationStatus: 'verified',
          notionReady: false,
          publishReady: false
        }
      })
      // 文案与字段里都不允许出现「Notion 就绪 / 可发布」的宣称。
      expect(JSON.stringify(result)).not.toMatch(/notionReady":true/)
      expect(JSON.stringify(result)).not.toMatch(/publishReady":true/)
    })

    test('optional summary/marker are only checked when provided', async () => {
      const result = await verifier.verify({
        url,
        expected: { title: TITLE }
      })
      expect(result.status).toBe('verified')
      expect(result.checks).toEqual(['title'])
    })

    test('tolerates HTML tags, entities and whitespace inside the matched text', async () => {
      const body = Buffer.from(
        '<html><body><h1>公开页<span>核验</span> 标题</h1>' +
          '<p>这是摘要中的&nbsp;唯一句子。</p>' +
          `<p>${MARKER}</p></body></html>`,
        'utf8'
      )
      transport.mockImplementationOnce(() =>
        Promise.resolve(pageResponse({ body }))
      )

      const result = await verifier.verify({ url, expected: EXPECTED })
      expect(result.status).toBe('verified')
    })

    test('rejects redirect responses even with status 200 look-alikes', async () => {
      transport.mockImplementationOnce(() =>
        Promise.resolve(
          pageResponse({
            status: 200,
            headers: { 'content-type': 'text/html', location: '/new-place' }
          })
        )
      )
      const location = await verifier.verify({ url, expected: EXPECTED })
      expectSafeFailure(location, 'redirect_not_allowed')

      transport.mockImplementationOnce(() =>
        Promise.resolve(
          pageResponse({
            status: 302,
            redirected: true,
            headers: { 'content-type': 'text/html' }
          })
        )
      )
      const redirected = await verifier.verify({ url, expected: EXPECTED })
      expectSafeFailure(redirected, 'redirect_not_allowed')
    })

    test('rejects non-200 statuses', async () => {
      for (const status of [201, 204, 301, 403, 404, 500]) {
        transport.mockImplementationOnce(() =>
          Promise.resolve(pageResponse({ status }))
        )
        const result = await verifier.verify({ url, expected: EXPECTED })
        expectSafeFailure(result, 'unexpected_status')
        expect(result.httpStatus).toBe(status)
      }
    })

    test('rejects non-HTML content types', async () => {
      for (const contentType of [
        'application/json',
        'text/plain',
        'application/xhtml+xml',
        undefined
      ]) {
        transport.mockImplementationOnce(() =>
          Promise.resolve(
            pageResponse({
              headers: contentType ? { 'content-type': contentType } : {}
            })
          )
        )
        const result = await verifier.verify({ url, expected: EXPECTED })
        expectSafeFailure(result, 'wrong_content_type')
      }
    })

    test('rejects bodies over 1MiB before decoding', async () => {
      const oversized = Buffer.alloc(MAX_BODY_BYTES + 1, 0x61)
      transport.mockImplementationOnce(() =>
        Promise.resolve(pageResponse({ body: oversized }))
      )
      const result = await verifier.verify({ url, expected: EXPECTED })
      expectSafeFailure(result, 'body_too_large')

      const atLimit = Buffer.alloc(MAX_BODY_BYTES, 0x61)
      expect(parsePageResponse(pageResponse({ body: atLimit })).ok).toBe(true)
    })

    test('rejects invalid UTF-8 bodies', async () => {
      const invalid = Buffer.concat([
        Buffer.from('<html><body>', 'utf8'),
        Buffer.from([0xff, 0xfe, 0xc3, 0x28]),
        Buffer.from('</body></html>', 'utf8')
      ])
      transport.mockImplementationOnce(() =>
        Promise.resolve(pageResponse({ body: invalid }))
      )
      const result = await verifier.verify({ url, expected: EXPECTED })
      expectSafeFailure(result, 'invalid_utf8')
    })

    test('rejects malformed responses and unknown bodies', async () => {
      for (const body of [null, undefined, 42, {}]) {
        transport.mockImplementationOnce(() =>
          Promise.resolve(pageResponse({ body }))
        )
        const result = await verifier.verify({ url, expected: EXPECTED })
        expectSafeFailure(result, 'invalid_response')
      }

      for (const response of [null, 'html', [], 42]) {
        transport.mockImplementationOnce(() => Promise.resolve(response))
        const result = await verifier.verify({ url, expected: EXPECTED })
        expectSafeFailure(result, 'invalid_response')
      }
    })

    test('reports content mismatch as pending_confirmation, never verified', async () => {
      const cases = [
        [{ title: '页面不存在的标题' }, 'title_mismatch', 'title'],
        [
          { title: TITLE, summary: '摘要不符的句子' },
          'summary_mismatch',
          'summary'
        ],
        [
          { title: TITLE, marker: 'missing-marker-deadbeef' },
          'marker_mismatch',
          'marker'
        ]
      ]

      for (const [expected, status, field] of cases) {
        const result = await verifier.verify({ url, expected })
        expectSafeFailure(result, status)
        expect(result.field).toBe(field)
        expect(result.ok).toBe(false)
      }
    })
  })

  describe('transport contract and failure redaction', () => {
    const url = 'https://blog.example.com/a'

    test('fails closed when no transport is injected', async () => {
      const transport = jest.fn()
      const verifier = createPublicPageVerifier()
      expect(verifier.hasTransport).toBe(false)

      const result = await verifier.verify({ url, expected: EXPECTED })
      expectSafeFailure(result, 'missing_transport')

      // 模块级入口同样不联网、不读全局 fetch。
      const globalFetch = global.fetch
      const spy = globalFetch ? jest.spyOn(global, 'fetch') : null
      const moduleLevel = await verifyPublicPage({ url, expected: EXPECTED })
      expectSafeFailure(moduleLevel, 'missing_transport')
      if (spy) expect(spy).not.toHaveBeenCalled()
      transport.mockClear()
      expect(transport).not.toHaveBeenCalled()
    })

    test('requires a declared transport contract and refuses unsafe declarations', async () => {
      const noContract = jest.fn(() => Promise.resolve(pageResponse()))
      const declaredChecks = [
        [
          () => ({ ...buildTransportContract(), followRedirects: true }),
          'redirect_not_disabled'
        ],
        [
          () => ({ ...buildTransportContract(), followRedirects: 'no' }),
          'redirect_not_disabled'
        ],
        [
          () => ({ ...buildTransportContract(), resolveToPublicIp: false }),
          'public_ip_resolve_not_declared'
        ],
        [
          () => ({ ...buildTransportContract(), method: 'POST' }),
          'method_mismatch'
        ],
        [
          () => ({ ...buildTransportContract(), version: 'v0' }),
          'version_mismatch'
        ],
        [() => null, 'not_object'],
        [
          () => {
            throw new Error('boom')
          },
          'contract_threw'
        ]
      ]

      const plain = createPublicPageVerifier({ transport: noContract })
      const missing = await plain.verify({ url, expected: EXPECTED })
      expectSafeFailure(missing, 'transport_contract_violation')
      expect(missing.reason).toBe('no_contract')
      expect(noContract).not.toHaveBeenCalled()

      for (const [contract, reason] of declaredChecks) {
        const fn = jest.fn(() => Promise.resolve(pageResponse()))
        fn.contract = contract
        const result = await createPublicPageVerifier({
          transport: fn
        }).verify({ url, expected: EXPECTED })
        expectSafeFailure(result, 'transport_contract_violation')
        expect(result.reason).toBe(reason)
        expect(fn).not.toHaveBeenCalled()
      }

      const good = buildTransportContract()
      expect(
        checkTransportContract(createFakeTransport(pageResponse())).ok
      ).toBe(true)
      expect(good.version).toBe(TRANSPORT_CONTRACT_VERSION)
      expect(good.followRedirects).toBe(false)
      expect(good.resolveToPublicIp).toBe(true)
      expect(buildTransportRequest('https://blog.example.com/a')).toMatchObject(
        {
          method: 'GET',
          redirect: 'manual',
          followRedirects: false
        }
      )
    })

    test('redacts transport errors: no exception text, request body, headers or secret', async () => {
      const SECRET = 'secret-token-SHOULD-NOT-LEAK-1a2b3c'
      const BODY = 'internal request body SHOULD-NOT-LEAK'
      const transport = createFakeTransport(() => {
        const error = new Error(
          `connect ECONNREFUSED 10.0.0.5 with authorization ${SECRET}`
        )
        error.code = 'ECONNREFUSED'
        error.requestBody = BODY
        error.headers = { authorization: SECRET }
        throw error
      })
      const verifier = createPublicPageVerifier({ transport })

      const result = await verifier.verify({ url, expected: EXPECTED })
      expectSafeFailure(result, 'transport_error')

      const serialized = JSON.stringify(result)
      expect(serialized).not.toContain(SECRET)
      expect(serialized).not.toContain(BODY)
      expect(serialized).not.toContain('ECONNREFUSED')
      expect(serialized).not.toContain('10.0.0.5')
      expect(result.message).toBe(FAILURE_TEXT.transport_error)
    })

    test('never returns publish-ready or notion-ready in any outcome', async () => {
      const transport = createFakeTransport(pageResponse())
      const verifier = createPublicPageVerifier({ transport })
      const outcomes = [
        await verifier.verify({ url, expected: EXPECTED }),
        await verifier.verify({
          url: 'https://127.0.0.1/a',
          expected: EXPECTED
        }),
        await verifier.verify({ url, expected: {} }),
        await createPublicPageVerifier().verify({ url, expected: EXPECTED }),
        await verifier.verify({
          url,
          expected: { title: 'not-on-page' }
        })
      ]

      for (const result of outcomes) {
        expect(result.readiness.notionReady).toBe(false)
        expect(result.readiness.publishReady).toBe(false)
        if (result.status === VERIFICATION_STATUS.VERIFIED) {
          // 只有真正完成 GET + 内容确认的结果才可能是 verified。
          expect(result.readiness.verificationStatus).toBe('verified')
        } else {
          expect(result.verified).toBe(false)
          expect(result.readiness.verificationStatus).toBe(
            'pending_confirmation'
          )
        }
      }

      // 未核验（无 transport）时绝不带 verified 状态。
      const withoutTransport = await createPublicPageVerifier().verify({
        url,
        expected: EXPECTED
      })
      expect(withoutTransport.status).not.toBe('verified')
    })

    test('does not call global fetch by default', () => {
      const spy = jest.spyOn(global, 'fetch').mockImplementation(() => {
        throw new Error('network access is forbidden in this fixture')
      })
      const verifier = createPublicPageVerifier()
      expect(verifier.hasTransport).toBe(false)
      expect(typeof verifier.verify).toBe('function')
      expect(spy).not.toHaveBeenCalled()
    })
  })
})
