'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { runCli, effectivePaths, acquireWriteLock } = require('../index')
const { loadArticle } = require('../lib/article')
const { parseMarkdown } = require('../lib/markdown')
const { resolveMapping } = require('../lib/mapping')
const {
  createManifestResolver,
  planMedia,
  buildContentBlocks
} = require('../lib/media')
const {
  createNotionMockClient,
  mockError
} = require('../lib/notion-mock-client')
const { readBlockTree, hashBlockTree, toNotionBlock } = require('../lib/notion-adapter')
const { StateStore, mockStatePath } = require('../lib/state')
const { JournalStore } = require('../lib/journal')
const { runSync } = require('../lib/sync')
const { runPublish } = require('../lib/publish')
const {
  makeArticle,
  makeTempDir,
  writeJson,
  cleanup,
  collectOutput,
  toYaml,
  SCHEMA_ALLOWLIST,
  createSymlink
} = require('../test-utils/fixtures')

afterEach(cleanup)

const DB_ID = SCHEMA_ALLOWLIST.databaseId
const BODY = '## 小节\n\n正文段落。\n'

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex')
}

function mediaResolver({ kind, src }) {
  return {
    url: `https://media.example/${kind}/${encodeURIComponent(src)}`,
    type: 'external',
    persistent: true
  }
}

function manifestFor(article, entries) {
  return {
    version: 1,
    sourceId: article.frontmatter.id,
    assets: entries
  }
}

function context(options = {}) {
  const { dir, articleFile } = makeArticle({
    body: options.body === undefined ? BODY : options.body,
    assets: options.assets,
    removeFields: options.removeFields || []
  })
  const article = loadArticle(dir)
  const parsed = parseMarkdown(article.body, {
    bodyStartLine: article.bodyStartLine
  })
  const { mapping, values } = resolveMapping(options.mappingOverrides)
  const temp = makeTempDir()
  const stateFile = path.join(temp, 'state.json')
  const journalFile = path.join(temp, 'journal.json')
  const state = new StateStore(stateFile).load()
  const journal = new JournalStore(journalFile).load()
  const client = createNotionMockClient({
    databaseId: DB_ID,
    schema: options.schema || SCHEMA_ALLOWLIST
  })
  return {
    dir,
    articleFile,
    article,
    parsed,
    mapping,
    values,
    temp,
    stateFile,
    journalFile,
    state,
    journal,
    client
  }
}

async function createBaseline(ctx) {
  const result = await runSync({
    client: ctx.client,
    mode: 'mock',
    databaseId: DB_ID,
    article: ctx.article,
    mapping: ctx.mapping,
    values: ctx.values,
    journal: ctx.journal,
    state: ctx.state,
    mediaResolver
  })
  expect(result.kind).toBe('created')
  return result
}

function publishOptions(ctx, overrides = {}) {
  return {
    client: ctx.client,
    mode: 'mock',
    databaseId: DB_ID,
    article: ctx.article,
    mapping: ctx.mapping,
    values: ctx.values,
    journal: ctx.journal,
    state: ctx.state,
    schemaAllowlist: SCHEMA_ALLOWLIST,
    mediaResolver,
    dryRun: false,
    confirmPublish: ctx.article.frontmatter.id,
    ...overrides
  }
}

function expectedCreatedProperties(ctx) {
  const data = ctx.article.frontmatter
  return {
    title: {
      title: [{ type: 'text', text: { content: data.title } }]
    },
    slug: {
      rich_text: [{ type: 'text', text: { content: data.slug } }]
    },
    summary: {
      rich_text: [{ type: 'text', text: { content: data.summary } }]
    },
    category: { select: { name: data.category } },
    tags: { multi_select: data.tags.map(name => ({ name })) },
    date: { date: { start: data.date } },
    status: { select: { name: ctx.values.status_draft } },
    type: { select: { name: ctx.values.type_post } }
  }
}

function snapshotProperties(page) {
  return JSON.parse(JSON.stringify(page.properties))
}

