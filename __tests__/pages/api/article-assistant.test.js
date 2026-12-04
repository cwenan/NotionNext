const fs = require('fs')
const os = require('os')
const path = require('path')
const {
  RATE_LIMITS,
  resetRateLimitsForTests
} = require('@/lib/article-assistant/http')
const {
  getConfigPath,
  resetStateDirForTests,
  setStateDirForTests
} = require('@/lib/article-assistant/config-store')

const configHandler = require('@/pages/api/article-assistant/config').default
const listHandler = require('@/pages/api/article-assistant/list').default
const previewHandler = require('@/pages/api/article-assistant/preview').default

const ORIGIN = 'http://localhost:3000'

function makeReq({
  method = 'GET',
  headers = {},
  body,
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
  return {
    method,
    headers: normalized,
    body,
    query,
    socket: { remoteAddress, encrypted },
    connection: { remoteAddress }
  }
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

function articleSource(frontmatterLines, body = '') {
  return ['---', ...frontmatterLines, '---', body].join('\n')
}

function writeArticle(root, dir, { lines, body } = {}) {
  const target = path.join(root, dir)
  fs.mkdirSync(target, { recursive: true })
  const source = articleSource(
    lines || [
      `id: ${dir}`,
      `title: ${dir}`,
      `slug: ${dir}`,
      'summary: 摘要',
      'category: 分类',
      'tags:',
      '  - 标签',
      'date: 2026-01-02',
      'status: draft',
      'cover: assets/cover.jpg'
    ],
    body || '\n正文'
  )
  fs.writeFileSync(path.join(target, 'article.md'), source, 'utf8')
  return target
}

function snapshotTree(root) {
  const result = []
  const walk = (current, relative) => {
    const entries = fs
      .readdirSync(current, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    for (const entry of entries) {
      const full = path.join(current, entry.name)
      const rel = relative ? path.join(relative, entry.name) : entry.name
      if (entry.isDirectory()) {
        result.push({ rel, type: 'dir' })
        walk(full, rel)
      } else if (entry.isFile()) {
        const stat = fs.statSync(full)
        result.push({
          rel,
          type: 'file',
          size: stat.size,
          mtimeMs: stat.mtimeMs,
          content: fs.readFileSync(full, 'utf8')
        })
      } else {
        result.push({ rel, type: 'other' })
      }
    }
  }
  walk(root, '')
  return result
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

describe('/api/article-assistant local-only contract', () => {
  let top
  let root
  let stateDir

  beforeEach(() => {
    top = fs.mkdtempSync(path.join(os.tmpdir(), 'article-assistant-api-'))
    root = path.join(top, 'articles')
    stateDir = path.join(top, 'state')
    fs.mkdirSync(root, { recursive: true })
    setStateDirForTests(stateDir)
    resetRateLimitsForTests()
  })

  afterEach(() => {
    resetStateDirForTests()
    resetRateLimitsForTests()
    fs.rmSync(top, { recursive: true, force: true })
  })

  async function saveRoot(value = root) {
    return call(
      configHandler,
      makeReq({
        method: 'POST',
        headers: {
          host: 'localhost:3000',
          origin: ORIGIN,
          'content-type': 'application/json'
        },
        body: { path: value }
      })
    )
  }

  test('empty config returns an explicit unconfigured state without scanning', async () => {
    const config = await call(configHandler, makeReq())
    expect(config.res.statusCode).toBe(200)
    expect(config.data).toMatchObject({
      ok: true,
      configured: false,
      configInvalid: false,
      root: null
    })
    expect(config.res.headers['cache-control']).toContain('no-store')

    const list = await call(listHandler, makeReq())
    expect(list.res.statusCode).toBe(200)
    expect(list.data.configured).toBe(false)
    expect(list.data.articles).toEqual([])
    expect(list.data.counts.total).toBe(0)

    const preview = await call(
      previewHandler,
      makeReq({ query: { dir: 'anything' } })
    )
    expect(preview.res.statusCode).toBe(409)
    expect(preview.data.error).toBe('not_configured')
  })

  test('saves only the root in local ignored state and lists direct articles', async () => {
    writeArticle(root, 'zeta', {
      lines: [
        'id: zeta',
        'title: Zeta 标题',
        'slug: zeta-slug',
        'summary: 摘要',
        'category: 分类',
        'tags:',
        '  - 标签一',
        '  - 标签二',
        'date: 2026-01-02',
        'status: draft',
        'cover: assets/cover.jpg'
      ],
      body: '\n## 小标题\n\n正文唯一标记\n\n![远程图](https://example.com/x.png)\n\n<script>alert(1)</script>'
    })
    writeArticle(root, 'alpha', {
      lines: [
        'id: alpha',
        'title: Alpha',
        'slug: alpha',
        'summary: 摘要',
        'category: 分类',
        'tags: []',
        'date: 2026-01-01',
        'status: published',
        'cover: assets/cover.jpg'
      ]
    })
    fs.mkdirSync(path.join(root, 'no-article'))
    fs.writeFileSync(path.join(root, 'not-a-dir.txt'), 'x')
    fs.mkdirSync(path.join(root, 'zeta', 'nested'))
    fs.writeFileSync(
      path.join(root, 'zeta', 'nested', 'article.md'),
      articleSource(['title: Nested', 'status: draft'], '\nNESTED_MARKER')
    )

    const saved = await saveRoot()
    expect(saved.res.statusCode).toBe(200)
    expect(saved.data.configured).toBe(true)
    expect(saved.data.root).toBe(fs.realpathSync(root))

    const rawConfig = fs.readFileSync(getConfigPath(), 'utf8')
    const parsedConfig = JSON.parse(rawConfig)
    expect(Object.keys(parsedConfig).sort()).toEqual(['root', 'version'])
    expect(rawConfig).not.toMatch(/token|secret|api[-_]?key/i)

    const list = await call(listHandler, makeReq())
    expect(list.res.statusCode).toBe(200)
    expect(list.data.configured).toBe(true)
    expect(list.data.articles.map(item => item.dir)).toEqual(['alpha', 'zeta'])
    expect(list.data.counts).toMatchObject({
      total: 2,
      draft: 1,
      published: 1,
      unset: 0,
      invalid: 0
    })
    expect(JSON.stringify(list.data)).not.toContain('正文唯一标记')
    expect(JSON.stringify(list.data)).not.toContain('NESTED_MARKER')
    expect(list.data.articles[1]).not.toHaveProperty('body')
    expect(list.data.articles[1]).not.toHaveProperty('bodyBytes')
    expect(list.res.headers['cache-control']).toContain('no-store')

    const preview = await call(
      previewHandler,
      makeReq({ query: { dir: 'zeta' } })
    )
    expect(preview.res.statusCode).toBe(200)
    expect(preview.data.article.body).toContain('正文唯一标记')
    expect(preview.data.article.body).toContain('<script>alert(1)</script>')
    expect(preview.data.article.title).toBe('Zeta 标题')
    expect(preview.data.article.tags).toEqual(['标签一', '标签二'])
    expect(preview.data.article.status).toEqual({
      category: 'draft',
      local: 'draft'
    })
    expect(preview.res.headers['cache-control']).toContain('no-store')
    expect(preview.res.headers['x-content-type-options']).toBe('nosniff')
  })

  test('rejects non-loopback peers and non-loopback Host values', async () => {
    const peer = await call(listHandler, makeReq({ remoteAddress: '10.0.0.8' }))
    expect(peer.res.statusCode).toBe(403)
    expect(peer.data.error).toBe('forbidden_peer')

    const host = await call(
      listHandler,
      makeReq({ headers: { host: 'evil.example:3000' } })
    )
    expect(host.res.statusCode).toBe(403)
    expect(host.data.error).toBe('invalid_host')

    const missingHost = await call(
      listHandler,
      makeReq({ headers: { host: '' } })
    )
    expect(missingHost.res.statusCode).toBe(403)

    for (const header of ['forwarded', 'x-real-ip']) {
      const rejected = await call(
        listHandler,
        makeReq({ headers: { [header]: '127.0.0.1' } })
      )
      expect(rejected.res.statusCode).toBe(403)
      expect(rejected.data.error).toBe('proxy_headers_rejected')
    }

    for (const forwardedFor of ['10.0.0.1', '127.0.0.1, 10.0.0.1']) {
      const rejected = await call(
        listHandler,
        makeReq({ headers: { 'x-forwarded-for': forwardedFor } })
      )
      expect(rejected.res.statusCode).toBe(403)
      expect(rejected.data.error).toBe('proxy_headers_rejected')
    }

    for (const [header, value] of [
      ['x-forwarded-host', 'evil.example:3000'],
      ['x-forwarded-proto', 'https']
    ]) {
      const rejected = await call(
        listHandler,
        makeReq({ headers: { [header]: value } })
      )
      expect(rejected.res.statusCode).toBe(403)
      expect(rejected.data.error).toBe('proxy_headers_rejected')
    }

    const ipv6 = await call(
      listHandler,
      makeReq({
        remoteAddress: '::1',
        headers: { host: '[::1]:3000' }
      })
    )
    expect(ipv6.res.statusCode).toBe(200)

    const writePeer = await call(
      configHandler,
      makeReq({
        method: 'POST',
        remoteAddress: '192.168.1.20',
        headers: {
          host: 'localhost:3000',
          origin: ORIGIN,
          'content-type': 'application/json'
        },
        body: { path: root }
      })
    )
    expect(writePeer.res.statusCode).toBe(403)
    expect(writePeer.data.error).toBe('forbidden_peer')
    expect(fs.existsSync(getConfigPath())).toBe(false)

    const mapped = await call(
      listHandler,
      makeReq({ remoteAddress: '::ffff:127.0.0.1' })
    )
    expect(mapped.res.statusCode).toBe(200)
  })

  test('accepts Next-normalized forwarding metadata only when it matches the socket', async () => {
    const get = await call(
      listHandler,
      makeReq({
        headers: {
          'x-forwarded-for': '127.0.0.1',
          'x-forwarded-host': 'localhost:3000',
          'x-forwarded-proto': 'http',
          'x-forwarded-port': '3000'
        }
      })
    )
    expect(get.res.statusCode).toBe(200)

    const post = await call(
      configHandler,
      makeReq({
        method: 'POST',
        headers: {
          origin: ORIGIN,
          'content-type': 'application/json',
          'x-forwarded-for': '127.0.0.1',
          'x-forwarded-host': 'LOCALHOST:3000',
          'x-forwarded-proto': 'http',
          'x-forwarded-port': '3000'
        },
        body: { path: root }
      })
    )
    expect(post.res.statusCode).toBe(200)
  })

  test('POST config fails closed without an exact same-origin request', async () => {
    const cases = [
      { name: 'missing origin', headers: {} },
      { name: 'cross host', headers: { origin: 'http://evil.example' } },
      { name: 'cross port', headers: { origin: 'http://localhost:4000' } },
      { name: 'cross scheme', headers: { origin: 'https://localhost:3000' } },
      { name: 'opaque origin', headers: { origin: 'null' } },
      { name: 'origin path', headers: { origin: `${ORIGIN}/x` } }
    ]

    for (const item of cases) {
      const result = await call(
        configHandler,
        makeReq({
          method: 'POST',
          headers: {
            host: 'localhost:3000',
            'content-type': 'application/json',
            ...item.headers
          },
          body: { path: root }
        })
      )
      expect({ name: item.name, status: result.res.statusCode }).toEqual({
        name: item.name,
        status: 403
      })
    }

    const forwardedMismatch = await call(
      configHandler,
      makeReq({
        method: 'POST',
        headers: {
          host: 'localhost:3000',
          origin: ORIGIN,
          'content-type': 'application/json',
          'x-forwarded-for': '10.0.0.1',
          'x-forwarded-host': 'localhost:3000',
          'x-forwarded-proto': 'http'
        },
        body: { path: root }
      })
    )
    expect(forwardedMismatch.res.statusCode).toBe(403)
    expect(fs.existsSync(getConfigPath())).toBe(false)
  })

  test('allows POST only with exact same-origin and JSON schema', async () => {
    const ok = await saveRoot()
    expect(ok.res.statusCode).toBe(200)

    const overwrite = await saveRoot()
    expect(overwrite.res.statusCode).toBe(200)
    expect(overwrite.data.root).toBe(fs.realpathSync(root))

    const wrongType = await call(
      configHandler,
      makeReq({
        method: 'POST',
        headers: {
          host: 'localhost:3000',
          origin: ORIGIN,
          'content-type': 'text/plain'
        },
        body: { path: root }
      })
    )
    expect(wrongType.res.statusCode).toBe(415)

    const arrayBody = await call(
      configHandler,
      makeReq({
        method: 'POST',
        headers: {
          host: 'localhost:3000',
          origin: ORIGIN,
          'content-type': 'application/json'
        },
        body: []
      })
    )
    expect(arrayBody.res.statusCode).toBe(400)

    const extraKey = await call(
      configHandler,
      makeReq({
        method: 'POST',
        headers: {
          host: 'localhost:3000',
          origin: ORIGIN,
          'content-type': 'application/json'
        },
        body: { path: root, token: 'x' }
      })
    )
    expect(extraKey.res.statusCode).toBe(400)
    expect(extraKey.data.error).toBe('invalid_schema')

    const wrongMethod = await call(
      configHandler,
      makeReq({ method: 'PUT', headers: { origin: ORIGIN } })
    )
    expect(wrongMethod.res.statusCode).toBe(405)
    expect(wrongMethod.res.headers.allow).toBe('GET, POST')

    const wrongListMethod = await call(
      listHandler,
      makeReq({ method: 'POST', headers: { origin: ORIGIN } })
    )
    expect(wrongListMethod.res.statusCode).toBe(405)
  })

  test('validates absolute local roots and clears config explicitly', async () => {
    const relative = await saveRoot('relative/articles')
    expect(relative.res.statusCode).toBe(400)
    expect(relative.data.error).toBe('relative_path')

    const unc = await saveRoot('\\\\server\\share\\articles')
    expect(unc.res.statusCode).toBe(400)
    expect(['unc_path', 'relative_path']).toContain(unc.data.error)

    const missing = await saveRoot(path.join(top, 'missing'))
    expect(missing.res.statusCode).toBe(400)
    expect(missing.data.error).toBe('not_found')

    const file = path.join(top, 'file.txt')
    fs.writeFileSync(file, 'x')
    const notDir = await saveRoot(file)
    expect(notDir.res.statusCode).toBe(400)
    expect(notDir.data.error).toBe('not_directory')

    writeArticle(root, 'single')
    const articleFolder = await saveRoot(path.join(root, 'single'))
    expect(articleFolder.res.statusCode).toBe(400)
    expect(articleFolder.data.error).toBe('root_is_article_dir')

    const cleared = await saveRoot('')
    expect(cleared.res.statusCode).toBe(200)
    expect(cleared.data.configured).toBe(false)
    expect(cleared.data.root).toBe(null)
    expect(JSON.parse(fs.readFileSync(getConfigPath(), 'utf8')).root).toBe(null)

    const list = await call(listHandler, makeReq())
    expect(list.data.configured).toBe(false)
  })

  test('preview rejects traversal, array dir, and missing articles', async () => {
    await saveRoot()
    writeArticle(root, 'safe')

    for (const dir of ['..', '../safe', 'safe/../../x', 'safe/child', '.']) {
      const result = await call(previewHandler, makeReq({ query: { dir } }))
      expect({ dir, status: result.res.statusCode }).toEqual({
        dir,
        status: 400
      })
    }

    const arrayDir = await call(
      previewHandler,
      makeReq({ query: { dir: ['safe', 'other'] } })
    )
    expect(arrayDir.res.statusCode).toBe(400)

    const missing = await call(
      previewHandler,
      makeReq({ query: { dir: 'missing' } })
    )
    expect(missing.res.statusCode).toBe(404)
  })

  test('does not follow symlinked article directories or article files', async () => {
    await saveRoot()
    const outside = path.join(top, 'outside')
    fs.mkdirSync(outside, { recursive: true })
    fs.writeFileSync(
      path.join(outside, 'article.md'),
      articleSource(['title: Outside', 'status: draft'], '\nOUTSIDE_SECRET')
    )

    const dirSymlink = path.join(root, 'linked-dir')
    const dirLinked = tryCreateDirSymlink(outside, dirSymlink)
    if (dirLinked) {
      const list = await call(listHandler, makeReq())
      expect(list.data.articles.map(item => item.dir)).not.toContain(
        'linked-dir'
      )
      expect(JSON.stringify(list.data)).not.toContain('OUTSIDE_SECRET')

      const preview = await call(
        previewHandler,
        makeReq({ query: { dir: 'linked-dir' } })
      )
      expect(preview.res.statusCode).toBe(404)
    }

    const safeDir = writeArticle(root, 'safe-dir')
    const fileSymlink = path.join(safeDir, 'article.md')
    fs.rmSync(fileSymlink, { force: true })
    let fileLinked = tryCreateFileSymlink(
      path.join(outside, 'article.md'),
      fileSymlink
    )
    if (!fileLinked) {
      // File symlinks need extra Windows privileges; a directory junction at
      // the article.md name exercises the same non-regular-entry rejection.
      fs.rmSync(fileSymlink, { force: true })
      fileLinked = tryCreateDirSymlink(outside, fileSymlink)
    }
    if (fileLinked) {
      const list = await call(listHandler, makeReq())
      expect(list.data.articles.map(item => item.dir)).not.toContain('safe-dir')
      expect(JSON.stringify(list.data)).not.toContain('OUTSIDE_SECRET')

      const preview = await call(
        previewHandler,
        makeReq({ query: { dir: 'safe-dir' } })
      )
      expect(preview.res.statusCode).toBe(404)
    }
  })

  test('reports status categories from local frontmatter only', async () => {
    await saveRoot()
    writeArticle(root, 'local-draft', {
      lines: ['title: Draft', 'status: draft']
    })
    writeArticle(root, 'local-published', {
      lines: ['title: Published', 'status: published']
    })
    writeArticle(root, 'local-unset', {
      lines: ['title: Unset']
    })
    writeArticle(root, 'local-other', {
      lines: ['title: Other', 'status: scheduled']
    })

    const list = await call(listHandler, makeReq())
    const byDir = Object.fromEntries(
      list.data.articles.map(article => [article.dir, article.status])
    )
    expect(byDir['local-draft']).toEqual({
      category: 'draft',
      local: 'draft'
    })
    expect(byDir['local-published']).toEqual({
      category: 'published',
      local: 'published'
    })
    expect(byDir['local-unset']).toEqual({
      category: 'unset',
      local: null
    })
    expect(byDir['local-other']).toEqual({
      category: 'other',
      local: 'scheduled'
    })
    expect(list.data.counts).toMatchObject({
      total: 4,
      draft: 1,
      published: 1,
      unset: 1,
      other: 1
    })
    expect(JSON.stringify(list.data.articles)).not.toMatch(
      /remotePublished|notionStatus/i
    )
    expect(list.data.note).toContain('未查询 Notion')
  })

  test('reports oversized articles without reading them into list or preview', async () => {
    await saveRoot()
    const huge = path.join(root, 'huge')
    fs.mkdirSync(huge)
    fs.writeFileSync(
      path.join(huge, 'article.md'),
      `---\ntitle: Huge\nstatus: draft\n---\n${'x'.repeat(1024 * 1024)}`
    )

    const list = await call(listHandler, makeReq())
    expect(list.data.articles).toHaveLength(1)
    expect(list.data.articles[0].previewAvailable).toBe(false)
    expect(list.data.articles[0].error.code).toBe('article_too_large')
    expect(list.data.counts.invalid).toBe(1)

    const preview = await call(
      previewHandler,
      makeReq({ query: { dir: 'huge' } })
    )
    expect(preview.res.statusCode).toBe(413)
  })

  test('marks invalid frontmatter as a local error without leaking body', async () => {
    await saveRoot()
    const bad = path.join(root, 'bad')
    fs.mkdirSync(bad)
    fs.writeFileSync(
      path.join(bad, 'article.md'),
      'not frontmatter\n\nFULL_BODY_MARKER'
    )

    const list = await call(listHandler, makeReq())
    expect(list.data.articles[0].previewAvailable).toBe(false)
    expect(list.data.articles[0].error.code).toBe('frontmatter_invalid')
    expect(JSON.stringify(list.data)).not.toContain('FULL_BODY_MARKER')

    const preview = await call(
      previewHandler,
      makeReq({ query: { dir: 'bad' } })
    )
    expect(preview.res.statusCode).toBe(422)
    expect(preview.data.error).toBe('frontmatter_invalid')
    expect(JSON.stringify(preview.data)).not.toContain('FULL_BODY_MARKER')
  })

  test('caps list at 200 articles and reports truncation', async () => {
    await saveRoot()
    for (let index = 0; index < 201; index += 1) {
      const dir = `article-${String(index).padStart(3, '0')}`
      writeArticle(root, dir, {
        lines: [`id: ${dir}`, `title: ${dir}`, `slug: ${dir}`, 'status: draft']
      })
    }

    const list = await call(listHandler, makeReq())
    expect(list.data.articles).toHaveLength(200)
    expect(list.data.counts.total).toBe(200)
    expect(list.data.truncated).toBe(true)
    expect(list.data.limit).toBe(200)
  })

  test('is read-only for article directories and does not log content', async () => {
    await saveRoot()
    writeArticle(root, 'one', { body: '\nREAD_ONLY_MARKER' })
    writeArticle(root, 'two', { body: '\nSECOND_MARKER' })
    const before = snapshotTree(root)
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})

    const list = await call(listHandler, makeReq())
    expect(list.res.statusCode).toBe(200)
    const preview = await call(
      previewHandler,
      makeReq({ query: { dir: 'one' } })
    )
    expect(preview.res.statusCode).toBe(200)

    const after = snapshotTree(root)
    expect(after).toEqual(before)
    expect(errorSpy).not.toHaveBeenCalled()
    errorSpy.mockRestore()
  })

  test('rate limits repeated requests with a retry hint', async () => {
    const max = RATE_LIMITS.configGet.limit
    for (let index = 0; index < max; index += 1) {
      const result = await call(configHandler, makeReq())
      expect(result.res.statusCode).toBe(200)
    }
    const limited = await call(configHandler, makeReq())
    expect(limited.res.statusCode).toBe(429)
    expect(limited.data.error).toBe('rate_limited')
    expect(Number(limited.res.headers['retry-after'])).toBeGreaterThan(0)
  })

  test('does not echo environment secrets in config responses', async () => {
    const previous = process.env.NOTION_TOKEN
    process.env.NOTION_TOKEN = 'test-secret-value-123'
    try {
      const saved = await saveRoot()
      const config = await call(configHandler, makeReq())
      const list = await call(listHandler, makeReq())
      for (const response of [saved, config, list]) {
        expect(response.res.body).not.toContain('test-secret-value-123')
        expect(response.res.body).not.toMatch(/token|api[-_]?key/i)
      }
    } finally {
      if (previous === undefined) delete process.env.NOTION_TOKEN
      else process.env.NOTION_TOKEN = previous
    }
  })
})
