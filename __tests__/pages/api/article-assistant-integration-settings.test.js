const { Readable } = require('stream')
const {
  RATE_LIMITS,
  resetRateLimitsForTests
} = require('@/lib/article-assistant/http')
const {
  MAX_MODEL_BYTES,
  MAX_SECRET_BYTES,
  resetIntegrationSettingsForTests
} = require('@/lib/article-assistant/integration-settings')

const settingsModule = require('@/pages/api/article-assistant/integration-settings')
const settingsHandler = settingsModule.default

const ORIGIN = 'http://localhost:3000'
const MAX_RAW_BODY_BYTES = 16 * 1024

const AI_SECRET = 'sk-test-ai-secret-marker-1234567890'
const NOTION_SECRET = 'secret_notion-token-marker-abcdefghij'

const AI_SETTINGS = {
  endpoint: 'https://ai.example.com/v1/chat/completions',
  model: 'example-model',
  protocol: 'openai-chat',
  key: AI_SECRET
}

const NOTION_SETTINGS = {
  token: NOTION_SECRET,
  dataSourceId: 'abcd-1234_efgh',
  publicSiteUrl: 'https://blog.example.com'
}

function makeReq({
  method = 'GET',
  headers = {},
  chunks,
  remoteAddress = '127.0.0.1',
  encrypted = false
} = {}) {
  const allHeaders = {
    host: 'localhost:3000',
    ...headers
  }
  const normalized = {}
  for (const [key, value] of Object.entries(allHeaders)) {
    normalized[key.toLowerCase()] = value
  }
  // bodyParser is off, so POST consumes a real Readable stream.
  const req = chunks === undefined ? {} : Readable.from(chunks)
  req.method = method
  req.headers = normalized
  req.query = {}
  req.socket = { remoteAddress, encrypted }
  req.connection = { remoteAddress }
  return req
}

function makeRes() {
  return {
    statusCode: null,
    headers: {},
    body: '',
    status(code) {
      this.statusCode = code
      return this
    },
    setHeader(name, value) {
      this.headers[name.toLowerCase()] = value
      return this
    },
    end(payload) {
      this.body = payload
      return this
    }
  }
}

async function call(req) {
  const res = makeRes()
  await settingsHandler(req, res)
  return {
    res,
    data: res.body ? JSON.parse(res.body) : null
  }
}

function get() {
  return call(makeReq({ method: 'GET' }))
}

async function postSettings(
  value,
  { raw, headers = {}, remoteAddress = '127.0.0.1', encrypted = false } = {}
) {
  const payload =
    raw !== undefined
      ? Buffer.from(raw)
      : Buffer.from(JSON.stringify(value), 'utf8')
  const merged = {
    origin: ORIGIN,
    'content-type': 'application/json',
    'content-length': String(payload.length)
  }
  for (const [key, headerValue] of Object.entries(headers)) {
    if (headerValue === undefined) delete merged[key]
    else merged[key] = headerValue
  }
  return call(
    makeReq({
      method: 'POST',
      headers: merged,
      chunks: [payload],
      remoteAddress,
      encrypted
    })
  )
}

function saveAi(settings = AI_SETTINGS, options) {
  return postSettings({ section: 'ai', action: 'save', settings }, options)
}

function saveNotion(settings = NOTION_SETTINGS, options) {
  return postSettings({ section: 'notion', action: 'save', settings }, options)
}

function clearSection(section, options) {
  return postSettings({ section, action: 'clear' }, options)
}