describe('release v3 media manifest', () => {
  test('binds declared https URL to source and current local bytes', () => {
    const { dir } = makeArticle()
    const assetPath = path.join(dir, 'assets', 'figure.png')
    fs.mkdirSync(path.dirname(assetPath), { recursive: true })
    fs.writeFileSync(assetPath, 'fixture')
    const article = {
      articleDir: dir,
      frontmatter: { id: 'article-20261129-001' }
    }
    const resolver = createManifestResolver({
      article,
      manifest: manifestFor(article, [
        {
          path: 'assets/figure.png',
          sha256: sha256('fixture'),
          url: 'https://cdn.example/image.png'
        }
      ])
    })
    expect(resolver({ src: 'assets/figure.png' })).toMatchObject({
      url: 'https://cdn.example/image.png'
    })
    fs.writeFileSync(assetPath, 'changed')
    expect(() => resolver({ src: 'assets/figure.png' })).toThrow(/hash 已变化/)
  })

  test('rejects source mismatch, duplicate paths and unsafe URLs', () => {
    const dir = makeTempDir()
    const article = { articleDir: dir, frontmatter: { id: 'source-a' } }

    expect(() =>
      createManifestResolver({
        article,
        manifest: { version: 1, sourceId: 'source-b', assets: [] }
      })
    ).toThrow(/sourceId/)

    expect(() =>
      createManifestResolver({
        article,
        manifest: manifestFor(article, [
          { path: 'a', sha256: sha256('a'), url: 'https://cdn.example/a' },
          { path: 'a', sha256: sha256('a'), url: 'https://cdn.example/b' }
        ])
      })
    ).toThrow(/重复/)

    for (const url of [
      'https://user:pass@cdn.example/a',
      'https://cdn.example/a?token=secret',
      'https://cdn.example/a#frag',
      'http://cdn.example/a'
    ]) {
      expect(() =>
        createManifestResolver({
          article,
          manifest: manifestFor(article, [
            { path: 'a', sha256: sha256('a'), url }
          ])
        })
      ).toThrow(/HTTPS URL/)
    }

    expect(() =>
      createManifestResolver({
        article,
        manifest: manifestFor(article, [
          { path: 'a', sha256: 'not-a-hash', url: 'https://cdn.example/a' }
        ])
      })
    ).toThrow(/条目/)
  })

  test('rejects absolute, traversal, missing and symlink-escape paths', () => {
    const { dir } = makeArticle()
    const article = loadArticle(dir)
    const resolver = createManifestResolver({
      article,
      manifest: manifestFor(article, [
        {
          path: 'assets/chart.png',
          sha256: sha256('chart-bytes'),
          url: 'https://cdn.example/chart.png'
        }
      ])
    })

    expect(() =>
      resolver({ src: path.join(dir, 'assets', 'chart.png') })
    ).toThrow(/越界/)
    expect(() => resolver({ src: '../outside.png' })).toThrow(/越界/)

    fs.writeFileSync(path.join(dir, 'assets', 'other.png'), 'other')
    expect(() => resolver({ src: 'assets/other.png' })).toThrow(/缺少路径/)

    const outsideDir = makeTempDir()
    const outsideFile = path.join(outsideDir, 'secret.png')
    fs.writeFileSync(outsideFile, 'secret')
    const linkPath = path.join(dir, 'assets', 'link.png')
    if (createSymlink(outsideFile, linkPath)) {
      expect(() => resolver({ src: 'assets/link.png' })).toThrow(/真实路径越界/)
    }
  })

  test('planMedia resolves cover and image through manifest, keeps caption, reports unverified-remote', async () => {
    const { dir } = makeArticle({
      body: '## 标题\n\n![示意图](assets/chart.png)\n*示意图说明*\n'
    })
    const article = loadArticle(dir)
    const parsed = parseMarkdown(article.body, {
      bodyStartLine: article.bodyStartLine
    })
    const resolver = createManifestResolver({
      article,
      manifest: manifestFor(article, [
        {
          path: 'assets/cover.jpg',
          sha256: sha256('cover-bytes'),
          url: 'https://cdn.example/cover.jpg'
        },
        {
          path: 'assets/chart.png',
          sha256: sha256('chart-bytes'),
          url: 'https://cdn.example/chart.png'
        }
      ])
    })

    const media = await planMedia({ article, parsed, resolver })
    expect(media.blocked).toBe(false)
    expect(media.cover.url).toBe('https://cdn.example/cover.jpg')
    expect(media.images[0].url).toBe('https://cdn.example/chart.png')
    expect(
      media.diagnostics.map(item => item.code)
    ).toContain('media.manifest-unverified-remote')

    const blocks = buildContentBlocks(parsed, media)
    const image = blocks.find(block => block.type === 'image')
    expect(image.src).toBe('https://cdn.example/chart.png')
    expect(image.caption).toBe('示意图说明')
  })
})

