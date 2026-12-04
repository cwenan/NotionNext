const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { Readable } = require('stream')
const {
  RATE_LIMITS,
  resetRateLimitsForTests
} = require('@/lib/article-assistant/http')
const { MAX_ARTICLE_BYTES } = require('@/lib/article-assistant/path-safety')
const {
  resetStateDirForTests,
  setStateDirForTests,
  writeConfig
} = require('@/lib/article-assistant/config-store')

const documentModule = require('@/pages/api/article-assistant/document')
const documentHandler = documentModule.default

const ORIGIN = 'http://localhost:3000'
const ARTICLE_FILE = 'article.md'
// Mirror of the handler's own raw-body ceiling; the framework parser is off so
// this bound is enforced by the handler, not Next.
const MAX_DOCUMENT_BODY_BYTES = 8 * 1024 * 1024

function makeReq({
  method = 'GET',
  headers = {},
  chunks,
  query = {},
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
  // When bodyParser is off Next exposes the raw IncomingMessage stream, so the
  // POST helper feeds a real Readable instead of a pre-parsed req.body object.
  const req =
    chunks === undefined
      ? {
          method,
          headers: normalized,
          query,
          socket: { remoteAddress, encrypted },
          connection: { remoteAddress }
        }
      : Readable.from(chunks)
  req.method = method
  req.headers = normalized
  req.query = query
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

async function call(handler, req) {
  const res = makeRes()
  await handler(req, res)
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

async function postDocument(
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
    documentHandler,
    makeReq({
      method: 'POST',
      remoteAddress,
      headers: merged,
      chunks: chunks || [raw]
    })
  )
}

function sha256(content) {
  const buffer = Buffer.isBuffer(content)
    ? content
    : Buffer.from(content, 'utf8')
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

function writeArticle(root, dir, content) {
  const target = path.join(root, dir)
  fs.mkdirSync(target, { recursive: true })
  fs.writeFileSync(path.join(target, ARTICLE_FILE), content, 'utf8')
  return target
}

function readArticle(root, dir) {
  return fs.readFileSync(path.join(root, dir, ARTICLE_FILE), 'utf8')
}

function listTempFiles(dir) {
  return fs.readdirSync(dir).filter(name => name.endsWith('.tmp'))
}

function tryCreateDirSymlink(target, link) {
  try {
    fs.symlinkSync(
      target,
      link,
      process.platform === 'win32' ? 'junction' : 'dir'
    )
    return true
  } catch (error) {
    return false
  }
}

function tryCreateFileSymlink(target, link) {
  try {
    fs.symlinkSync(target, link, 'file')
    return true
  } catch (error) {
    return false
  }
}

const SOURCE = [
  '---',
  'id: demo',
  'title: Demo 标题',
  'slug: demo',
  'summary: 摘要',
  'category: 分类',
  'tags:',
  '  - 标签',
  'date: 2026-01-02',
  'status: draft',
  'cover: assets/cover.jpg',
  '---',
  '',
  '## 小标题',
  '',
  '正文 OLD_MARKER',
  ''
].join('\n')

describe('/api/article-assistant/document explicit CAS contract', () => {
  let top
  let root
  let stateDir

  beforeEach(async () => {
    top = fs.mkdtempSync(path.join(os.tmpdir(), 'article-assistant-doc-'))
    root = path.join(top, 'articles')
    stateDir = path.join(top, 'state')
    fs.mkdirSync(root, { recursive: true })
    setStateDirForTests(stateDir)
    resetRateLimitsForTests()
    await writeConfig(root)
  })

  afterEach(() => {
    resetStateDirForTests()
    resetRateLimitsForTests()
    fs.rmSync(top, { recursive: true, force: true })
  })

  async function getDocument(dir, options = {}) {
    return call(documentHandler, makeReq({ query: { dir }, ...options }))
  }

  test('disables the framework body parser so the guard runs before parsing', () => {
    expect(documentModule.config).toEqual({ api: { bodyParser: false } })
  })

  test('GET returns the raw markdown and sha256 baseline without caching', async () => {
    writeArticle(root, 'demo', SOURCE)

    const result = await getDocument('demo')
    expect(result.res.statusCode).toBe(200)
    expect(result.data.ok).toBe(true)
    expect(result.data.document).toMatchObject({
      dir: 'demo',
      file: ARTICLE_FILE,
      markdown: SOURCE,
      hash: sha256(SOURCE),
      size: Buffer.byteLength(SOURCE, 'utf8'),
      maxArticleBytes: MAX_ARTICLE_BYTES
    })
    expect(result.data.document.updatedAt).toEqual(expect.any(String))
    expect(result.res.headers['cache-control']).toContain('no-store')
    expect(result.res.headers['x-content-type-options']).toBe('nosniff')
    expect(JSON.stringify(result.data)).toContain('OLD_MARKER')

    const missingBody = path.join(root, 'no-body')
    fs.mkdirSync(missingBody)
    const noBody = await getDocument('no-body')
    expect(noBody.res.statusCode).toBe(404)
    expect(noBody.data.error).toBe('not_found')
  })

  test('GET rejects traversal dir names and unconfigured roots', async () => {
    writeArticle(root, 'demo', SOURCE)

    for (const dir of ['..', '../demo', 'demo/child', '.', 'demo\\child']) {
      const result = await getDocument(dir)
      expect({ dir, status: result.res.statusCode }).toEqual({
        dir,
        status: 400
      })
    }

    const noDir = await getDocument(undefined)
    expect(noDir.res.statusCode).toBe(400)

    const arrayDir = await call(
      documentHandler,
      makeReq({ query: { dir: ['demo'] } })
    )
    expect(arrayDir.res.statusCode).toBe(400)

    await writeConfig(null)
    const unconfigured = await getDocument('demo')
    expect(unconfigured.res.statusCode).toBe(409)
    expect(unconfigured.data.error).toBe('not_configured')
  })

  test('roundtrip write updates only article.md and preserves assets/meta', async () => {
    const dir = writeArticle(root, 'demo', SOURCE)
    fs.mkdirSync(path.join(dir, 'assets'), { recursive: true })
    const asset = path.join(dir, 'assets', 'cover.jpg')
    const meta = path.join(dir, 'meta.json')
    fs.writeFileSync(asset, Buffer.from([0x01, 0x02, 0x03]))
    fs.writeFileSync(meta, '{"keep":true}')
    const assetBefore = fs.statSync(asset)
    const metaBefore = fs.statSync(meta)

    const baseline = await getDocument('demo')
    expect(baseline.res.statusCode).toBe(200)

    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    const logSpy = jest.spyOn(console, 'log').mockImplementation(() => {})

    const next = SOURCE.replace('OLD_MARKER', 'NEW_MARKER')
    const saved = await postDocument({
      dir: 'demo',
      markdown: next,
      baseHash: baseline.data.document.hash
    })
    expect(saved.res.statusCode).toBe(200)
    expect(saved.data.document).toMatchObject({
      dir: 'demo',
      file: ARTICLE_FILE,
      hash: sha256(next),
      size: Buffer.byteLength(next, 'utf8')
    })
    expect(saved.res.headers['cache-control']).toContain('no-store')

    expect(readArticle(root, 'demo')).toBe(next)
    expect(listTempFiles(dir)).toEqual([])

    const assetAfter = fs.statSync(asset)
    const metaAfter = fs.statSync(meta)
    expect(fs.readFileSync(asset)).toEqual(Buffer.from([0x01, 0x02, 0x03]))
    expect(fs.readFileSync(meta, 'utf8')).toBe('{"keep":true}')
    expect(assetAfter.mtimeMs).toBe(assetBefore.mtimeMs)
    expect(metaAfter.mtimeMs).toBe(metaBefore.mtimeMs)

    const reread = await getDocument('demo')
    expect(reread.data.document.markdown).toBe(next)
    expect(reread.data.document.hash).toBe(saved.data.document.hash)

    expect(errorSpy).not.toHaveBeenCalled()
    expect(logSpy).not.toHaveBeenCalled()
    errorSpy.mockRestore()
    logSpy.mockRestore()
  })

  test('stale baseHash returns 409 and leaves current bytes untouched', async () => {
    const dir = writeArticle(root, 'demo', SOURCE)
    const baseline = await getDocument('demo')

    const concurrent = SOURCE.replace('OLD_MARKER', 'CONCURRENT_EDIT')
    fs.writeFileSync(path.join(dir, ARTICLE_FILE), concurrent, 'utf8')

    const rejected = await postDocument({
      dir: 'demo',
      markdown: SOURCE.replace('OLD_MARKER', 'PENDING_SAVE'),
      baseHash: baseline.data.document.hash
    })
    expect(rejected.res.statusCode).toBe(409)
    expect(rejected.data.error).toBe('conflict')
    expect(rejected.data.currentHash).toBe(sha256(concurrent))
    expect(readArticle(root, 'demo')).toBe(concurrent)
    expect(listTempFiles(dir)).toEqual([])

    const retried = await postDocument({
      dir: 'demo',
      markdown: SOURCE.replace('OLD_MARKER', 'PENDING_SAVE'),
      baseHash: rejected.data.currentHash
    })
    expect(retried.res.statusCode).toBe(200)
    expect(readArticle(root, 'demo')).toContain('PENDING_SAVE')
  })

  test('re-reads the current hash immediately before replacing the file', async () => {
    const dir = writeArticle(root, 'demo', SOURCE)
    const baseline = await getDocument('demo')

    const realOpen = fs.promises.open
    const openSpy = jest
      .spyOn(fs.promises, 'open')
      .mockImplementation((file, ...args) => {
        if (typeof file === 'string' && file.endsWith('.tmp')) {
          fs.writeFileSync(
            path.join(dir, ARTICLE_FILE),
            'RACED_EDIT_MARKER',
            'utf8'
          )
        }
        return realOpen(file, ...args)
      })

    try {
      const rejected = await postDocument({
        dir: 'demo',
        markdown: SOURCE.replace('OLD_MARKER', 'PENDING_SAVE'),
        baseHash: baseline.data.document.hash
      })
      expect(rejected.res.statusCode).toBe(409)
      expect(rejected.data.error).toBe('conflict')
      expect(rejected.data.currentHash).toBe(sha256('RACED_EDIT_MARKER'))
      expect(readArticle(root, 'demo')).toBe('RACED_EDIT_MARKER')
      expect(listTempFiles(dir)).toEqual([])
    } finally {
      openSpy.mockRestore()
    }
  })

  test('serializes concurrent saves of the same base to one win and one conflict', async () => {
    const dir = writeArticle(root, 'demo', SOURCE)
    const baseline = await getDocument('demo')
    const baseHash = baseline.data.document.hash

    const first = SOURCE.replace('OLD_MARKER', 'FIRST_MARKER')
    const second = SOURCE.replace('OLD_MARKER', 'SECOND_MARKER')

    const realRename = fs.promises.rename
    let articleRenames = 0
    let inFlight = 0
    let maxInFlight = 0
    const renameSpy = jest
      .spyOn(fs.promises, 'rename')
      .mockImplementation(async (from, to) => {
        const isArticle = typeof to === 'string' && to.endsWith(ARTICLE_FILE)
        if (isArticle) {
          articleRenames += 1
          inFlight += 1
          maxInFlight = Math.max(maxInFlight, inFlight)
        }
        try {
          // Hold the first rename open so a non-serialized second save would
          // race past its own pre-rename re-read and also succeed.
          await new Promise(resolve => setTimeout(resolve, 25))
          return await realRename(from, to)
        } finally {
          if (isArticle) inFlight -= 1
        }
      })

    try {
      const [a, b] = await Promise.all([
        postDocument({ dir: 'demo', markdown: first, baseHash }),
        postDocument({ dir: 'demo', markdown: second, baseHash })
      ])

      const responses = [a, b]
      expect(responses.map(item => item.res.statusCode).sort()).toEqual([
        200, 409
      ])

      const winner = responses.find(item => item.res.statusCode === 200)
      const loser = responses.find(item => item.res.statusCode === 409)
      const winnerMarkdown = winner === a ? first : second

      expect(winner.data.document.hash).toBe(sha256(winnerMarkdown))
      expect(readArticle(root, 'demo')).toBe(winnerMarkdown)
      expect(loser.data.error).toBe('conflict')
      expect(loser.data.currentHash).toBe(sha256(winnerMarkdown))
      expect(articleRenames).toBe(1)
      expect(maxInFlight).toBe(1)
      expect(listTempFiles(dir)).toEqual([])
    } finally {
      renameSpy.mockRestore()
    }
  })

  test('rejects symlinked directories and article files without writing outside', async () => {
    const outside = path.join(top, 'outside')
    fs.mkdirSync(outside, { recursive: true })
    const outsideArticle = path.join(outside, ARTICLE_FILE)
    fs.writeFileSync(outsideArticle, 'OUTSIDE_SECRET', 'utf8')

    const dirLink = path.join(root, 'linked-dir')
    const dirLinked = tryCreateDirSymlink(outside, dirLink)
    if (dirLinked) {
      const get = await getDocument('linked-dir')
      expect(get.res.statusCode).toBe(404)
      const post = await postDocument({
        dir: 'linked-dir',
        markdown: 'SHOULD_NOT_WRITE',
        baseHash: '0'.repeat(64)
      })
      expect(post.res.statusCode).toBe(404)
      expect(fs.readFileSync(outsideArticle, 'utf8')).toBe('OUTSIDE_SECRET')
    }

    const safeDir = writeArticle(root, 'safe-dir', SOURCE)
    const target = path.join(safeDir, ARTICLE_FILE)
    fs.rmSync(target, { force: true })
    let fileLinked = tryCreateFileSymlink(outsideArticle, target)
    if (!fileLinked) {
      fs.rmSync(target, { force: true })
      fileLinked = tryCreateDirSymlink(outside, target)
    }
    if (fileLinked) {
      const get = await getDocument('safe-dir')
      expect(get.res.statusCode).toBe(404)
      const post = await postDocument({
        dir: 'safe-dir',
        markdown: 'SHOULD_NOT_WRITE',
        baseHash: '0'.repeat(64)
      })
      expect(post.res.statusCode).toBe(404)
      expect(fs.readFileSync(outsideArticle, 'utf8')).toBe('OUTSIDE_SECRET')
    }
  })

  test('rejects oversized markdown and oversized article reads with no-store', async () => {
    const dir = writeArticle(root, 'demo', SOURCE)
    const before = readArticle(root, 'demo')

    const oversized = await postDocument({
      dir: 'demo',
      markdown: 'x'.repeat(MAX_ARTICLE_BYTES + 1),
      baseHash: sha256(before)
    })
    expect(oversized.res.statusCode).toBe(413)
    expect(oversized.data.error).toBe('article_too_large')
    expect(oversized.res.headers['cache-control']).toContain('no-store')
    expect(readArticle(root, 'demo')).toBe(before)
    expect(listTempFiles(dir)).toEqual([])

    const hugeHeader = await postDocument(
      { dir: 'demo', markdown: before, baseHash: sha256(before) },
      { headers: { 'content-length': String(9 * 1024 * 1024) } }
    )
    expect(hugeHeader.res.statusCode).toBe(413)
    expect(hugeHeader.data.error).toBe('body_too_large')
    expect(hugeHeader.res.headers['cache-control']).toContain('no-store')

    // No trusted content-length: the handler must bound the raw stream itself.
    const overStream = await postDocument(
      Buffer.alloc(MAX_DOCUMENT_BODY_BYTES + 1, 0x20),
      { headers: { 'content-length': undefined } }
    )
    expect(overStream.res.statusCode).toBe(413)
    expect(overStream.data.error).toBe('body_too_large')
    expect(overStream.res.headers['cache-control']).toContain('no-store')
    expect(readArticle(root, 'demo')).toBe(before)

    const huge = path.join(root, 'huge')
    fs.mkdirSync(huge)
    fs.writeFileSync(
      path.join(huge, ARTICLE_FILE),
      'x'.repeat(MAX_ARTICLE_BYTES + 1)
    )
    const read = await getDocument('huge')
    expect(read.res.statusCode).toBe(413)
    expect(read.data.error).toBe('article_too_large')
    expect(read.res.headers['cache-control']).toContain('no-store')
  })

  test('reads back a valid control-character article that expands past 4 MiB', async () => {
    const dir = writeArticle(root, 'demo', SOURCE)
    const baseline = await getDocument('demo')

    const markdown = '\u0001'.repeat(MAX_ARTICLE_BYTES)
    expect(Buffer.byteLength(markdown, 'utf8')).toBe(MAX_ARTICLE_BYTES)

    const rawBody = Buffer.from(
      JSON.stringify({
        dir: 'demo',
        markdown,
        baseHash: baseline.data.document.hash
      }),
      'utf8'
    )
    // The JSON-escaped request body is multi-megabyte but must stay within the
    // handler's raw bound and succeed.
    expect(rawBody.length).toBeGreaterThan(4 * 1024 * 1024)
    expect(rawBody.length).toBeLessThanOrEqual(MAX_DOCUMENT_BODY_BYTES)

    const saved = await postDocument(rawBody)
    expect(saved.res.statusCode).toBe(200)
    expect(saved.data.document.hash).toBe(sha256(Buffer.from(markdown, 'utf8')))

    const read = await getDocument('demo')
    expect(read.res.statusCode).toBe(200)
    expect(read.data.document.markdown).toBe(markdown)
    expect(read.data.document.hash).toBe(saved.data.document.hash)
    // The escaped response itself exceeds the default 4 MiB response cap, so
    // this proves the document read budget is bounded but raised.
    expect(Buffer.byteLength(read.res.body, 'utf8')).toBeGreaterThan(
      4 * 1024 * 1024
    )
    expect(read.res.headers['cache-control']).toContain('no-store')
    expect(listTempFiles(dir)).toEqual([])
  })

  test('enforces exact same-origin, loopback peer, and loopback Host', async () => {
    const dir = writeArticle(root, 'demo', SOURCE)
    const baseline = await getDocument('demo')
    const body = {
      dir: 'demo',
      markdown: SOURCE.replace('OLD_MARKER', 'NEW_MARKER'),
      baseHash: baseline.data.document.hash
    }

    const cases = [
      { name: 'missing origin', headers: { origin: undefined } },
      { name: 'cross host', headers: { origin: 'http://evil.example:3000' } },
      { name: 'cross port', headers: { origin: 'http://localhost:4000' } },
      { name: 'cross scheme', headers: { origin: 'https://localhost:3000' } },
      { name: 'opaque origin', headers: { origin: 'null' } },
      { name: 'origin path', headers: { origin: `${ORIGIN}/x` } }
    ]
    for (const item of cases) {
      const result = await postDocument(body, { headers: item.headers })
      expect({ name: item.name, status: result.res.statusCode }).toEqual({
        name: item.name,
        status: 403
      })
    }
    expect(readArticle(root, 'demo')).toBe(SOURCE)

    const peer = await postDocument(body, { remoteAddress: '10.0.0.8' })
    expect(peer.res.statusCode).toBe(403)
    expect(peer.data.error).toBe('forbidden_peer')

    const readPeer = await getDocument('demo', { remoteAddress: '10.0.0.8' })
    expect(readPeer.res.statusCode).toBe(403)

    const host = await getDocument('demo', {
      headers: { host: 'evil.example:3000' }
    })
    expect(host.res.statusCode).toBe(403)
    expect(host.data.error).toBe('invalid_host')

    const writeHost = await postDocument(body, {
      headers: { host: 'evil.example:3000' }
    })
    expect(writeHost.res.statusCode).toBe(403)
    expect(readArticle(root, 'demo')).toBe(SOURCE)

    const ipv6 = await getDocument('demo', {
      remoteAddress: '::1',
      headers: { host: '[::1]:3000' }
    })
    expect(ipv6.res.statusCode).toBe(200)

    const accepted = await postDocument(body)
    expect(accepted.res.statusCode).toBe(200)
    expect(readArticle(root, 'demo')).toContain('NEW_MARKER')
    expect(listTempFiles(dir)).toEqual([])
  })

  test('guard rejects an oversized body before any parsing', async () => {
    writeArticle(root, 'demo', SOURCE)

    const huge = Buffer.alloc(MAX_DOCUMENT_BODY_BYTES + 1024, 0x20)
    const rejected = await postDocument(huge, {
      headers: { origin: 'http://evil.example:3000' }
    })
    // A 403 (not a 413) proves the same-origin guard ran before the body was
    // read or parsed.
    expect(rejected.res.statusCode).toBe(403)
    expect(rejected.data.error).toBe('invalid_origin')
    expect(rejected.res.headers['cache-control']).toContain('no-store')
  })

  test('validates JSON schema, content type and dir before writing', async () => {
    writeArticle(root, 'demo', SOURCE)

    const wrongType = await postDocument(
      { dir: 'demo', markdown: SOURCE, baseHash: sha256(SOURCE) },
      { headers: { 'content-type': 'text/plain' } }
    )
    expect(wrongType.res.statusCode).toBe(415)

    const arrayBody = await postDocument([])
    expect(arrayBody.res.statusCode).toBe(400)
    expect(arrayBody.data.error).toBe('invalid_body')
    expect(arrayBody.res.headers['cache-control']).toContain('no-store')

    const malformed = await postDocument(Buffer.from('{not json', 'utf8'))
    expect(malformed.res.statusCode).toBe(400)
    expect(malformed.data.error).toBe('invalid_body')
    expect(malformed.res.headers['cache-control']).toContain('no-store')

    const extraKey = await postDocument({
      dir: 'demo',
      markdown: SOURCE,
      baseHash: sha256(SOURCE),
      path: root
    })
    expect(extraKey.res.statusCode).toBe(400)
    expect(extraKey.data.error).toBe('invalid_schema')

    for (const body of [
      { dir: 'demo', markdown: SOURCE },
      { dir: 'demo', markdown: SOURCE, baseHash: 'abc' },
      { dir: 'demo', markdown: 42, baseHash: sha256(SOURCE) },
      { dir: '../demo', markdown: SOURCE, baseHash: sha256(SOURCE) }
    ]) {
      const result = await postDocument(body)
      expect(result.res.statusCode).toBe(400)
    }

    const wrongMethod = await call(
      documentHandler,
      makeReq({ method: 'PUT', headers: { origin: ORIGIN } })
    )
    expect(wrongMethod.res.statusCode).toBe(405)
    expect(wrongMethod.res.headers.allow).toBe('GET, POST')
  })

  test('rate limits repeated writes with a retry hint', async () => {
    writeArticle(root, 'demo', SOURCE)
    const body = {
      dir: 'demo',
      markdown: SOURCE,
      baseHash: '0'.repeat(64)
    }

    for (let index = 0; index < RATE_LIMITS.configPost.limit; index += 1) {
      const result = await postDocument(body)
      // Stale hash is checked after the guard, so each call is counted.
      expect(result.res.statusCode).toBe(409)
    }
    const limited = await postDocument(body)
    expect(limited.res.statusCode).toBe(429)
    expect(limited.data.error).toBe('rate_limited')
    expect(Number(limited.res.headers['retry-after'])).toBeGreaterThan(0)
  })
})