describe('/api/article-assistant/integration-settings local-only contract', () => {
  beforeEach(() => {
    resetIntegrationSettingsForTests()
    resetRateLimitsForTests()
  })

  afterEach(() => {
    resetIntegrationSettingsForTests()
    resetRateLimitsForTests()
  })

  test('disables the framework body parser and starts unconfigured', async () => {
    expect(settingsModule.config).toEqual({ api: { bodyParser: false } })

    const result = await get()
    expect(result.res.statusCode).toBe(200)
    expect(result.data).toMatchObject({
      ok: true,
      configured: { ai: false, notion: false },
      storage: 'process-memory',
      restartClearsSettings: true,
      connectionTested: false,
      publishReady: false
    })
    expect(result.data.ai).toEqual({
      configured: false,
      endpoint: null,
      model: null,
      protocol: null,
      keyConfigured: false,
      connectionTested: false
    })
    expect(result.data.notion).toEqual({
      configured: false,
      dataSourceId: null,
      publicSiteUrl: null,
      tokenConfigured: false,
      connectionTested: false
    })
    expect(result.data.note).toContain('重启即清除')
    expect(result.res.headers['cache-control']).toContain('no-store')
    expect(result.res.headers['x-content-type-options']).toBe('nosniff')
  })

  test('saves AI settings to memory without returning or logging the key', async () => {
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {})
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {})

    const saved = await saveAi()
    expect(saved.res.statusCode).toBe(200)
    expect(saved.data.configured.ai).toBe(true)
    expect(saved.data.ai).toMatchObject({
      configured: true,
      endpoint: AI_SETTINGS.endpoint,
      model: AI_SETTINGS.model,
      protocol: AI_SETTINGS.protocol,
      keyConfigured: true,
      connectionTested: false
    })
    expect(saved.data.ai.key).toBeUndefined()
    expect(saved.res.body).not.toContain(AI_SECRET)
    expect(saved.data.publishReady).toBe(false)
    expect(saved.data.note).toContain('未做连接测试')

    const status = await get()
    expect(status.data.configured.ai).toBe(true)
    expect(status.data.ai.keyConfigured).toBe(true)
    expect(status.res.body).not.toContain(AI_SECRET)

    expect(logSpy).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
    expect(warnSpy).not.toHaveBeenCalled()
    logSpy.mockRestore()
    errorSpy.mockRestore()
    warnSpy.mockRestore()
  })

  test('saves Notion settings to memory without returning the token', async () => {
    const saved = await saveNotion()
    expect(saved.res.statusCode).toBe(200)
    expect(saved.data.configured.notion).toBe(true)
    expect(saved.data.notion).toMatchObject({
      configured: true,
      dataSourceId: NOTION_SETTINGS.dataSourceId,
      publicSiteUrl: NOTION_SETTINGS.publicSiteUrl,
      tokenConfigured: true,
      connectionTested: false
    })
    expect(saved.data.notion.token).toBeUndefined()
    expect(saved.res.body).not.toContain(NOTION_SECRET)
    expect(saved.res.body).not.toMatch(/token":/)

    const status = await get()
    expect(status.data.configured.notion).toBe(true)
    expect(status.data.notion.tokenConfigured).toBe(true)
    expect(status.res.body).not.toContain(NOTION_SECRET)
  })

  test('keeps both sections configured but never reports connection or publish readiness', async () => {
    await saveAi()
    await saveNotion()

    const status = await get()
    expect(status.data.configured).toEqual({ ai: true, notion: true })
    expect(status.data.connectionTested).toBe(false)
    expect(status.data.publishReady).toBe(false)
    expect(status.data.ai.connectionTested).toBe(false)
    expect(status.data.notion.connectionTested).toBe(false)
    expect(status.data.note).toContain('不代表可发布')
  })

  test('clears each section explicitly and independently', async () => {
    await saveAi()
    await saveNotion()

    const clearedAi = await clearSection('ai')
    expect(clearedAi.res.statusCode).toBe(200)
    expect(clearedAi.data.configured).toEqual({ ai: false, notion: true })
    expect(clearedAi.data.ai.keyConfigured).toBe(false)
    expect(clearedAi.data.note).toContain('已清除 AI')

    const clearedNotion = await clearSection('notion')
    expect(clearedNotion.data.configured).toEqual({ ai: false, notion: false })
    expect(clearedNotion.data.notion.tokenConfigured).toBe(false)

    const status = await get()
    expect(status.data.configured).toEqual({ ai: false, notion: false })
    expect(status.res.body).not.toContain(AI_SECRET)
    expect(status.res.body).not.toContain(NOTION_SECRET)
  })

  test('a save replaces the whole section instead of merging fields', async () => {
    await saveAi()
    const replaced = await saveAi({
      endpoint: 'https://other.example.com/v2',
      model: 'second-model',
      protocol: 'anthropic-messages',
      key: 'second-key-marker'
    })
    expect(replaced.data.ai.endpoint).toBe('https://other.example.com/v2')
    expect(replaced.data.ai.model).toBe('second-model')
    expect(replaced.data.ai.protocol).toBe('anthropic-messages')

    await saveNotion({
      token: 'replacement-token',
      dataSourceId: 'second-data-source',
      publicSiteUrl: 'https://second.example.com'
    })
    const status = await get()
    expect(status.data.notion.dataSourceId).toBe('second-data-source')
    expect(status.data.notion.publicSiteUrl).toBe('https://second.example.com')
    expect(status.res.body).not.toContain('replacement-token')
  })

  test('settings live only in process memory and disappear on restart', async () => {
    await saveAi()
    await saveNotion()
    expect((await get()).data.configured).toEqual({ ai: true, notion: true })

    // Simulated process restart: the in-memory state is dropped.
    resetIntegrationSettingsForTests()

    const status = await get()
    expect(status.data.configured).toEqual({ ai: false, notion: false })
    expect(status.res.body).not.toContain(AI_SECRET)
    expect(status.res.body).not.toContain(NOTION_SECRET)
  })

  test('rejects malformed request schemas without echoing submitted secrets', async () => {
    const echoMarker = 'echoed-secret-marker-should-not-appear'
    const cases = [
      {
        name: 'empty object',
        body: {},
        error: 'invalid_schema'
      },
      {
        name: 'unknown top-level key',
        body: {
          section: 'ai',
          action: 'save',
          settings: AI_SETTINGS,
          extra: 1
        },
        error: 'invalid_schema'
      },
      {
        name: 'unknown top-level key carrying secret',
        body: {
          section: 'ai',
          action: 'save',
          settings: AI_SETTINGS,
          [echoMarker]: echoMarker
        },
        error: 'invalid_schema'
      },
      {
        name: 'missing section',
        body: { action: 'save', settings: AI_SETTINGS },
        error: 'invalid_schema'
      },
      {
        name: 'invalid section',
        body: { section: 'other', action: 'save', settings: AI_SETTINGS },
        error: 'invalid_schema'
      },
      {
        name: 'invalid action',
        body: { section: 'ai', action: 'test', settings: AI_SETTINGS },
        error: 'invalid_schema'
      },
      {
        name: 'clear with settings',
        body: { section: 'ai', action: 'clear', settings: AI_SETTINGS },
        error: 'invalid_schema'
      },
      {
        name: 'save without settings',
        body: { section: 'ai', action: 'save' },
        error: 'invalid_schema'
      },
      {
        name: 'non-object settings',
        body: { section: 'ai', action: 'save', settings: [] },
        error: 'invalid_schema'
      },
      {
        name: 'unknown ai key',
        body: {
          section: 'ai',
          action: 'save',
          settings: { ...AI_SETTINGS, extra: echoMarker }
        },
        error: 'invalid_schema'
      },
      {
        name: 'missing ai key',
        body: {
          section: 'ai',
          action: 'save',
          settings: {
            endpoint: AI_SETTINGS.endpoint,
            model: AI_SETTINGS.model,
            protocol: AI_SETTINGS.protocol
          }
        },
        error: 'invalid_schema'
      },
      {
        name: 'non-string ai endpoint',
        body: {
          section: 'ai',
          action: 'save',
          settings: { ...AI_SETTINGS, endpoint: 42 }
        },
        error: 'invalid_type'
      },
      {
        name: 'relative ai endpoint',
        body: {
          section: 'ai',
          action: 'save',
          settings: { ...AI_SETTINGS, endpoint: 'ai.example.com/v1' }
        },
        error: 'invalid_type'
      },
      {
        name: 'non-http ai endpoint',
        body: {
          section: 'ai',
          action: 'save',
          settings: { ...AI_SETTINGS, endpoint: 'ftp://ai.example.com' }
        },
        error: 'invalid_type'
      },
      {
        name: 'ai endpoint with credentials',
        body: {
          section: 'ai',
          action: 'save',
          settings: { ...AI_SETTINGS, endpoint: 'https://u:p@ai.example.com' }
        },
        error: 'invalid_type'
      },
      {
        name: 'ai protocol with spaces',
        body: {
          section: 'ai',
          action: 'save',
          settings: { ...AI_SETTINGS, protocol: 'openai chat' }
        },
        error: 'invalid_type'
      },
      {
        name: 'ai model with control characters',
        body: {
          section: 'ai',
          action: 'save',
          settings: { ...AI_SETTINGS, model: 'model\u0000name' }
        },
        error: 'invalid_type'
      },
      {
        name: 'ai key with newline',
        body: {
          section: 'ai',
          action: 'save',
          settings: { ...AI_SETTINGS, key: 'sk\nline' }
        },
        error: 'invalid_type'
      },
      {
        name: 'unknown notion key',
        body: {
          section: 'notion',
          action: 'save',
          settings: { ...NOTION_SETTINGS, extra: echoMarker }
        },
        error: 'invalid_schema'
      },
      {
        name: 'missing notion token',
        body: {
          section: 'notion',
          action: 'save',
          settings: {
            dataSourceId: NOTION_SETTINGS.dataSourceId,
            publicSiteUrl: NOTION_SETTINGS.publicSiteUrl
          }
        },
        error: 'invalid_schema'
      },
      {
        name: 'notion dataSourceId with spaces',
        body: {
          section: 'notion',
          action: 'save',
          settings: { ...NOTION_SETTINGS, dataSourceId: 'has space' }
        },
        error: 'invalid_type'
      },
      {
        name: 'notion publicSiteUrl is relative',
        body: {
          section: 'notion',
          action: 'save',
          settings: { ...NOTION_SETTINGS, publicSiteUrl: '/relative' }
        },
        error: 'invalid_type'
      },
      {
        name: 'notion token with newline',
        body: {
          section: 'notion',
          action: 'save',
          settings: { ...NOTION_SETTINGS, token: 'token\nline' }
        },
        error: 'invalid_type'
      }
    ]

    for (const item of cases) {
      resetRateLimitsForTests()
      const result = await postSettings(item.body)
      expect({ name: item.name, status: result.res.statusCode }).toEqual({
        name: item.name,
        status: 400
      })
      expect({ name: item.name, error: result.data.error }).toEqual({
        name: item.name,
        error: item.error
      })
      expect({
        name: item.name,
        leak: result.res.body.includes(echoMarker)
      }).toEqual({ name: item.name, leak: false })
      expect({
        name: item.name,
        leak: result.res.body.includes(AI_SECRET)
      }).toEqual({ name: item.name, leak: false })
    }

    const status = await get()
    expect(status.data.configured).toEqual({ ai: false, notion: false })
  })

  test('enforces type and byte limits with explicit errors', async () => {
    const longModel = 'a'.repeat(MAX_MODEL_BYTES + 1)
    const longSecret = 'k'.repeat(MAX_SECRET_BYTES + 1)

    const largeModel = await saveAi({ ...AI_SETTINGS, model: longModel })
    expect(largeModel.res.statusCode).toBe(413)
    expect(largeModel.data.error).toBe('too_large')

    const largeSecret = await saveAi({ ...AI_SETTINGS, key: longSecret })
    expect(largeSecret.res.statusCode).toBe(413)
    expect(largeSecret.data.error).toBe('too_large')
    expect(largeSecret.res.body).not.toContain(longSecret)

    const largeEndpoint = await saveAi({
      ...AI_SETTINGS,
      endpoint: `https://ai.example.com/${'a'.repeat(4096)}`
    })
    expect(largeEndpoint.res.statusCode).toBe(413)
    expect(largeEndpoint.data.error).toBe('too_large')

    resetRateLimitsForTests()
    const declaredTooLarge = await saveAi(AI_SETTINGS, {
      headers: { 'content-length': String(MAX_RAW_BODY_BYTES + 1) }
    })
    expect(declaredTooLarge.res.statusCode).toBe(413)
    expect(declaredTooLarge.data.error).toBe('body_too_large')

    resetRateLimitsForTests()
    const streamedTooLarge = await call(
      makeReq({
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'content-type': 'application/json',
          'content-length': '10'
        },
        chunks: [Buffer.alloc(MAX_RAW_BODY_BYTES + 1, 'a')]
      })
    )
    expect(streamedTooLarge.res.statusCode).toBe(413)
    expect(streamedTooLarge.data.error).toBe('body_too_large')

    const status = await get()
    expect(status.data.configured).toEqual({ ai: false, notion: false })
  })

  test('requires JSON bodies and rejects malformed or non-object payloads', async () => {
    const wrongType = await postSettings(null, {
      raw: JSON.stringify({ section: 'ai', action: 'clear' }),
      headers: { 'content-type': 'text/plain' }
    })
    expect(wrongType.res.statusCode).toBe(415)

    const invalidJson = await postSettings(null, {
      raw: 'not json',
      headers: { 'content-type': 'application/json' }
    })
    expect(invalidJson.res.statusCode).toBe(400)
    expect(invalidJson.data.error).toBe('invalid_body')

    const emptyBody = await postSettings(null, {
      raw: '',
      headers: { 'content-type': 'application/json' }
    })
    expect(emptyBody.res.statusCode).toBe(400)
    expect(emptyBody.data.error).toBe('invalid_body')

    const arrayBody = await postSettings([])
    expect(arrayBody.res.statusCode).toBe(400)
    expect(arrayBody.data.error).toBe('invalid_body')

    const nullBody = await postSettings(null)
    expect(nullBody.res.statusCode).toBe(400)
    expect(nullBody.data.error).toBe('invalid_body')
  })

  test('rejects non-loopback peers, non-loopback hosts, and proxy headers', async () => {
    const peer = await call(makeReq({ remoteAddress: '10.0.0.8' }))
    expect(peer.res.statusCode).toBe(403)
    expect(peer.data.error).toBe('forbidden_peer')

    const badHost = await call(
      makeReq({ headers: { host: 'evil.example:3000' } })
    )
    expect(badHost.res.statusCode).toBe(403)
    expect(badHost.data.error).toBe('invalid_host')

    for (const header of ['forwarded', 'x-real-ip']) {
      const rejected = await call(
        makeReq({ headers: { [header]: '127.0.0.1' } })
      )
      expect(rejected.res.statusCode).toBe(403)
      expect(rejected.data.error).toBe('proxy_headers_rejected')
    }

    const postPeer = await saveAi(AI_SETTINGS, {
      remoteAddress: '192.168.1.20'
    })
    expect(postPeer.res.statusCode).toBe(403)
    expect(postPeer.data.error).toBe('forbidden_peer')

    const status = await get()
    expect(status.data.configured).toEqual({ ai: false, notion: false })
  })

  test('POST fails closed without an exact same-origin request', async () => {
    const cases = [
      { name: 'missing origin', headers: { origin: undefined } },
      { name: 'cross host', headers: { origin: 'http://evil.example' } },
      { name: 'cross port', headers: { origin: 'http://localhost:4000' } },
      { name: 'cross scheme', headers: { origin: 'https://localhost:3000' } },
      { name: 'opaque origin', headers: { origin: 'null' } },
      { name: 'origin with path', headers: { origin: `${ORIGIN}/x` } }
    ]

    for (const item of cases) {
      resetRateLimitsForTests()
      const result = await saveAi(AI_SETTINGS, { headers: item.headers })
      expect({ name: item.name, status: result.res.statusCode }).toEqual({
        name: item.name,
        status: 403
      })
    }

    const forwardedMismatch = await saveAi(AI_SETTINGS, {
      headers: {
        'x-forwarded-for': '10.0.0.1',
        'x-forwarded-host': 'localhost:3000',
        'x-forwarded-proto': 'http'
      }
    })
    expect(forwardedMismatch.res.statusCode).toBe(403)

    const status = await get()
    expect(status.data.configured.ai).toBe(false)
    expect(status.res.body).not.toContain(AI_SECRET)
  })

  test('accepts only GET and POST with an explicit Allow header', async () => {
    const rejected = await call(
      makeReq({ method: 'PUT', headers: { origin: ORIGIN } })
    )
    expect(rejected.res.statusCode).toBe(405)
    expect(rejected.res.headers.allow).toBe('GET, POST')

    const deleteRejected = await call(makeReq({ method: 'DELETE' }))
    expect(deleteRejected.res.statusCode).toBe(405)
  })

  test('rate limits repeated GET and POST requests', async () => {
    const getLimit = RATE_LIMITS.configGet.limit
    for (let index = 0; index < getLimit; index += 1) {
      const result = await get()
      expect(result.res.statusCode).toBe(200)
    }
    const limitedGet = await get()
    expect(limitedGet.res.statusCode).toBe(429)
    expect(limitedGet.data.error).toBe('rate_limited')
    expect(Number(limitedGet.res.headers['retry-after'])).toBeGreaterThan(0)

    resetRateLimitsForTests()

    const postLimit = RATE_LIMITS.configPost.limit
    for (let index = 0; index < postLimit; index += 1) {
      const result = await clearSection('ai')
      expect(result.res.statusCode).toBe(200)
    }
    const limitedPost = await clearSection('ai')
    expect(limitedPost.res.statusCode).toBe(429)
    expect(limitedPost.data.error).toBe('rate_limited')
  })

  test('does not read credentials from the environment or echo them', async () => {
    const previousAi = process.env.ARTICLE_ASSISTANT_AI_KEY
    const previousNotion = process.env.NOTION_TOKEN
    process.env.ARTICLE_ASSISTANT_AI_KEY = 'env-ai-secret-123'
    process.env.NOTION_TOKEN = 'env-notion-secret-456'
    try {
      const saved = await saveAi(AI_SETTINGS)
      const status = await get()
      for (const response of [saved, status]) {
        expect(response.res.body).not.toContain('env-ai-secret-123')
        expect(response.res.body).not.toContain('env-notion-secret-456')
        expect(response.res.body).not.toContain(AI_SECRET)
        expect(response.res.body).not.toContain(NOTION_SECRET)
      }
      expect(status.data.ai.endpoint).toBe(AI_SETTINGS.endpoint)
    } finally {
      if (previousAi === undefined) delete process.env.ARTICLE_ASSISTANT_AI_KEY
      else process.env.ARTICLE_ASSISTANT_AI_KEY = previousAi
      if (previousNotion === undefined) delete process.env.NOTION_TOKEN
      else process.env.NOTION_TOKEN = previousNotion
    }
  })
})