describe('release v3 publish gate', () => {
  test('dry-run reports status diff and mutates nothing', async () => {
    const ctx = context()
    const created = await createBaseline(ctx)
    const updateSpy = jest.spyOn(ctx.client.pages, 'update')
    const beforeState = { ...ctx.state.get(ctx.article.frontmatter.id) }

    const result = await runPublish(
      publishOptions(ctx, { dryRun: true, confirmPublish: null })
    )
    expect(result.kind).toBe('publish-dry-run')
    expect(result.currentStatus).toBe('Draft')
    expect(result.targetStatus).toBe('Published')
    expect(result.wouldWrite).toBe(true)
    expect(result.needsConfirmation).toBe(false)
    expect(updateSpy).not.toHaveBeenCalled()
    expect(ctx.state.get(ctx.article.frontmatter.id)).toEqual(beforeState)
    expect(ctx.client.__pages.get(created.pageId).properties.status.select.name).toBe(
      'Draft'
    )
  })

  test('successful write only updates status property, retrieves to confirm, keeps body/baseHash', async () => {
    const ctx = context()
    const created = await createBaseline(ctx)
    const createdPage = ctx.client.__pages.get(created.pageId)
    expect(createdPage.properties).toEqual(expectedCreatedProperties(ctx))
    const beforeProperties = snapshotProperties(createdPage)
    const beforeHash = hashBlockTree(
      await readBlockTree(ctx.client, created.pageId)
    )
    const beforeState = { ...ctx.state.get(ctx.article.frontmatter.id) }
    const beforeJournal = { ...ctx.journal.get(ctx.article.frontmatter.id) }
    const updateSpy = jest.spyOn(ctx.client.pages, 'update')

    const result = await runPublish(publishOptions(ctx))
    expect(result.kind).toBe('published')
    expect(result.updated).toBe(true)
    expect(result.currentStatus).toBe(ctx.values.status_publish)
    expect(result.needsConfirmation).toBe(false)
    expect(updateSpy).toHaveBeenCalledTimes(1)
    expect(updateSpy.mock.calls[0][0]).toEqual({
      page_id: created.pageId,
      properties: {
        status: { select: { name: ctx.values.status_publish } }
      }
    })

    const page = ctx.client.__pages.get(created.pageId)
    expect(page.properties).toEqual({
      ...beforeProperties,
      status: { select: { name: ctx.values.status_publish } }
    })
    const afterHash = hashBlockTree(
      await readBlockTree(ctx.client, created.pageId)
    )
    expect(afterHash).toBe(beforeHash)
    expect(ctx.state.get(ctx.article.frontmatter.id).baseHash).toBe(
      beforeState.baseHash
    )
    expect(ctx.state.get(ctx.article.frontmatter.id).remoteHash).toBe(
      beforeState.remoteHash
    )
    expect(ctx.journal.get(ctx.article.frontmatter.id).status).toBe('success')
    expect(ctx.journal.get(ctx.article.frontmatter.id).targetHash).toBe(
      beforeJournal.targetHash
    )
  })

  test('already published is a no-op and never updates again', async () => {
    const ctx = context()
    await createBaseline(ctx)
    await runPublish(publishOptions(ctx))
    const updateSpy = jest.spyOn(ctx.client.pages, 'update')

    const result = await runPublish(publishOptions(ctx))
    expect(result.kind).toBe('already-published')
    expect(result.updated).toBe(false)
    expect(updateSpy).not.toHaveBeenCalled()
  })

  test('only the configured draft status may publish; other/missing/empty statuses block before mutation', async () => {
    const cases = [
      {
        label: 'Review',
        apply: page => {
          page.properties.status = { select: { name: 'Review' } }
        }
      },
      {
        label: 'null',
        apply: page => {
          page.properties.status = { select: null }
        }
      },
      {
        label: 'missing property',
        apply: page => {
          delete page.properties.status
        }
      },
      {
        label: 'empty string',
        apply: page => {
          page.properties.status = { select: { name: '' } }
        }
      },
      {
        label: 'other value',
        apply: page => {
          page.properties.status = { select: { name: 'Archived' } }
        }
      }
    ]

    for (const item of cases) {
      const ctx = context()
      const created = await createBaseline(ctx)
      const id = ctx.article.frontmatter.id
      const page = ctx.client.__pages.get(created.pageId)
      item.apply(page)
      const beforeProperties = snapshotProperties(page)
      const beforeState = JSON.parse(JSON.stringify(ctx.state.get(id)))
      const beforeJournal = JSON.parse(JSON.stringify(ctx.journal.get(id)))
      const updateSpy = jest.spyOn(ctx.client.pages, 'update')

      await expect(runPublish(publishOptions(ctx))).rejects.toMatchObject({
        code: 'publish.current-status-not-draft'
      })
      expect(updateSpy).not.toHaveBeenCalled()
      expect(page.properties).toEqual(beforeProperties)
      expect(ctx.state.get(id)).toEqual(beforeState)
      expect(ctx.journal.get(id)).toEqual(beforeJournal)
    }
  })

  test('custom configured draft/publish statuses are honored (not hardcoded)', async () => {
    const schema = JSON.parse(JSON.stringify(SCHEMA_ALLOWLIST))
    schema.properties.status.options = ['In Review', 'Public']
    const ctx = context({
      schema,
      mappingOverrides: {
        status_draft: 'In Review',
        status_publish: 'Public'
      }
    })
    const created = await createBaseline(ctx)
    const page = ctx.client.__pages.get(created.pageId)
    expect(page.properties.status.select.name).toBe('In Review')
    expect(page.properties).toEqual(expectedCreatedProperties(ctx))

    const updateSpy = jest.spyOn(ctx.client.pages, 'update')
    const result = await runPublish(
      publishOptions(ctx, { schemaAllowlist: schema })
    )
    expect(result.kind).toBe('published')
    expect(result.currentStatus).toBe('Public')
    expect(updateSpy).toHaveBeenCalledTimes(1)
    expect(updateSpy.mock.calls[0][0].properties).toEqual({
      status: { select: { name: 'Public' } }
    })
    expect(page.properties.status.select.name).toBe('Public')

    const again = await runPublish(
      publishOptions(ctx, { schemaAllowlist: schema })
    )
    expect(again.kind).toBe('already-published')
    expect(updateSpy).toHaveBeenCalledTimes(1)
  })

  test('confirm mismatch and media missing block before any update', async () => {
    const ctx = context()
    const created = await createBaseline(ctx)
    const updateSpy = jest.spyOn(ctx.client.pages, 'update')

    await expect(
      runPublish(publishOptions(ctx, { confirmPublish: 'wrong-id' }))
    ).rejects.toMatchObject({ code: 'publish.confirm-required' })
    await expect(
      runPublish(publishOptions(ctx, { mediaResolver: null }))
    ).rejects.toMatchObject({ code: 'publish.media-blocked' })
    expect(updateSpy).not.toHaveBeenCalled()
    expect(ctx.client.__pages.get(created.pageId).properties.status.select.name).toBe(
      'Draft'
    )
  })

  test('local changes after sync are blocked (no auto re-sync)', async () => {
    const ctx = context()
    await createBaseline(ctx)
    fs.appendFileSync(ctx.articleFile, '\n新增正文。\n', 'utf8')
    const changed = loadArticle(ctx.dir)

    await expect(
      runPublish(publishOptions(ctx, { article: changed }))
    ).rejects.toMatchObject({ code: 'publish.local-changed' })
  })

  test('remote manual body change, wrong database and archived page are blocked', async () => {
    const ctx = context()
    const created = await createBaseline(ctx)
    await ctx.client.blocks.children.append({
      block_id: created.pageId,
      children: [
        toNotionBlock({
          type: 'paragraph',
          rich_text: [{ text: { content: '人工新增段落' } }]
        })
      ]
    })
    await expect(runPublish(publishOptions(ctx))).rejects.toMatchObject({
      code: 'sync.remote-changed'
    })

    const ctx2 = context()
    const created2 = await createBaseline(ctx2)
    const page2 = ctx2.client.__pages.get(created2.pageId)
    page2.parent.database_id = 'other-database'
    await expect(runPublish(publishOptions(ctx2))).rejects.toMatchObject({
      code: 'sync.remote-parent-mismatch'
    })

    const ctx3 = context()
    const created3 = await createBaseline(ctx3)
    ctx3.client.__pages.get(created3.pageId).archived = true
    await expect(runPublish(publishOptions(ctx3))).rejects.toMatchObject({
      code: 'sync.remote-page-archived'
    })
  })

  test('journal not success and database binding mismatch are blocked', async () => {
    const ctx = context()
    await createBaseline(ctx)
    const id = ctx.article.frontmatter.id
    const entry = ctx.journal.get(id)
    ctx.journal.set(id, { ...entry, status: 'needs-recovery' })
    await expect(runPublish(publishOptions(ctx))).rejects.toMatchObject({
      code: 'sync.baseline-journal-missing'
    })

    const ctx2 = context()
    await createBaseline(ctx2)
    const entry2 = ctx2.journal.get(ctx2.article.frontmatter.id)
    ctx2.journal.set(ctx2.article.frontmatter.id, {
      ...entry2,
      databaseId: 'other-database'
    })
    await expect(runPublish(publishOptions(ctx2))).rejects.toMatchObject({
      code: 'sync.database-binding-mismatch'
    })
  })

  test('managed block id order must match the success journal (same set is not enough)', async () => {
    const ctx = context({
      body: '## 小节\n\n第一段。\n\n第二段。\n'
    })
    await createBaseline(ctx)
    const id = ctx.article.frontmatter.id
    const entry = ctx.journal.get(id)
    expect(entry.managedBlockIds.length).toBeGreaterThan(1)
    ctx.journal.set(id, {
      ...entry,
      managedBlockIds: [...entry.managedBlockIds].reverse()
    })
    const updateSpy = jest.spyOn(ctx.client.pages, 'update')

    await expect(runPublish(publishOptions(ctx))).rejects.toMatchObject({
      code: 'publish.managed-ids-mismatch'
    })
    expect(updateSpy).not.toHaveBeenCalled()
  })

  test('status_publish must exist in remote options (custom value not hardcoded)', async () => {
    const schema = JSON.parse(JSON.stringify(SCHEMA_ALLOWLIST))
    schema.properties.status.options = ['Draft']
    const ctx = context({ schema })
    await createBaseline(ctx)

    await expect(runPublish(publishOptions(ctx, { schemaAllowlist: schema })))
      .rejects.toMatchObject({ code: 'publish.status-option-unknown' })
  })

  test('uncertain update is not retried and keeps baseHash/journal baseline', async () => {
    const ctx = context()
    const created = await createBaseline(ctx)
    const beforeState = { ...ctx.state.get(ctx.article.frontmatter.id) }
    const beforeJournal = { ...ctx.journal.get(ctx.article.frontmatter.id) }
    let updateCalls = 0
    ctx.client.pages.update = () => {
      updateCalls++
      const error = new Error('timeout')
      error.code = 'ETIMEDOUT'
      throw error
    }

    const result = await runPublish(publishOptions(ctx))
    expect(result.kind).toBe('publish-needs-confirmation')
    expect(result.needsConfirmation).toBe(true)
    expect(updateCalls).toBe(1)
    expect(ctx.state.get(ctx.article.frontmatter.id).baseHash).toBe(
      beforeState.baseHash
    )
    expect(ctx.state.get(ctx.article.frontmatter.id).remoteHash).toBe(
      beforeState.remoteHash
    )
    expect(ctx.journal.get(ctx.article.frontmatter.id).targetHash).toBe(
      beforeJournal.targetHash
    )
    expect(ctx.client.__pages.get(created.pageId).properties.status.select.name).toBe(
      'Draft'
    )
  })

  test('lost update response but successful read-back is confirmed without retry', async () => {
    const ctx = context()
    await createBaseline(ctx)
    const original = ctx.client.pages.update.bind(ctx.client.pages)
    let updateCalls = 0
    ctx.client.pages.update = async args => {
      updateCalls++
      await original(args)
      const error = new Error('socket hang up')
      error.code = 'ECONNRESET'
      throw error
    }

    const result = await runPublish(publishOptions(ctx))
    expect(result.kind).toBe('published')
    expect(updateCalls).toBe(1)
    expect(result.currentStatus).toBe('Published')
  })
})

