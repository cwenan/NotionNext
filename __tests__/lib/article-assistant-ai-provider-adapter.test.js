const {
  CONNECTION_KIND,
  PROTOCOL_CONTRACT,
  PROVIDER_SOURCE,
  RESPONSE_KEYS,
  buildReadiness,
  createAiProviderAdapter,
  evaluateConfig,
  getLastOutcome,
  parseAiResponse,
  reset,
  toDraftFields
} = require('@/lib/article-assistant/ai-provider-adapter')

const SECRET = 'sk-live-SECRET-DO-NOT-LEAK-9f8e7d'
const BODY = '# 正文标题\n\n这是一段正文，用来测试 AI 草稿适配器。'

const VALID_SETTINGS = {
  endpoint: 'https://ai.example.com/v1/chat',
  protocol: 'openai-chat',
  model: 'demo-model',
  key: SECRET
}

const VALID_RESPONSE = {
  title: 'AI 建议标题',
  summary: 'AI 建议摘要。',
  tags: ['技术', '测试'],
  category: 'tech'
}

function fakeTransport(response, capture) {
  return jest.fn(request => {
    if (capture) capture.push(request)
    // 异步 transport 语义保留：调用方 await，返回 thenable。
    return Promise.resolve(response)
  })
}

beforeEach(() => {
  reset()
})

