const {
  SYSTEM_PROMPT,
  createAiTransport,
  transportFailure
} = require('@/lib/article-assistant/ai-transport')

const KEY = 'sk-fixture-DO-NOT-LEAK'

function fakeHttps(url, options, callback) {
  const handlers = {}
  const req = {
    written: '',
    on(event, fn) {
      handlers[event] = fn
      return req
    },
    setTimeout() {},
    write(chunk) {
      req.written += chunk
    },
    end() {
      const body = JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: '标题',
                summary: '摘要',
                tags: ['技术'],
                category: '分享'
              })
            }
          }
        ]
      })
      const res = {
        statusCode: 200,
        on(event, fn) {
          if (event === 'data') fn(Buffer.from(body))
          if (event === 'end') fn()
          return res
        },
        resume() {},
        destroy() {}
      }
      callback(res)
    },
    destroy() {}
  }
  req._captured = { url, options }
  return req
}

describe('ai-transport (injected https)', () => {
  it('is not configured without an https endpoint and key', () => {
    const noUrl = createAiTransport({ key: KEY, request: fakeHttps })
    expect(noUrl.configured).toBe(false)
    const noKey = createAiTransport({
      endpoint: 'https://api.example.com/v1',
      request: fakeHttps
    })
    expect(noKey.configured).toBe(false)
    const httpEndpoint = createAiTransport({
      endpoint: 'http://api.example.com/v1',
      key: KEY,
      request: fakeHttps
    })
    expect(httpEndpoint.configured).toBe(false)
  })

  it('sends an OpenAI-compatible request and returns message content', async () => {
    let captured = null
    const request = (url, options, callback) => {
      const req = fakeHttps(url, options, callback)
      captured = req._captured
      return req
    }
    const transport = createAiTransport({
      endpoint: 'https://api.example.com/v1',
      key: KEY,
      model: 'demo-model',
      request
    })
    const result = await transport({
      model: 'demo-model',
      body: '正文内容',
      headers: {}
    })
    expect(transport.configured).toBe(true)
    expect(captured.url).toBe('https://api.example.com/v1/chat/completions')
    expect(captured.options.headers.authorization).toBe(`Bearer ${KEY}`)
    expect(captured.options.headers['content-type']).toBe('application/json')
    // 请求体里带正文，但不含 key、不含 endpoint。
    expect(captured.written).toContain('正文内容')
    expect(captured.written).not.toContain(KEY)
    expect(captured.written).not.toContain('api.example.com')
    expect(typeof result).toBe('string')
    expect(JSON.parse(result).title).toBe('标题')
    expect(SYSTEM_PROMPT).toContain('JSON')
  })

  it('rejects before sending when not configured', async () => {
    const transport = createAiTransport({ request: fakeHttps })
    await expect(transport({ body: 'x' })).rejects.toMatchObject({
      name: 'AiTransportError',
      code: 'no_endpoint'
    })
  })

  it('produces sanitized transport failures', () => {
    const failure = transportFailure('timeout')
    expect(failure.code).toBe('timeout')
    expect(failure.transportFailure.ok).toBe(false)
    expect(JSON.stringify(failure.transportFailure)).not.toContain(KEY)
  })
})