describe('release v3 write lock', () => {
  test('collision is rejected; a non-owner cannot delete another lock', () => {
    const target = path.join(makeTempDir(), 'state.json')
    const releaseA = acquireWriteLock(target)
    expect(fs.existsSync(`${target}.lock`)).toBe(true)
    // 同进程重复获取同一物理锁：直接 conflict（fail closed），不会替换 owner。
    expect(() => acquireWriteLock(target)).toThrow(/拒绝重复获取/)

    // 模拟另一个 owner 重新持有锁：A 释放时 nonce 不符，不能删别人的锁。
    fs.writeFileSync(
      `${target}.lock`,
      JSON.stringify({ nonce: 'other-owner', pid: process.pid })
    )
    expect(releaseA()).toBe(false)
    expect(fs.existsSync(`${target}.lock`)).toBe(true)

    fs.unlinkSync(`${target}.lock`)
    // 本进程登记在 releaseA 失败后仍保留（真实写者不会在仍持有登记时被剥离），
    // 因此这里的再获取仍是冲突：这正是「不因误删登记而放行另一写者」的证据。
    expect(() => acquireWriteLock(target)).toThrow(/拒绝重复获取/)
    expect(fs.existsSync(`${target}.lock`)).toBe(false)
  })

  test('does not auto-clean a stale-looking lock or guess by PID', () => {
    const target = path.join(makeTempDir(), 'state.json')
    fs.mkdirSync(path.dirname(`${target}.lock`), { recursive: true })
    fs.writeFileSync(
      `${target}.lock`,
      JSON.stringify({ nonce: 'stale', pid: 999999 })
    )
    expect(() => acquireWriteLock(target)).toThrow(/写入锁已存在/)
    expect(fs.existsSync(`${target}.lock`)).toBe(true)
  })

  test('async second writer is rejected before the client factory is called', async () => {
    const ctx = context()
    const schemaFile = writeJson(ctx.temp, 'schema.json', SCHEMA_ALLOWLIST)
    const mockStateFile = effectivePaths({
      mock: true,
      state: ctx.stateFile
    }).stateFile
    const release = acquireWriteLock(mockStateFile)
    const captured = collectOutput()
    const factory = jest.fn(() =>
      createNotionMockClient({ databaseId: DB_ID, schema: SCHEMA_ALLOWLIST })
    )
    const argv = [
      'sync',
      ctx.dir,
      '--state',
      ctx.stateFile,
      '--journal',
      ctx.journalFile,
      '--schema',
      schemaFile,
      '--mock',
      '--write',
      '--confirm-write',
      ctx.article.frontmatter.id,
      '--json'
    ]

    try {
      const blocked = await runCli(argv, captured.io, {
        createClient: factory,
        mediaResolver
      })
      expect(blocked.exitCode).toBe(2)
      // 同进程已持同一物理 state 锁 → lock.conflict（仍是 fail closed，client 未创建）。
      expect(blocked.report.diagnostics.map(item => item.code)).toContain(
        'lock.conflict'
      )
      expect(factory).not.toHaveBeenCalled()
      expect(fs.existsSync(mockStateFile)).toBe(false)
    } finally {
      release()
    }

    const resumed = await runCli(argv, captured.io, {
      createClient: factory,
      mediaResolver
    })
    expect(resumed.exitCode).toBe(0)
    expect(factory).toHaveBeenCalledTimes(1)
    expect(fs.existsSync(mockStateFile)).toBe(true)
  })

  test('mock and live derive different state/journal/lock paths from the same base', () => {
    const dir = makeTempDir()
    const state = path.join(dir, 'state.json')
    const journal = path.join(dir, 'journal.json')
    const mockPaths = effectivePaths({ mock: true, state, journal })
    const livePaths = effectivePaths({ live: true, state, journal })

    expect(mockPaths.stateFile).toBe(mockStatePath(state))
    expect(mockPaths.stateFile).not.toBe(livePaths.stateFile)
    expect(mockPaths.journalFile).not.toBe(livePaths.journalFile)
    expect(`${mockPaths.stateFile}.lock`).not.toBe(
      `${livePaths.stateFile}.lock`
    )
  })

  test('CLI sync with --state == --journal on the same base fails closed before any read/write', async () => {
    const ctx = context()
    const schemaFile = writeJson(ctx.temp, 'schema.json', SCHEMA_ALLOWLIST)
    // Same base for both flags: after mock transform state.mock.json and journal.mock.json
    // collapse onto one physical file. Without the guard the journal write silently
    // overwrites the state that was just written (later write clobbers the earlier one).
    const sharedBase = path.join(ctx.temp, 'publish.json')
    const mockShared = mockStatePath(sharedBase)
    const factory = jest.fn(() =>
      createNotionMockClient({ databaseId: DB_ID, schema: SCHEMA_ALLOWLIST })
    )
    const captured = collectOutput()
    const argv = [
      'sync', ctx.dir, '--state', sharedBase, '--journal', sharedBase,
      '--schema', schemaFile, '--mock', '--write', '--confirm-write',
      ctx.article.frontmatter.id, '--json'
    ]
    const blocked = await runCli(argv, captured.io, {
      createClient: factory,
      mediaResolver
    })
    expect(blocked.exitCode).toBe(2)
    // Same base after mock transform is one physical file; disjoint-set validation now
    // rejects the duplicate path explicitly as work.lock-collision before any lock is taken
    // (instead of relying on a second acquire to notice re-entry). Still fail closed.
    const blockedCodes = blocked.report.diagnostics.map(item => item.code)
    expect(blockedCodes).toContain('work.lock-collision')
    // The guard fires before the client factory, before media resolution and before any
    // file is created, so the shared mock file never exists and nothing was overwritten.
    expect(factory).not.toHaveBeenCalled()
    expect(fs.existsSync(mockShared)).toBe(false)
    expect(fs.existsSync(`${mockShared}.lock`)).toBe(false)
  })
})