describe('article assistant AI provider adapter (fixture)', () => {
  test('reports missing config as an explicit safe state without calling transport', async () => {
    const transport = fakeTransport(JSON.stringify(VALID_RESPONSE))
    const adapter = createAiProviderAdapter({ transport })

    const none = await adapter.generateDraft({ body: BODY })
    expect(none.ok).toBe(false)
    expect(none.status).toBe('missing_config')
    expect(none.missing).toEqual(
      expect.arrayContaining(['endpoint', 'protocol', 'model', 'key'])
    )

    const partial = await adapter.generateDraft({
      body: BODY,
      settings: { endpoint: VALID_SETTINGS.endpoint, model: 'demo-model' }
    })
    expect(partial.ok).toBe(false)
    expect(partial.status).toBe('missing_config')
    expect(transport).not.toHaveBeenCalled()

    // 纯函数判定与 adapter 内判定一致。
    expect(evaluateConfig(undefined)).toMatchObject({ ok: false })
    expect(evaluateConfig({})).toMatchObject({
      status: 'missing_config',
      ok: false
    })
  })

  test('classifies invalid config values purely without contacting transport', () => {
    const cases = {
      endpoint: { ...VALID_SETTINGS, endpoint: 'ftp://ai.example.com' },
      protocol: { ...VALID_SETTINGS, protocol: 'bad protocol!' },
      model: { ...VALID_SETTINGS, model: '   ' },
      key: { ...VALID_SETTINGS, key: 'line\nbreak' },
      unknown: { ...VALID_SETTINGS, extra: 'x' },
      notObject: 'nope'
    }

    for (const [name, settings] of Object.entries(cases)) {
      const result = evaluateConfig(settings)
      expect(result.ok).toBe(false)
      // 非法配置的返回里不带任何密钥值。
      expect(JSON.stringify(result)).not.toContain(SECRET)
      if (name === 'notObject') {
        expect(result.status).toBe('missing_config')
      } else {
        expect(result.status).toBe('invalid_config')
      }
    }
  })

  test('builds a generic request and parses a valid JSON response', async () => {
    const capture = []
    const transport = fakeTransport(JSON.stringify(VALID_RESPONSE), capture)
    const adapter = createAiProviderAdapter({ transport })

    const result = await adapter.generateDraft({
      body: BODY,
      settings: VALID_SETTINGS
    })

    expect(transport).toHaveBeenCalledTimes(1)
    const request = capture[0]
    expect(request.protocol).toBe(PROTOCOL_CONTRACT)
    expect(request.model).toBe(VALID_SETTINGS.model)
    expect(request.body).toBe(BODY)
    // 请求体不携带 endpoint/密钥字段；密钥只作为 transport 的鉴权 header。
    expect(request).not.toHaveProperty('key')
    expect(request).not.toHaveProperty('secret')
    expect(request).not.toHaveProperty('endpoint')

    expect(result.ok).toBe(true)
    expect(result.status).toBe('ai_generated')
    expect(result.source).toBe(PROVIDER_SOURCE)
    expect(result.connection).toBe(CONNECTION_KIND)
    expect(result.fields.title).toEqual({
      value: 'AI 建议标题',
      source: PROVIDER_SOURCE
    })
    expect(result.fields.tags).toEqual({
      value: ['技术', '测试'],
      source: PROVIDER_SOURCE
    })
    expect(result.fields.category.value).toBe('tech')

    // 成功结果不得冒充真实供应商 / Notion 就绪 / 可发布。
    expect(result.readiness).toMatchObject({
      connectionKind: 'injected_fixture',
      realProvider: false,
      notionWritten: false,
      notionReady: false,
      publishReady: false,
      verified: false
    })
  })

  test('accepts a parsed object response as well as a JSON string', async () => {
    const adapter = createAiProviderAdapter({
      transport: fakeTransport(VALID_RESPONSE)
    })
    const result = await adapter.generateDraft({
      body: BODY,
      settings: VALID_SETTINGS
    })
    expect(result.ok).toBe(true)
    expect(result.fields.summary.value).toBe('AI 建议摘要。')
  })

  test('fails closed on malformed JSON without echoing the body or key', async () => {
    const transport = fakeTransport(`{ not json ${SECRET}`)
    const adapter = createAiProviderAdapter({ transport })

    const result = await adapter.generateDraft({
      body: BODY,
      settings: VALID_SETTINGS
    })

    expect(result.ok).toBe(false)
    expect(result.status).toBe('invalid_response')
    expect(result.reason).toBe('malformed_json')
    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain(SECRET)
    expect(serialized).not.toContain('这是一段正文')
  })

  test('rejects extra fields, wrong types and over-length values', () => {
    const cases = [
      { ...VALID_RESPONSE, extra: 'x' },
      { ...VALID_RESPONSE, tags: 'tech' },
      { ...VALID_RESPONSE, title: 123 },
      { ...VALID_RESPONSE, category: 'a'.repeat(200) },
      { ...VALID_RESPONSE, tags: ['ok', ''] },
      { ...VALID_RESPONSE, tags: new Array(30).fill('t') },
      { ...VALID_RESPONSE, title: 'has\u0000control' }
    ]

    for (const payload of cases) {
      const result = parseAiResponse(payload)
      expect(result.ok).toBe(false)
      expect(result.status).toBe('invalid_response')
      // 失败结果不回显实际字段内容。
      expect(JSON.stringify(result)).not.toContain('AI 建议标题')
    }

    // 缺字段同样失败关闭。
    const { title, ...rest } = VALID_RESPONSE
    expect(title).toBe('AI 建议标题')
    expect(parseAiResponse(rest).ok).toBe(false)
    expect(parseAiResponse([]).ok).toBe(false)
    expect(parseAiResponse(null).ok).toBe(false)
  })

  test('never leaks sensitive transport errors or response bodies', async () => {
    const transport = jest.fn(() => {
      const error = new Error(
        `connect ECONNREFUSED https://ai.example.com auth=${SECRET} body=${BODY}`
      )
      error.headers = { authorization: `Bearer ${SECRET}` }
      // 保留「异步 transport 拒绝」语义，用 rejected promise 代替 async throw。
      return Promise.reject(error)
    })
    const adapter = createAiProviderAdapter({ transport })

    const result = await adapter.generateDraft({
      body: BODY,
      settings: VALID_SETTINGS
    })

    expect(result.ok).toBe(false)
    expect(result.status).toBe('transport_error')
    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain(SECRET)
    expect(serialized).not.toContain('这是一段正文')
    expect(serialized).not.toContain('ECONNREFUSED')

    const lastOutcome = JSON.stringify(getLastOutcome())
    expect(lastOutcome).not.toContain(SECRET)
    expect(lastOutcome).not.toContain('ECONNREFUSED')
  })

  test('keeps the secret out of every recorded outcome and out of request body', async () => {
    const transport = fakeTransport(JSON.stringify(VALID_RESPONSE))
    const adapter = createAiProviderAdapter({ transport })

    await adapter.generateDraft({ body: BODY, settings: VALID_SETTINGS })
    const lastOutcome = getLastOutcome()
    expect(lastOutcome.status).toBe('ai_generated')
    expect(JSON.stringify(lastOutcome)).not.toContain(SECRET)
  })

  test('refuses to send when no transport is injected', async () => {
    const adapter = createAiProviderAdapter()
    expect(adapter.hasTransport).toBe(false)

    const result = await adapter.generateDraft({
      body: BODY,
      settings: VALID_SETTINGS
    })
    expect(result.ok).toBe(false)
    expect(result.status).toBe('missing_transport')
  })

  test('rejects empty or oversized bodies before transport runs', async () => {
    const transport = fakeTransport(JSON.stringify(VALID_RESPONSE))
    const adapter = createAiProviderAdapter({ transport })

    const empty = await adapter.generateDraft({
      body: '   ',
      settings: VALID_SETTINGS
    })
    expect(empty.ok).toBe(false)
    expect(empty.status).toBe('invalid_body')

    const huge = await adapter.generateDraft({
      body: 'x'.repeat(300 * 1024),
      settings: VALID_SETTINGS
    })
    expect(huge.ok).toBe(false)
    expect(huge.status).toBe('invalid_body')
    expect(transport).not.toHaveBeenCalled()
  })

  test('never claims publish or notion readiness in any result state', async () => {
    // 1) 成功
    const okResult = await createAiProviderAdapter({
      transport: fakeTransport(JSON.stringify(VALID_RESPONSE))
    }).generateDraft({ body: BODY, settings: VALID_SETTINGS })

    // 2) 失败
    const failResult = await createAiProviderAdapter({
      transport: fakeTransport('{ bad json')
    }).generateDraft({ body: BODY, settings: VALID_SETTINGS })

    for (const result of [okResult, failResult]) {
      const text = JSON.stringify(result).toLowerCase()
      expect(text).not.toContain('publish ready')
      expect(text).not.toContain('"publishready":true')
      expect(text).not.toContain('"notionready":true')
      expect(text).not.toContain('"verified":true')
    }

    expect(buildReadiness()).toMatchObject({
      publishReady: false,
      notionReady: false,
      verified: false,
      realProvider: false
    })
    expect(okResult.readiness.publishReady).toBe(false)
  })

  test('exposes pure helpers that add a fixed source to each field', () => {
    const fields = toDraftFields({ ...VALID_RESPONSE })
    expect(Object.keys(fields).sort()).toEqual([...RESPONSE_KEYS].sort())
    for (const key of RESPONSE_KEYS) {
      expect(fields[key].source).toBe(PROVIDER_SOURCE)
    }
  })
})
