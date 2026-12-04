const fs = require('fs')
const os = require('os')
const path = require('path')
const { Readable } = require('stream')
const {
  RATE_LIMITS,
  resetRateLimitsForTests
} = require('@/lib/article-assistant/http')
const { MAX_ARTICLE_BYTES } = require('@/lib/article-assistant/path-safety')
const { buildMetadataDraft } = require('@/lib/article-assistant/metadata-draft')

const draftModule = require('@/pages/api/article-assistant/draft')
const draftHandler = draftModule.default

const ORIGIN = 'http://localhost:3000'
// Mirror of the handler's own raw-body ceiling; the framework parser is off so
// this bound must be enforced by the handler itself.
const MAX_RAW_BODY_BYTES = 8 * 1024 * 1024
const MAX_FIELD_BYTES = 16 * 1024

function makeReq({
  method = 'POST',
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
  // bodyParser is off, so the POST path consumes a real Readable stream.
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
  await draftHandler(req, res)
  return {
    res,
    data: res.body ? JSON.parse(res.body) : null
  }
}

function encodeBody(value) {
  return Buffer.isBuffer(value)
    ? value
    : Buffer.from(JSON.stringify(value), 'utf8')
}

async function postDraft(
  value,
  { headers = {}, remoteAddress = '127.0.0.1', chunks } = {}
) {
  const raw = encodeBody(value)
  const merged = {
    origin: ORIGIN,
    'content-type': 'application/json',
    'content-length': String(raw.length)
  }
  for (const [key, headerValue] of Object.entries(headers)) {
    if (headerValue === undefined) delete merged[key]
    else merged[key] = headerValue
  }
  return call(
    makeReq({
      method: 'POST',
      remoteAddress,
      headers: merged,
      chunks: chunks || [raw]
    })
  )
}

function snapshotTree(root) {
  const result = []
  const walk = current => {
    for (const entry of fs
      .readdirSync(current, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const full = path.join(current, entry.name)
      const rel = path.relative(root, full)
      if (entry.isDirectory()) {
        result.push({ rel, type: 'dir' })
        walk(full)
      } else {
        const stat = fs.statSync(full)
        result.push({
          rel,
          type: 'file',
          size: stat.size,
          mtimeMs: stat.mtimeMs
        })
      }
    }
  }
  walk(root)
  return result
}

const BODY = [
  '# 正文标题',
  '',
  '第一段正文候选摘要。',
  '',
  '## 小节',
  '',
  '小节内容。',
  ''
].join('\n')

const FIELDS = {
  id: 'page-id',
  category: 'tech',
  tags: ['a', 'b'],
  date: '2026-01-02',
  cover: 'assets/cover.png'
}

describe('/api/article-assistant/draft offline metadata draft contract', () => {
  let top

  beforeEach(() => {
    top = fs.mkdtempSync(path.join(os.tmpdir(), 'article-assistant-draft-'))
    resetRateLimitsForTests()
  })

  afterEach(() => {
    resetRateLimitsForTests()
    fs.rmSync(top, { recursive: true, force: true })
  })

  test('disables the framework body parser so the guard runs before parsing', () => {
    expect(draftModule.config).toEqual({ api: { bodyParser: false } })
  })

  test('POST returns the pure draft, marks it offline and never echoes the body', async () => {
    const result = await postDraft({ body: BODY, fields: FIELDS })
    expect(result.res.statusCode).toBe(200)
    expect(result.data.ok).toBe(true)
    expect(result.data.source).toBe('offline_deterministic')
    expect(result.res.headers['cache-control']).toContain('no-store')
    expect(result.res.headers['x-content-type-options']).toBe('nosniff')
    expect(result.res.headers['content-type']).toContain('application/json')

    // The handler must delegate to the pure builder, not re-implement it.
    const expected = buildMetadataDraft({ body: BODY, fields: FIELDS })
    expect(result.data.draft.fields).toEqual(expected.fields)
    expect(result.data.draft.pending).toEqual(expected.pending)
    expect(result.data.draft.diagnostics).toEqual(expected.diagnostics)
    expect(result.data.draft.url).toEqual(expected.url)
    expect(result.data.draft.algorithm).toEqual(expected.algorithm)
    expect(result.data.draft.summaryHash).toBe(expected.summaryHash)
    expect(result.data.draft.notes).toEqual(expected.notes)

    expect(result.data.draft.fields.title).toEqual({
      value: '正文标题',
      source: 'body-h1'
    })
    expect(result.data.draft.fields.slug.source).toBe('generated')
    expect(result.data.draft.fields.summary.source).toBe('generated')
    expect(result.data.note).toContain('未提交')
  })

  test('response never claims a verified schema, submittable state or known remote', async () => {
    const plain = await postDraft({ body: BODY, fields: FIELDS })
    const withOptions = await postDraft({
      body: BODY,
      fields: FIELDS,
      options: {
        siteUrl: 'https://example.com',
        postUrlPrefix: 'post/%slug%',
        registeredSlug: 'client-claimed-slug'
      }
    })

    for (const result of [plain, withOptions]) {
      expect(result.res.statusCode).toBe(200)
      expect(result.data.draft.readiness).toEqual({
        schemaVerified: false,
        readyToSubmit: false,
        remoteState: 'unknown'
      })
      // Client-supplied URL options are estimate inputs, not publish proof.
      expect(result.data.draft.url.verified).toBe(false)
      expect(result.data.draft.url.planned).toBe(true)
      expect(result.res.body).not.toMatch(
        /readyToSubmit["']?\s*:\s*true|schemaVerified["']?\s*:\s*true/
      )
      expect(result.res.body).not.toContain('remoteState":"known')
    }

    // Supplying options may resolve a planned URL, but never verifies it.
    const expected = buildMetadataDraft(
      { body: BODY, fields: FIELDS },
      {
        siteUrl: 'https://example.com',
        postUrlPrefix: 'post/%slug%',
        registeredSlug: 'client-claimed-slug'
      }
    )
    expect(withOptions.data.draft.url).toEqual(expected.url)
  })

  test('keeps hand-filled values authoritative and reports invalid ones without guessing', async () => {
    const manual = await postDraft({
      body: BODY,
      fields: {
        id: 'page-id',
        title: '手填标题',
        slug: 'manual-slug',
        summary: '手填摘要',
        category: 'tech',
        tags: ['a'],
        date: '2026-01-02',
        cover: 'assets/cover.png'
      }
    })
    expect(manual.res.statusCode).toBe(200)
    expect(manual.data.draft.fields.title).toEqual({
      value: '手填标题',
      source: 'manual'
    })
    expect(manual.data.draft.fields.slug).toEqual({
      value: 'manual-slug',
      source: 'manual'
    })
    expect(manual.data.draft.fields.summary).toEqual({
      value: '手填摘要',
      source: 'manual'
    })

    const invalid = await postDraft({
      body: BODY,
      fields: { id: 42, title: ['not', 'text'], date: '2026-13-40' }
    })
    expect(invalid.res.statusCode).toBe(200)
    expect(invalid.data.draft.fields.id).toEqual({
      value: 42,
      source: 'invalid'
    })
    expect(invalid.data.draft.fields.title.source).toBe('invalid')
    expect(invalid.data.draft.fields.date.source).toBe('invalid')
    expect(
      invalid.data.draft.pending.map(item => `${item.field}:${item.reason}`)
    ).toEqual(
      expect.arrayContaining([
        'title:invalid',
        'date:invalid',
        'tags:missing',
        'category:missing',
        'cover:missing'
      ])
    )
  })

  test('is deterministic for identical input', async () => {
    const first = await postDraft({ body: BODY, fields: FIELDS })
    const second = await postDraft({ body: BODY, fields: FIELDS })
    expect(second.res.body).toBe(first.res.body)
  })

  test('accepts empty fields but reports the missing values', async () => {
    const result = await postDraft({ body: BODY, fields: {} })
    expect(result.res.statusCode).toBe(200)
    expect(result.data.draft.fields.title.source).toBe('body-h1')
    expect(result.data.draft.fields.slug.source).toBe('missing')
    expect(result.data.draft.pending.map(item => item.field)).toEqual(
      expect.arrayContaining(['slug', 'tags', 'category', 'date', 'cover'])
    )
  })

  test('only allows existing URL preview options with strict types and sizes', async () => {
    const unknown = await postDraft({
      body: BODY,
      fields: FIELDS,
      options: { siteUrl: 'https://example.com', publish: true }
    })
    expect(unknown.res.statusCode).toBe(400)
    expect(unknown.data.error).toBe('invalid_schema')

    for (const options of [
      [],
      'options',
      { siteUrl: 42 },
      { postUrlPrefix: null },
      { registeredSlug: { slug: 'x' } },
      { pseudoStatic: 'yes' },
      { categoryPrefixMap: 'a/b' },
      { categoryPrefixMap: { tech: 7 } }
    ]) {
      const result = await postDraft({ body: BODY, fields: FIELDS, options })
      expect({ options, status: result.res.statusCode }).toEqual({
        options,
        status: 400
      })
      expect(result.data.error).toBe('invalid_schema')
    }

    const tooLong = await postDraft({
      body: BODY,
      fields: FIELDS,
      options: { siteUrl: `https://example.com/${'x'.repeat(4096)}` }
    })
    expect(tooLong.res.statusCode).toBe(413)
    expect(tooLong.data.error).toBe('options_too_large')
    expect(tooLong.res.headers['cache-control']).toContain('no-store')

    const allowed = await postDraft({
      body: BODY,
      fields: FIELDS,
      options: {
        siteUrl: 'https://example.com',
        postUrlPrefix: 'post/%slug%',
        categoryPrefixMap: { tech: 'dev' },
        pseudoStatic: true,
        registeredSlug: ''
      }
    })
    expect(allowed.res.statusCode).toBe(200)
    expect(allowed.data.draft.url.verified).toBe(false)
  })

  test('rejects oversized bodies, oversized fields and invalid envelopes', async () => {
    const oversizedBody = await postDraft({
      body: 'x'.repeat(MAX_ARTICLE_BYTES + 1),
      fields: FIELDS
    })
    expect(oversizedBody.res.statusCode).toBe(413)
    expect(oversizedBody.data.error).toBe('article_too_large')
    expect(oversizedBody.res.headers['cache-control']).toContain('no-store')

    const oversizedField = await postDraft({
      body: BODY,
      fields: { ...FIELDS, title: 'x'.repeat(MAX_FIELD_BYTES + 1) }
    })
    expect(oversizedField.res.statusCode).toBe(413)
    expect(oversizedField.data.error).toBe('field_too_large')

    const tooManyTags = await postDraft({
      body: BODY,
      fields: { ...FIELDS, tags: Array.from({ length: 101 }, () => 't') }
    })
    expect(tooManyTags.res.statusCode).toBe(413)
    expect(tooManyTags.data.error).toBe('field_too_large')

    const hugeHeader = await postDraft(
      { body: BODY, fields: FIELDS },
      { headers: { 'content-length': String(9 * 1024 * 1024) } }
    )
    expect(hugeHeader.res.statusCode).toBe(413)
    expect(hugeHeader.data.error).toBe('body_too_large')

    // No trusted content-length: the handler must bound the raw stream itself.
    const overStream = await postDraft(
      Buffer.alloc(MAX_RAW_BODY_BYTES + 1, 0x20),
      {
        headers: { 'content-length': undefined }
      }
    )
    expect(overStream.res.statusCode).toBe(413)
    expect(overStream.data.error).toBe('body_too_large')
    expect(overStream.res.headers['cache-control']).toContain('no-store')

    const malformed = await postDraft(Buffer.from('{not json', 'utf8'))
    expect(malformed.res.statusCode).toBe(400)
    expect(malformed.data.error).toBe('invalid_body')

    for (const value of [
      [],
      'string',
      null,
      { fields: FIELDS },
      { body: 42, fields: FIELDS },
      { body: BODY },
      { body: BODY, fields: [] },
      { body: BODY, fields: FIELDS, extra: true },
      { body: BODY, fields: { ...FIELDS, status: 'draft' } }
    ]) {
      const result = await postDraft(value)
      expect({ value, status: result.res.statusCode }).toEqual({
        value,
        status: 400
      })
      expect(['invalid_body', 'invalid_schema']).toContain(result.data.error)
    }
  })

  test('rejects non-JSON content types and non-POST methods', async () => {
    const wrongType = await postDraft(
      { body: BODY, fields: FIELDS },
      { headers: { 'content-type': 'text/plain' } }
    )
    expect(wrongType.res.statusCode).toBe(415)
    expect(wrongType.data.error).toBe('unsupported_media_type')

    for (const method of ['GET', 'PUT', 'DELETE']) {
      const result = await call(
        makeReq({ method, headers: { origin: ORIGIN } })
      )
      expect(result.res.statusCode).toBe(405)
      expect(result.res.headers.allow).toBe('POST')
    }
  })

  test('enforces loopback peer, loopback Host, same origin and proxy rejection', async () => {
    const body = { body: BODY, fields: FIELDS }

    const cases = [
      { name: 'missing origin', headers: { origin: undefined } },
      { name: 'cross host', headers: { origin: 'http://evil.example:3000' } },
      { name: 'cross port', headers: { origin: 'http://localhost:4000' } },
      { name: 'cross scheme', headers: { origin: 'https://localhost:3000' } },
      { name: 'opaque origin', headers: { origin: 'null' } },
      { name: 'origin path', headers: { origin: `${ORIGIN}/x` } }
    ]
    for (const item of cases) {
      const result = await postDraft(body, { headers: item.headers })
      expect({ name: item.name, status: result.res.statusCode }).toEqual({
        name: item.name,
        status: 403
      })
    }

    const peer = await postDraft(body, { remoteAddress: '10.0.0.8' })
    expect(peer.res.statusCode).toBe(403)
    expect(peer.data.error).toBe('forbidden_peer')

    const host = await postDraft(body, {
      headers: { host: 'evil.example:3000' }
    })
    expect(host.res.statusCode).toBe(403)
    expect(host.data.error).toBe('invalid_host')

    const forwarded = await postDraft(body, {
      headers: { 'x-forwarded-for': '10.0.0.1' }
    })
    expect(forwarded.res.statusCode).toBe(403)
    expect(forwarded.data.error).toBe('proxy_headers_rejected')

    const ipv6 = await postDraft(body, {
      remoteAddress: '::1',
      headers: {
        host: '[::1]:3000',
        origin: 'http://[::1]:3000'
      }
    })
    expect(ipv6.res.statusCode).toBe(200)
  })

  test('guard rejects an oversized body before any parsing', async () => {
    const huge = Buffer.alloc(MAX_RAW_BODY_BYTES + 1024, 0x20)
    const rejected = await postDraft(huge, {
      headers: { origin: 'http://evil.example:3000' }
    })
    // A 403 (not a 413) proves the origin guard ran before the body was read.
    expect(rejected.res.statusCode).toBe(403)
    expect(rejected.data.error).toBe('invalid_origin')
    expect(rejected.res.headers['cache-control']).toContain('no-store')
  })

  test('writes nothing, reads no config and logs no body or fields', async () => {
    const before = snapshotTree(top)
    const spies = ['log', 'info', 'warn', 'error'].map(name =>
      jest.spyOn(console, name).mockImplementation(() => {})
    )

    const result = await postDraft({ body: BODY, fields: FIELDS })
    expect(result.res.statusCode).toBe(200)

    const after = snapshotTree(top)
    expect(after).toEqual(before)
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled()
      spy.mockRestore()
    }
  })

  test('rate limits repeated draft calls with a retry hint', async () => {
    const body = { body: BODY, fields: FIELDS }
    for (let index = 0; index < RATE_LIMITS.preview.limit; index += 1) {
      const result = await postDraft(body)
      expect(result.res.statusCode).toBe(200)
    }
    const limited = await postDraft(body)
    expect(limited.res.statusCode).toBe(429)
    expect(limited.data.error).toBe('rate_limited')
    expect(Number(limited.res.headers['retry-after'])).toBeGreaterThan(0)
  })
})