describe('release v3 publish CLI', () => {
  function cli(argv, hooks = {}) {
    const captured = collectOutput()
    return runCli(argv, captured.io, hooks).then(result => ({
      ...result,
      out: captured.out(),
      err: captured.err()
    }))
  }

  test('default publish is offline dry-run and never claims published', async () => {
    const ctx = context()
    const stateFile = path.join(ctx.temp, 'state.json')
    const journalFile = path.join(ctx.temp, 'journal.json')
    const factory = jest.fn(() =>
      createNotionMockClient({ databaseId: DB_ID, schema: SCHEMA_ALLOWLIST })
    )
    const result = await cli(
      [
        'publish',
        ctx.dir,
        '--state',
        stateFile,
        '--journal',
        journalFile,
        '--json'
      ],
      { createClient: factory }
    )
    expect(result.exitCode).toBe(0)
    expect(result.report.publish.kind).toBe('publish-dry-run')
    expect(result.report.publish.remoteStatus).toBe('unchecked')
    expect(result.report.publish.wouldWrite).toBe(false)
    expect(factory).not.toHaveBeenCalled()
    expect(fs.existsSync(stateFile)).toBe(false)
    expect(fs.existsSync(journalFile)).toBe(false)
  })

  test('live publish is hard-blocked without createLiveClient/env/network', async () => {
    const ctx = context()
    const schemaFile = writeJson(ctx.temp, 'schema.json', SCHEMA_ALLOWLIST)
    const saved = process.env.NOTION_PUBLISH_TOKEN
    process.env.NOTION_PUBLISH_TOKEN = 'secret_live_publish_token'
    const factory = jest.fn(() =>
      createNotionMockClient({ databaseId: DB_ID, schema: SCHEMA_ALLOWLIST })
    )
    try {
      const result = await cli(
        [
          'publish',
          ctx.dir,
          '--live',
          '--database',
          DB_ID,
          '--schema',
          schemaFile,
          '--write',
          '--confirm-publish',
          ctx.article.frontmatter.id,
          '--json'
        ],
        { createClient: factory }
      )
      expect(result.exitCode).toBe(2)
      expect(result.report.diagnostics.map(item => item.code)).toContain(
        'publish.live-disabled'
      )
      expect(factory).not.toHaveBeenCalled()
      expect(result.out).not.toContain('secret_live_publish_token')
    } finally {
      if (saved === undefined) delete process.env.NOTION_PUBLISH_TOKEN
      else process.env.NOTION_PUBLISH_TOKEN = saved
    }
  })

  test('publish --write --mock is gated on a prior successful sync and only updates status', async () => {
    const ctx = context()
    const schemaFile = writeJson(ctx.temp, 'schema.json', SCHEMA_ALLOWLIST)
    const id = ctx.article.frontmatter.id
    const factory = () => ctx.client
    const hooks = { createClient: factory, mediaResolver }
    const syncArgv = [
      'sync',
      ctx.dir,
      '--state',
      ctx.stateFile,
      '--journal',
      ctx.journalFile,
      '--schema',
      schemaFile,
      '--mock',
      '--write',
      '--confirm-write',
      id,
      '--json'
    ]
    const publishArgv = [
      'publish',
      ctx.dir,
      '--state',
      ctx.stateFile,
      '--journal',
      ctx.journalFile,
      '--schema',
      schemaFile,
      '--database',
      DB_ID,
      '--mock',
      '--write',
      '--confirm-publish',
      id,
      '--json'
    ]

    // 未 sync 时 publish --write 不创建页面、不更新属性。
    const blocked = await cli(publishArgv, hooks)
    expect(blocked.exitCode).toBe(2)
    expect(blocked.report.publish.kind).toBe('blocked')
    expect(ctx.client.__pages.size).toBe(0)

    const synced = await cli(syncArgv, hooks)
    expect(synced.exitCode).toBe(0)
    expect(ctx.client.__pages.size).toBe(1)
    const [pageId] = [...ctx.client.__pages.keys()]
    expect(ctx.client.__pages.get(pageId).properties.status.select.name).toBe(
      'Draft'
    )
    const updateSpy = jest.spyOn(ctx.client.pages, 'update')

    const published = await cli(publishArgv, hooks)
    expect(published.exitCode).toBe(0)
    expect(published.report.publish.kind).toBe('published')
    expect(published.report.publish.currentStatus).toBe('Published')
    expect(updateSpy).toHaveBeenCalledTimes(1)
    expect(updateSpy.mock.calls[0][0]).toEqual({
      page_id: pageId,
      properties: { status: { select: { name: 'Published' } } }
    })
    expect(ctx.client.__pages.get(pageId).properties.status.select.name).toBe(
      'Published'
    )

    const again = await cli(publishArgv, hooks)
    expect(again.exitCode).toBe(0)
    expect(again.report.publish.kind).toBe('already-published')
    expect(updateSpy).toHaveBeenCalledTimes(1)
  })

  test('publish --write --mock still requires database and confirm id', async () => {
    const ctx = context()
    const result = await cli([
      'publish',
      ctx.dir,
      '--mock',
      '--write',
      '--state',
      path.join(ctx.temp, 'state.json'),
      '--json'
    ])
    expect(result.exitCode).toBe(2)
    const codes = result.report.diagnostics.map(item => item.code)
    expect(codes).toContain('publish.confirm-required')
    expect(codes).toContain('publish.mock-schema-required')
  })
})
