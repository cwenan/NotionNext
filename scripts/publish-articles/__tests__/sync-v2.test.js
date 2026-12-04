'use strict'

const fs = require('fs')
const path = require('path')
const { loadArticle } = require('../lib/article')
const { parseMarkdown } = require('../lib/markdown')
const { resolveMapping } = require('../lib/mapping')
const { buildPropertyPayload } = require('../lib/payload')
const {
  runSchemaPreflight,
  schemaAllowlistToRemoteDatabase
} = require('../lib/preflight')
const { prepareContent, runSync, recoverSync } = require('../lib/sync')
const {
  toNotionBlock,
  buildPageProperties,
  buildCreatePayload,
  chunkBlocks,
  readBlockTree,
  hashBlockTree
} = require('../lib/notion-adapter')
const {
  createNotionMockClient,
  mockError
} = require('../lib/notion-mock-client')
const { StateStore } = require('../lib/state')
const {
  JournalStore,
  JournalError,
  defaultJournalPath
} = require('../lib/journal')
const { createLiveClient } = require('../lib/live-client')
const { runCli } = require('../index')
const {
  makeArticle,
  makeTempDir,
  writeJson,
  cleanup,
  collectOutput,
  toYaml,
  SCHEMA_ALLOWLIST
} = require('../test-utils/fixtures')

afterEach(cleanup)

const DB_ID = SCHEMA_ALLOWLIST.databaseId
const BODY_OLD = [
  '## 旧小节',
  '',
  '旧正文第一段。',
  '',
  '| 列A | 列B |',
  '| --- | --- |',
  '| 1 | 2 |',
  '',
  '```js',
  'const a = 1',
  '```',
  '',
  '- [x] 旧待办',
  ''
].join('\n')
const BODY_NEW = [
  '## 新小节',
  '',
  '新正文第一段。',
  '',
  '```ts',
  'const b: number = 2',
  '```',
  '',
  '- [ ] 新待办',
  ''
].join('\n')

function mediaResolver({ kind, src }) {
  return {
    url: `https://media.example/${kind}/${encodeURIComponent(src)}`,
    type: 'external',
    persistent: true
  }
}

function context(options = {}) {
  const { dir, articleFile } = makeArticle({
    body: options.body === undefined ? BODY_OLD : options.body,
    removeFields: options.removeFields || []
  })
  const article = loadArticle(dir)
  const parsed = parseMarkdown(article.body, {
    bodyStartLine: article.bodyStartLine
  })
  const { mapping, values } = resolveMapping()
  const temp = makeTempDir()
  const stateFile = path.join(temp, 'state.json')
  const journalFile = path.join(temp, 'journal.json')
  const state = new StateStore(stateFile).load()
  const journal = new JournalStore(journalFile).load()
  const client = createNotionMockClient({
    databaseId: DB_ID,
    schema: SCHEMA_ALLOWLIST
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

function syncOptions(ctx, overrides = {}) {
  return {
    client: ctx.client,
    mode: 'mock',
    databaseId: DB_ID,
    article: ctx.article,
    mapping: ctx.mapping,
    values: ctx.values,
    journal: ctx.journal,
    state: ctx.state,
    mediaResolver,
    ...overrides
  }
}

function pageOf(ctx, pageId) {
  const page = ctx.client.__pages.get(pageId)
  if (!page) return null
  return {
    ...page,
    children: ctx.client.__containers.get(pageId) || []
  }
}

function rewriteArticle(ctx, body) {
  fs.writeFileSync(
    ctx.articleFile,
    `---\n${toYaml(ctx.article.frontmatter)}\n---\n\n${body}`
  )
  return loadArticle(ctx.dir)
}

function textsOfBlocks(blocks) {
  const out = []
  for (const block of blocks) {
    const type = block.type
    const payload = block[type] || {}
    const richText = payload.rich_text || []
    out.push(richText.map(item => item.text.content).join(''))
    if (Array.isArray(payload.children)) out.push(...textsOfBlocks(payload.children))
  }
  return out
}

describe('Notion adapter payload', () => {
  test('database parent、嵌套 properties、标准 children 结构与属性类型', () => {
    const ctx = context()
    const payload = buildPropertyPayload(ctx.article, {
      mapping: ctx.mapping,
      values: ctx.values,
      schema: SCHEMA_ALLOWLIST
    })
    expect(payload.verified).toBe(true)
    const properties = buildPageProperties(payload.properties)
    expect(properties.title.title[0].text.content).toBe('测试文章标题')
    expect(properties.slug.rich_text[0].text.content).toBe('test-article')
    expect(properties.category.select).toEqual({ name: '营销' })
    expect(properties.tags.multi_select).toEqual([
      { name: '创业' },
      { name: 'marketing' }
    ])
    expect(properties.status.select).toEqual({ name: 'Draft' })

    const paragraph = toNotionBlock({
      type: 'paragraph',
      rich_text: [
        {
          text: { content: '粗体' },
          annotations: { bold: true }
        },
        { text: { content: '链接' }, href: 'https://example.com/a' }
      ]
    })
    expect(paragraph.paragraph.rich_text[0].annotations).toEqual({ bold: true })
    expect(paragraph.paragraph.rich_text[1].text.link).toEqual({
      url: 'https://example.com/a'
    })

    const create = buildCreatePayload({
      databaseId: DB_ID,
      properties: payload.properties,
      children: [paragraph],
      cover: { url: 'https://media.example/cover.jpg', type: 'external' }
    })
    expect(create.parent).toEqual({
      type: 'database_id',
      database_id: DB_ID
    })
    expect(create.children[0].paragraph.rich_text).toBeTruthy()
    expect(create.cover).toEqual({
      type: 'external',
      external: { url: 'https://media.example/cover.jpg' }
    })
  })

  test('表格 rows→table_row cells、代码语言规范化', () => {
    const table = toNotionBlock({
      type: 'table',
      table_width: 2,
      has_column_header: true,
      rows: [
        ['列A', '列B'],
        ['1', '2']
      ]
    })
    expect(table.table.children[0]).toMatchObject({
      type: 'table_row',
      table_row: {
        cells: [[{ text: { content: '列A' } }], [{ text: { content: '列B' } }]]
      }
    })
    const code = toNotionBlock({
      type: 'code',
      language: 'js',
      rich_text: [{ text: { content: 'const a = 1' } }]
    })
    expect(code.code.language).toBe('javascript')
  })

  test('100 块上限按嵌套节点数分批，超大子树 fail closed', () => {
    const blocks = Array.from({ length: 250 }, (_, index) =>
      toNotionBlock({
        type: 'paragraph',
        rich_text: [{ text: { content: `段落 ${index}` } }]
      })
    )
    const chunks = chunkBlocks(blocks)
    expect(chunks.map(chunk => chunk.length)).toEqual([100, 100, 50])
    expect(chunks.every(chunk => chunk.length <= 100)).toBe(true)

    const hugeTable = {
      type: 'table',
      table_width: 1,
      rows: Array.from({ length: 101 }, () => ['x'])
    }
    const tableBlock = toNotionBlock(hugeTable)
    expect(tableBlock.table.children).toHaveLength(101)
    expect(() => chunkBlocks([tableBlock])).toThrow(/102 超过 Notion 单次上限/)
  })

  test('分页回读：mock 按 page_size 分页，readBlockTree 聚合全部块', async () => {
    const client = createNotionMockClient({
      databaseId: DB_ID,
      schema: SCHEMA_ALLOWLIST
    })
    const created = await client.pages.create({
      parent: { database_id: DB_ID },
      properties: {},
      children: []
    })
    const children = Array.from({ length: 150 }, (_, index) =>
      toNotionBlock({
        type: 'paragraph',
        rich_text: [{ text: { content: `p${index}` } }]
      })
    )
    await client.blocks.children.append({
      block_id: created.id,
      children
    })
    const tree = await readBlockTree(client, created.id, { pageSize: 100 })
    expect(tree).toHaveLength(150)
    expect(client.__calls.list).toBeGreaterThanOrEqual(2)
  })
})

describe('schema preflight', () => {
  function preflight(ctx, overrides = {}) {
    return runSchemaPreflight({
      client: ctx.client,
      source: 'mock',
      databaseId: DB_ID,
      mapping: ctx.mapping,
      values: ctx.values,
      article: ctx.article,
      ...overrides
    })
  }

  test('注入 client 读取 schema；mock 不冒充 remoteVerified', async () => {
    const ctx = context()
    const result = await preflight(ctx)
    expect(result.ok).toBe(true)
    expect(result.remoteSchemaFetched).toBe(true)
    expect(result.remoteVerified).toBe(false)
    expect(result.claimedBy).toBeNull()

    const liveLike = await preflight(ctx, { source: 'live' })
    expect(liveLike.remoteVerified).toBe(true)
  })

  test('缺失属性/类型不匹配/选项不匹配/映射碰撞/错误草稿值都阻断', async () => {
    const ctx = context()
    const missingSchema = JSON.parse(JSON.stringify(SCHEMA_ALLOWLIST))
    delete missingSchema.properties.summary
    const missingClient = createNotionMockClient({
      databaseId: DB_ID,
      schema: missingSchema
    })
    const missing = await preflight(ctx, { client: missingClient })
    expect(missing.ok).toBe(false)
    expect(missing.diagnostics.map(item => item.code)).toContain(
      'preflight.property-missing'
    )

    const typeSchema = JSON.parse(JSON.stringify(SCHEMA_ALLOWLIST))
    typeSchema.properties.summary.type = 'select'
    const typeClient = createNotionMockClient({
      databaseId: DB_ID,
      schema: typeSchema
    })
    const typeMismatch = await preflight(ctx, { client: typeClient })
    expect(typeMismatch.ok).toBe(false)
    expect(typeMismatch.diagnostics.map(item => item.code)).toContain(
      'schema.type-mismatch'
    )

    const optionSchema = JSON.parse(JSON.stringify(SCHEMA_ALLOWLIST))
    optionSchema.properties.category.options = ['技术']
    const optionClient = createNotionMockClient({
      databaseId: DB_ID,
      schema: optionSchema
    })
    const optionMismatch = await preflight(ctx, { client: optionClient })
    expect(optionMismatch.ok).toBe(false)
    expect(optionMismatch.diagnostics.map(item => item.code)).toContain(
      'schema.select-option-unknown'
    )

    const collision = await preflight(ctx, {
      mapping: { ...ctx.mapping, slug: 'summary' }
    })
    expect(collision.ok).toBe(false)
    expect(collision.diagnostics.map(item => item.code)).toContain(
      'payload.mapping-target-collision'
    )

    const badDraft = await preflight(ctx, {
      values: { ...ctx.values, status_draft: 'Published' }
    })
    expect(badDraft.ok).toBe(false)
    expect(badDraft.diagnostics.map(item => item.code)).toContain(
      'payload.status-draft-equals-publish'
    )
  })

  test('本地 verifiedBy:user 字符串不能替代远端核验', async () => {
    const ctx = context()
    const local = JSON.parse(JSON.stringify(SCHEMA_ALLOWLIST))
    local.properties.summary = { type: 'rich_text', options: ['local'] }
    const client = createNotionMockClient({
      databaseId: DB_ID,
      schema: { databaseId: DB_ID, properties: {} }
    })
    const result = await preflight(ctx, {
      client,
      schemaAllowlist: local
    })
    expect(result.ok).toBe(false)
    expect(result.claimedBy).toBe('user')
    expect(result.remoteVerified).toBe(false)
    expect(result.diagnostics.map(item => item.code)).toContain(
      'preflight.local-property-missing'
    )
  })
})

describe('媒体计划', () => {
  test('有本地图片/封面但没有持久 resolver：写入前阻断且不 create', async () => {
    const ctx = context()
    await expect(
      runSync(
        syncOptions(ctx, {
          mediaResolver: null,
          dryRun: false
        })
      )
    ).rejects.toMatchObject({ code: 'sync.media-blocked' })
    expect(ctx.client.__calls.create).toBe(0)
    expect(ctx.state.get(ctx.article.frontmatter.id)).toBeNull()
  })

  test('resolver 证明持久 URL 后，封面/正文图片进入 payload', async () => {
    const ctx = context({
      body: '## 标题\n\n![本地图](assets/chart.png)\n*说明*\n'
    })
    const content = await prepareContent({
      article: ctx.article,
      parsed: ctx.parsed,
      mediaResolver
    })
    expect(content.blocked).toBe(false)
    expect(content.media.cover.url).toContain('https://media.example/cover/')
    const image = content.notionBlocks.find(block => block.type === 'image')
    expect(image.image.external.url).toContain('https://media.example/image/')
    expect(image.image.caption[0].text.content).toBe('说明')
  })
})

describe('新建事务', () => {
  test('先 create 空草稿，再分批 append，分页回读 hash 后才登记 baseHash', async () => {
    const ctx = context({
      body: Array.from({ length: 150 }, (_, index) => `段落 ${index}`).join(
        '\n\n'
      )
    })
    const createSpy = jest.spyOn(ctx.client.pages, 'create')
    const result = await runSync(syncOptions(ctx))
    expect(result.kind).toBe('created')
    expect(createSpy.mock.calls[0][0].children).toEqual([])
    expect(ctx.client.__pages.size).toBe(1)
    const page = pageOf(ctx, result.pageId)
    expect(page.children).toHaveLength(150)
    expect(result.batches).toBe(2)

    const stateEntry = ctx.state.get(ctx.article.frontmatter.id)
    expect(stateEntry).toMatchObject({
      pageId: result.pageId,
      baseHash: ctx.article.hash,
      databaseId: DB_ID,
      remoteHash: result.remoteHash
    })
    const onDisk = new StateStore(ctx.stateFile).load()
    expect(onDisk.get(ctx.article.frontmatter.id).baseHash).toBe(
      ctx.article.hash
    )
    const journal = new JournalStore(ctx.journalFile).load()
    expect(journal.get(ctx.article.frontmatter.id).status).toBe('success')

    const remote = await readBlockTree(ctx.client, result.pageId)
    expect(hashBlockTree(remote)).toBe(result.remoteHash)
  })

  test('create 后 journal 写 pageId 失败：停止、禁止再次 create', async () => {
    const ctx = context()
    const originalSave = ctx.journal.save.bind(ctx.journal)
    let calls = 0
    jest.spyOn(ctx.journal, 'save').mockImplementation(() => {
      calls++
      if (calls === 2) {
        throw new JournalError('journal.save-failed', 'injected save failure')
      }
      return originalSave()
    })
    await expect(runSync(syncOptions(ctx))).rejects.toMatchObject({
      code: 'sync.journal-save-failed-after-create'
    })
    expect(ctx.client.__calls.create).toBe(1)
    const onDisk = new JournalStore(ctx.journalFile).load()
    const entry = onDisk.get(ctx.article.frontmatter.id)
    expect(entry.status).toBe('create-intent')
    expect(entry.pageId).toBeNull()

    ctx.journal.save.mockRestore()
    await expect(runSync(syncOptions(ctx))).rejects.toMatchObject({
      code: 'sync.journal-incomplete'
    })
    expect(ctx.client.__calls.create).toBe(1)
  })

  test('append 结果不确定：journal needs-recovery，state 不登记', async () => {
    const ctx = context({
      body: Array.from({ length: 150 }, (_, index) => `段落 ${index}`).join(
        '\n\n'
      )
    })
    ctx.client = createNotionMockClient({
      databaseId: DB_ID,
      schema: SCHEMA_ALLOWLIST,
      failAppendAt: 2,
      failAppendError: mockError(null, 'timeout', 'ETIMEDOUT')
    })
    await expect(runSync(syncOptions(ctx))).rejects.toMatchObject({
      code: 'sync.uncertain-append'
    })
    expect(ctx.client.__calls.create).toBe(1)
    const journal = new JournalStore(ctx.journalFile).load()
    const entry = journal.get(ctx.article.frontmatter.id)
    expect(entry.status).toBe('needs-recovery')
    expect(entry.pageId).toBeTruthy()
    expect(ctx.state.get(ctx.article.frontmatter.id)).toBeNull()
    expect(pageOf(ctx, entry.pageId).children).toHaveLength(100)
  })

  test('A2/A3: create+append 后分页回读失败 → journal needs-recovery、state 不登记、错误为 sync.readback-failed', async () => {
    const ctx = context()
    // append 成功、随后 verify 的分页回读（children.list）失败：远端已写入，结果未知。
    const realList = ctx.client.blocks.children.list.bind(ctx.client.blocks.children)
    let listCalls = 0
    ctx.client.blocks.children.list = args => {
      listCalls += 1
      return Promise.reject(mockError(503, 'socket hang up', 'ECONNRESET'))
    }
    let caught
    try {
      await runSync(syncOptions(ctx))
    } catch (error) {
      caught = error
    }
    expect(caught).toMatchObject({ code: 'sync.readback-failed' })
    // 远端 create/append 真实发生（不是前置阻断），因此绝不能落成可重试 blocked。
    expect(ctx.client.__calls.create).toBe(1)
    expect(ctx.client.__calls.append).toBeGreaterThanOrEqual(1)
    expect(listCalls).toBeGreaterThanOrEqual(1)
    const journal = new JournalStore(ctx.journalFile).load()
    const entry = journal.get(ctx.article.frontmatter.id)
    // 关键：回读失败必须把 journal 落成 needs-recovery（远端写结果未知），而不是 verifying。
    expect(entry.status).toBe('needs-recovery')
    expect(entry.pageId).toBeTruthy()
    expect(entry.error && entry.error.code).toBe('sync.readback-failed')
    // state 不登记（未登记 baseHash）。
    expect(ctx.state.get(ctx.article.frontmatter.id)).toBeNull()
    // 还原以便后续可能的读取（保持 mock 干净）。
    ctx.client.blocks.children.list = realList
  })
})

describe('更新事务', () => {
  async function createOld(ctx) {
    const created = await runSync(syncOptions(ctx))
    expect(created.kind).toBe('created')
    return created
  }

  test('OLD→NEW：先追加新正文验 Hash，再归档旧托管块，页面不短暂为空', async () => {
    const ctx = context()
    const created = await createOld(ctx)
    const oldBlocks = pageOf(ctx, created.pageId).children.map(block => block.id)

    const updatedArticle = rewriteArticle(ctx, BODY_NEW)
    const result = await runSync(
      syncOptions(ctx, { article: updatedArticle })
    )
    expect(result.kind).toBe('updated')
    expect(result.archived).toBe(oldBlocks.length)
    const page = pageOf(ctx, result.pageId)
    expect(page.children).toHaveLength(4)
    const texts = textsOfBlocks(page.children)
    expect(texts.join('\n')).toContain('新正文第一段')
    expect(texts.join('\n')).not.toContain('旧正文第一段')
    expect(page.children.some(block => block.type === 'table')).toBe(false)

    const stateEntry = ctx.state.get(updatedArticle.frontmatter.id)
    expect(stateEntry.baseHash).toBe(updatedArticle.hash)
    expect(stateEntry.remoteHash).toBe(result.remoteHash)
    const journal = new JournalStore(ctx.journalFile).load()
    expect(journal.get(updatedArticle.frontmatter.id).status).toBe('success')
  })

  test('远端人工改文：baseline hash 不一致时拒绝覆盖，保留旧 baseHash', async () => {
    const ctx = context()
    const created = await createOld(ctx)
    await ctx.client.blocks.children.append({
      block_id: created.pageId,
      children: [
        toNotionBlock({
          type: 'paragraph',
          rich_text: [{ text: { content: '人工新增块' } }]
        })
      ]
    })
    const before = JSON.stringify(
      pageOf(ctx, created.pageId).children.map(block => block.id)
    )

    const updatedArticle = rewriteArticle(ctx, BODY_NEW)
    const appendsBefore = ctx.client.__calls.append
    await expect(
      runSync(syncOptions(ctx, { article: updatedArticle }))
    ).rejects.toMatchObject({ code: 'sync.remote-changed' })
    expect(ctx.client.__calls.append).toBe(appendsBefore)
    expect(ctx.state.get(updatedArticle.frontmatter.id).baseHash).toBe(
      ctx.article.hash
    )
    expect(
      JSON.stringify(pageOf(ctx, created.pageId).children.map(block => block.id))
    ).toBe(before)
  })

  test('dry-run 也验证远端基线：人工改文时报告 blocked，不写任何内容', async () => {
    const ctx = context()
    const created = await createOld(ctx)
    await ctx.client.blocks.children.append({
      block_id: created.pageId,
      children: [
        toNotionBlock({
          type: 'paragraph',
          rich_text: [{ text: { content: '人工新增块' } }]
        })
      ]
    })
    const updatedArticle = rewriteArticle(ctx, BODY_NEW)
    const journalBefore = JSON.stringify(new JournalStore(ctx.journalFile).load().journal)
    const callsBefore = { ...ctx.client.__calls }

    await expect(
      runSync(syncOptions(ctx, { article: updatedArticle, dryRun: true }))
    ).rejects.toMatchObject({ code: 'sync.remote-changed' })

    expect(ctx.client.__calls.append).toBe(callsBefore.append)
    expect(ctx.client.__calls.delete).toBe(callsBefore.delete)
    expect(
      JSON.stringify(new JournalStore(ctx.journalFile).load().journal)
    ).toBe(journalBefore)
    expect(ctx.state.get(updatedArticle.frontmatter.id).baseHash).toBe(
      ctx.article.hash
    )
  })
})

describe('事务恢复', () => {
  test('append 失败后 recovery 只读报告，再 --apply 安全续传且不重复 create', async () => {
    const ctx = context({
      body: Array.from({ length: 150 }, (_, index) => `恢复段落 ${index}`).join(
        '\n\n'
      )
    })
    ctx.client = createNotionMockClient({
      databaseId: DB_ID,
      schema: SCHEMA_ALLOWLIST,
      failAppendAt: 2,
      failAppendError: mockError(null, 'socket hang up', 'ECONNRESET')
    })
    await expect(runSync(syncOptions(ctx))).rejects.toMatchObject({
      code: 'sync.uncertain-append'
    })
    const entry = new JournalStore(ctx.journalFile).load().get(
      ctx.article.frontmatter.id
    )
    expect(entry.status).toBe('needs-recovery')
    expect(ctx.client.__calls.create).toBe(1)

    const content = await prepareContent({
      article: ctx.article,
      parsed: ctx.parsed,
      mediaResolver
    })
    const report = await recoverSync({
      client: ctx.client,
      mode: 'mock',
      article: ctx.article,
      journal: ctx.journal,
      state: ctx.state,
      content,
      apply: false
    })
    expect(report.action).toBe('resume-append')
    expect(report.resumeFrom).toBe(100)
    expect(ctx.client.__calls.append).toBe(2)

    const applied = await recoverSync({
      client: ctx.client,
      mode: 'mock',
      article: ctx.article,
      journal: ctx.journal,
      state: ctx.state,
      content,
      apply: true,
      confirmId: ctx.article.frontmatter.id
    })
    expect(applied.action).toBe('resumed')
    expect(ctx.client.__pages.size).toBe(1)
    expect(ctx.client.__calls.create).toBe(1)
    expect(ctx.client.__calls.append).toBe(3)
    expect(pageOf(ctx, entry.pageId).children).toHaveLength(150)
    expect(ctx.state.get(ctx.article.frontmatter.id).baseHash).toBe(
      ctx.article.hash
    )
    expect(new JournalStore(ctx.journalFile).load().get(
      ctx.article.frontmatter.id
    ).status).toBe('success')
  })

  test('mock client 每次调用重建：recovery 不伪造远端持久状态', async () => {
    const ctx = context()
    await runSync(syncOptions(ctx))
    const freshClient = createNotionMockClient({
      databaseId: DB_ID,
      schema: SCHEMA_ALLOWLIST
    })
    const report = await recoverSync({
      client: freshClient,
      mode: 'mock',
      article: ctx.article,
      journal: ctx.journal,
      state: ctx.state,
      apply: false
    })
    expect(report.action).toBe('manual')
    expect(report.remote).toBe('unavailable')
    expect(report.notes.join('\n')).toContain('每次调用都会重建')
    expect(freshClient.__calls.create).toBe(0)
    expect(freshClient.__calls.append).toBe(0)
  })

  test('verified journal + state 缺失：recovery --apply 只登记 state，不写远端', async () => {    const ctx = context()
    const created = await runSync(syncOptions(ctx))
    const stateFile = path.join(ctx.temp, 'state-missing.json')
    const emptyState = new StateStore(stateFile).load()
    const before = ctx.client.__calls.append + ctx.client.__calls.delete

    const applied = await recoverSync({
      client: ctx.client,
      mode: 'mock',
      article: ctx.article,
      journal: ctx.journal,
      state: emptyState,
      apply: true,
      confirmId: ctx.article.frontmatter.id
    })
    expect(applied.action).toBe('finalized')
    expect(emptyState.get(ctx.article.frontmatter.id).pageId).toBe(
      created.pageId
    )
    expect(ctx.client.__calls.append + ctx.client.__calls.delete).toBe(before)
  })

  test('更新事务在 append 前中断：recovery --apply 只回滚 journal，随后可重新 sync', async () => {
    const ctx = context()
    const created = await runSync(syncOptions(ctx))
    const remote = await readBlockTree(ctx.client, created.pageId)
    const entry = ctx.journal.get(ctx.article.frontmatter.id)
    const remoteIds = remote.map(block => block.id)
    ctx.journal.set(ctx.article.frontmatter.id, {
      ...entry,
      operation: 'update',
      status: 'update-prepared',
      targetHash: '0'.repeat(64),
      remoteHash: created.remoteHash,
      oldSnapshot: remote,
      oldManagedBlockIds: remoteIds,
      managedBlockIds: remoteIds,
      batches: [],
      newBatchHashes: [],
      totalBatches: 0,
      currentBatch: 0,
      archivedBlockIds: [],
      error: null
    })
    ctx.journal.save()

    const updatedArticle = rewriteArticle(ctx, BODY_NEW)
    await expect(
      runSync(syncOptions(ctx, { article: updatedArticle }))
    ).rejects.toMatchObject({ code: 'sync.journal-incomplete' })
    const callsBefore = { ...ctx.client.__calls }

    const report = await recoverSync({
      client: ctx.client,
      mode: 'mock',
      article: ctx.article,
      journal: ctx.journal,
      state: ctx.state,
      content: await prepareContent({
        article: updatedArticle,
        parsed: ctx.parsed,
        mediaResolver
      }),
      apply: true,
      confirmId: ctx.article.frontmatter.id
    })
    expect(report.action).toBe('reset')
    expect(ctx.client.__calls.append).toBe(callsBefore.append)
    expect(ctx.client.__calls.delete).toBe(callsBefore.delete)
    expect(
      new JournalStore(ctx.journalFile).load().get(ctx.article.frontmatter.id)
        .status
    ).toBe('success')

    const updated = await runSync(syncOptions(ctx, { article: updatedArticle }))
    expect(updated.kind).toBe('updated')
  })
})

describe('更新绑定与恢复归属防护', () => {
  async function replaceTopLevelBlocksWithSameContent(ctx, pageId) {
    const container = ctx.client.__containers.get(pageId)
    const inputs = container.map(block => {
      const copy = JSON.parse(JSON.stringify(block))
      delete copy.id
      delete copy.created_time
      delete copy.last_edited_time
      delete copy.archived
      delete copy.has_children
      return copy
    })
    for (const block of [...container]) {
      await ctx.client.blocks.delete({ block_id: block.id })
    }
    await ctx.client.blocks.children.append({
      block_id: pageId,
      children: inputs
    })
  }

  function loseState(ctx) {
    return new StateStore(path.join(ctx.temp, 'state-lost.json')).load()
  }

  async function replaceBlocksWithSameContent(ctx, pageId, count) {
    const container = ctx.client.__containers.get(pageId)
    const targets = container.slice(0, count)
    const inputs = targets.map(block => {
      const copy = JSON.parse(JSON.stringify(block))
      delete copy.id
      delete copy.created_time
      delete copy.last_edited_time
      delete copy.archived
      delete copy.has_children
      return copy
    })
    for (const block of targets) {
      await ctx.client.blocks.delete({ block_id: block.id })
    }
    await ctx.client.blocks.children.append({
      block_id: pageId,
      children: inputs
    })
  }

  function reorderTopLevelBlocks(ctx, pageId) {
    const container = ctx.client.__containers.get(pageId)
    container.push(container.shift())
  }

  async function startPartialCreate(ctx) {
    ctx.client = createNotionMockClient({
      databaseId: DB_ID,
      schema: SCHEMA_ALLOWLIST,
      failAppendAt: 2,
      failAppendError: mockError(null, 'socket hang up', 'ECONNRESET')
    })
    await expect(runSync(syncOptions(ctx))).rejects.toMatchObject({
      code: 'sync.uncertain-append'
    })
    const sourceId = ctx.article.frontmatter.id
    const entry = new JournalStore(ctx.journalFile).load().get(sourceId)
    expect(entry.status).toBe('needs-recovery')
    expect(entry.batches.find(batch => batch.index === 0).status).toBe(
      'appended'
    )
    return { sourceId, entry }
  }

  test('C1: 远端 parent 缺失/null 时 update 在任何 mutation 前拒绝', async () => {
    const ctx = context({ body: '## 旧小节\n\n旧正文。\n' })
    const created = await runSync(syncOptions(ctx))
    const updatedArticle = rewriteArticle(ctx, '## 新小节\n\n新正文。\n')
    ctx.client.__pages.get(created.pageId).parent = null
    const before = { ...ctx.client.__calls }

    await expect(
      runSync(syncOptions(ctx, { article: updatedArticle }))
    ).rejects.toMatchObject({ code: 'sync.remote-parent-missing' })
    expect(ctx.client.__calls.append).toBe(before.append)
    expect(ctx.client.__calls.delete).toBe(before.delete)
    expect(ctx.state.get(updatedArticle.frontmatter.id).baseHash).toBe(
      ctx.article.hash
    )
  })

  test('C1: 远端 parent 指向其他 database 时 update 拒绝', async () => {
    const ctx = context({ body: '## 旧小节\n\n旧正文。\n' })
    const created = await runSync(syncOptions(ctx))
    const updatedArticle = rewriteArticle(ctx, '## 新小节\n\n新正文。\n')
    ctx.client.__pages.get(created.pageId).parent = {
      type: 'database_id',
      database_id: '00000000-0000-0000-0000-000000000001'
    }
    const before = { ...ctx.client.__calls }

    await expect(
      runSync(syncOptions(ctx, { article: updatedArticle }))
    ).rejects.toMatchObject({ code: 'sync.remote-parent-mismatch' })
    expect(ctx.client.__calls.append).toBe(before.append)
    expect(ctx.client.__calls.delete).toBe(before.delete)
    expect(ctx.state.get(updatedArticle.frontmatter.id).baseHash).toBe(
      ctx.article.hash
    )
  })

  test('C2: 同文案换成其他 block ID 时 recovery 不得 finalize', async () => {
    const ctx = context({ body: '## 标题\n\n正文。\n' })
    const created = await runSync(syncOptions(ctx))
    const beforeTree = await readBlockTree(ctx.client, created.pageId)
    await replaceTopLevelBlocksWithSameContent(ctx, created.pageId)
    const afterTree = await readBlockTree(ctx.client, created.pageId)
    expect(hashBlockTree(afterTree)).toBe(hashBlockTree(beforeTree))
    expect(afterTree.map(block => block.id)).not.toEqual(
      beforeTree.map(block => block.id)
    )

    const lost = loseState(ctx)
    const report = await recoverSync({
      client: ctx.client,
      mode: 'mock',
      article: ctx.article,
      journal: ctx.journal,
      state: lost,
      apply: true,
      confirmId: ctx.article.frontmatter.id
    })
    expect(report.action).toBe('manual')
    expect(report.remoteHash).toBe(created.remoteHash)
    expect(lost.get(ctx.article.frontmatter.id)).toBeNull()
    expect(
      new JournalStore(ctx.journalFile).load().get(ctx.article.frontmatter.id)
        .status
    ).toBe('success')
  })

  test('C2: 更新完成后块 ID 被替换，recovery 不得 finalize', async () => {
    const ctx = context({ body: '## 旧小节\n\n旧正文。\n' })
    await runSync(syncOptions(ctx))
    const updatedArticle = rewriteArticle(ctx, '## 新小节\n\n新正文。\n')
    const updated = await runSync(
      syncOptions(ctx, { article: updatedArticle })
    )
    const beforeTree = await readBlockTree(ctx.client, updated.pageId)
    await replaceTopLevelBlocksWithSameContent(ctx, updated.pageId)
    const afterTree = await readBlockTree(ctx.client, updated.pageId)
    expect(hashBlockTree(afterTree)).toBe(hashBlockTree(beforeTree))

    const lost = loseState(ctx)
    const report = await recoverSync({
      client: ctx.client,
      mode: 'mock',
      article: updatedArticle,
      journal: ctx.journal,
      state: lost,
      apply: true,
      confirmId: updatedArticle.frontmatter.id
    })
    expect(report.action).toBe('manual')
    expect(lost.get(updatedArticle.frontmatter.id)).toBeNull()
  })

  test('C2: 换库或 parent 缺失时 recovery 不得 finalize/append', async () => {
    const ctx = context({ body: '## 标题\n\n正文。\n' })
    const created = await runSync(syncOptions(ctx))
    const page = ctx.client.__pages.get(created.pageId)
    const lost = loseState(ctx)

    page.parent = {
      type: 'database_id',
      database_id: '00000000-0000-0000-0000-000000000001'
    }
    const before = { ...ctx.client.__calls }
    const moved = await recoverSync({
      client: ctx.client,
      mode: 'mock',
      article: ctx.article,
      journal: ctx.journal,
      state: lost,
      apply: true,
      confirmId: ctx.article.frontmatter.id
    })
    expect(moved.action).toBe('manual')
    expect(moved.remote).toBe('parent-mismatch')
    expect(ctx.client.__calls.append).toBe(before.append)
    expect(ctx.client.__calls.delete).toBe(before.delete)
    expect(lost.get(ctx.article.frontmatter.id)).toBeNull()

    page.parent = null
    const missing = await recoverSync({
      client: ctx.client,
      mode: 'mock',
      article: ctx.article,
      journal: ctx.journal,
      state: lost,
      apply: true,
      confirmId: ctx.article.frontmatter.id
    })
    expect(missing.action).toBe('manual')
    expect(missing.remote).toBe('parent-missing')
    expect(lost.get(ctx.article.frontmatter.id)).toBeNull()
  })

  test('C2b: create 恢复推进前校验已确认前缀有序 ID；同文案换 ID → manual 且零 mutation', async () => {
    const ctx = context({
      body: Array.from({ length: 150 }, (_, index) => `恢复段落 ${index}`).join(
        '\n\n'
      )
    })
    const { sourceId, entry } = await startPartialCreate(ctx)
    const confirmed = entry.batches.find(batch => batch.index === 0)
    expect(confirmed.ids).toHaveLength(100)

    await replaceBlocksWithSameContent(ctx, entry.pageId, confirmed.ids.length)
    const afterReplace = { ...ctx.client.__calls }
    const journalBefore = fs.readFileSync(ctx.journalFile, 'utf8')
    const content = await prepareContent({
      article: ctx.article,
      parsed: ctx.parsed,
      mediaResolver
    })

    const report = await recoverSync({
      client: ctx.client,
      mode: 'mock',
      article: ctx.article,
      journal: ctx.journal,
      state: ctx.state,
      content,
      apply: true,
      confirmId: sourceId
    })
    expect(report.action).toBe('manual')
    expect(ctx.client.__calls.append).toBe(afterReplace.append)
    expect(ctx.client.__calls.delete).toBe(afterReplace.delete)
    expect(pageOf(ctx, entry.pageId).children).toHaveLength(
      confirmed.ids.length
    )
    expect(fs.readFileSync(ctx.journalFile, 'utf8')).toBe(journalBefore)
    expect(ctx.state.get(sourceId)).toBeNull()
  })

  test('C2b: create 恢复中存在 journal 未确认的额外块 → manual 且零 mutation', async () => {
    const ctx = context({
      body: Array.from({ length: 150 }, (_, index) => `恢复段落 ${index}`).join(
        '\n\n'
      )
    })
    const { sourceId, entry } = await startPartialCreate(ctx)
    const confirmed = entry.batches.find(batch => batch.index === 0)
    const planned = await prepareContent({
      article: ctx.article,
      parsed: ctx.parsed,
      mediaResolver
    })
    const unconfirmedBlock = planned.chunks[1][0]
    await ctx.client.blocks.children.append({
      block_id: entry.pageId,
      children: [unconfirmedBlock]
    })
    const before = { ...ctx.client.__calls }
    const journalBefore = fs.readFileSync(ctx.journalFile, 'utf8')
    const remoteCount = pageOf(ctx, entry.pageId).children.length

    const report = await recoverSync({
      client: ctx.client,
      mode: 'mock',
      article: ctx.article,
      journal: ctx.journal,
      state: ctx.state,
      content: planned,
      apply: true,
      confirmId: sourceId
    })

    expect(confirmed.ids).toHaveLength(100)
    expect(report.action).toBe('manual')
    expect(ctx.client.__calls.append).toBe(before.append)
    expect(ctx.client.__calls.delete).toBe(before.delete)
    expect(pageOf(ctx, entry.pageId).children).toHaveLength(remoteCount)
    expect(fs.readFileSync(ctx.journalFile, 'utf8')).toBe(journalBefore)
    expect(ctx.state.get(sourceId)).toBeNull()
  })

  test('C2b: create 恢复中已确认前缀被重排 → manual 且零 mutation', async () => {
    const ctx = context({
      body: Array.from({ length: 150 }, (_, index) => `恢复段落 ${index}`).join(
        '\n\n'
      )
    })
    const { sourceId, entry } = await startPartialCreate(ctx)
    reorderTopLevelBlocks(ctx, entry.pageId)
    const before = { ...ctx.client.__calls }
    const journalBefore = fs.readFileSync(ctx.journalFile, 'utf8')
    const content = await prepareContent({
      article: ctx.article,
      parsed: ctx.parsed,
      mediaResolver
    })

    const report = await recoverSync({
      client: ctx.client,
      mode: 'mock',
      article: ctx.article,
      journal: ctx.journal,
      state: ctx.state,
      content,
      apply: true,
      confirmId: sourceId
    })
    expect(report.action).toBe('manual')
    expect(ctx.client.__calls.append).toBe(before.append)
    expect(ctx.client.__calls.delete).toBe(before.delete)
    expect(fs.readFileSync(ctx.journalFile, 'utf8')).toBe(journalBefore)
    expect(ctx.state.get(sourceId)).toBeNull()
  })

  test('C2b: update-prepared reset 前校验旧托管块有序 ID；同文案换 ID → manual、journal/state 不变', async () => {
    const ctx = context({ body: '## 旧小节\n\n旧正文。\n' })
    const created = await runSync(syncOptions(ctx))
    const remote = await readBlockTree(ctx.client, created.pageId)
    const sourceId = ctx.article.frontmatter.id
    const remoteIds = remote.map(block => block.id)
    const entry = ctx.journal.get(sourceId)
    ctx.journal.set(sourceId, {
      ...entry,
      operation: 'update',
      status: 'update-prepared',
      targetHash: '0'.repeat(64),
      remoteHash: created.remoteHash,
      oldSnapshot: remote,
      oldManagedBlockIds: remoteIds,
      managedBlockIds: remoteIds,
      batches: [],
      newBatchHashes: [],
      totalBatches: 0,
      currentBatch: 0,
      archivedBlockIds: [],
      error: null
    })
    ctx.journal.save()
    const updatedArticle = rewriteArticle(ctx, BODY_NEW)
    const journalBefore = fs.readFileSync(ctx.journalFile, 'utf8')
    const stateBaseHash = ctx.state.get(sourceId).baseHash

    await replaceTopLevelBlocksWithSameContent(ctx, created.pageId)
    const before = { ...ctx.client.__calls }
    const report = await recoverSync({
      client: ctx.client,
      mode: 'mock',
      article: ctx.article,
      journal: ctx.journal,
      state: ctx.state,
      content: await prepareContent({
        article: updatedArticle,
        parsed: parseMarkdown(updatedArticle.body, {
          bodyStartLine: updatedArticle.bodyStartLine
        }),
        mediaResolver
      }),
      apply: true,
      confirmId: sourceId
    })
    expect(report.action).toBe('manual')
    expect(ctx.client.__calls.append).toBe(before.append)
    expect(ctx.client.__calls.delete).toBe(before.delete)
    expect(fs.readFileSync(ctx.journalFile, 'utf8')).toBe(journalBefore)
    expect(ctx.state.get(sourceId).baseHash).toBe(stateBaseHash)
  })

  test('C2b: update-prepared reset 中旧块被重排 → manual、journal/state 不变', async () => {
    const ctx = context({ body: '## 旧小节\n\n旧正文。\n' })
    const created = await runSync(syncOptions(ctx))
    const remote = await readBlockTree(ctx.client, created.pageId)
    const sourceId = ctx.article.frontmatter.id
    const remoteIds = remote.map(block => block.id)
    const entry = ctx.journal.get(sourceId)
    ctx.journal.set(sourceId, {
      ...entry,
      operation: 'update',
      status: 'update-prepared',
      targetHash: '0'.repeat(64),
      remoteHash: created.remoteHash,
      oldSnapshot: remote,
      oldManagedBlockIds: remoteIds,
      managedBlockIds: remoteIds,
      batches: [],
      newBatchHashes: [],
      totalBatches: 0,
      currentBatch: 0,
      archivedBlockIds: [],
      error: null
    })
    ctx.journal.save()
    const updatedArticle = rewriteArticle(ctx, BODY_NEW)
    const journalBefore = fs.readFileSync(ctx.journalFile, 'utf8')
    const stateBaseHash = ctx.state.get(sourceId).baseHash

    reorderTopLevelBlocks(ctx, created.pageId)
    const before = { ...ctx.client.__calls }
    const report = await recoverSync({
      client: ctx.client,
      mode: 'mock',
      article: ctx.article,
      journal: ctx.journal,
      state: ctx.state,
      content: await prepareContent({
        article: updatedArticle,
        parsed: parseMarkdown(updatedArticle.body, {
          bodyStartLine: updatedArticle.bodyStartLine
        }),
        mediaResolver
      }),
      apply: true,
      confirmId: sourceId
    })
    expect(report.action).toBe('manual')
    expect(ctx.client.__calls.append).toBe(before.append)
    expect(ctx.client.__calls.delete).toBe(before.delete)
    expect(fs.readFileSync(ctx.journalFile, 'utf8')).toBe(journalBefore)
    expect(ctx.state.get(sourceId).baseHash).toBe(stateBaseHash)
  })
})

describe('live client 工厂门禁', () => {
  test('非 live 模式/缺 token 时在 require SDK 之前阻断', () => {
    const requireFn = jest.fn()
    try {
      createLiveClient({
        mode: 'mock',
        databaseId: DB_ID,
        env: { NOTION_PUBLISH_TOKEN: 'secret_x' },
        requireFn
      })
      throw new Error('should have thrown')
    } catch (error) {
      expect(error.code).toBe('live.mode-required')
    }
    expect(requireFn).not.toHaveBeenCalled()

    try {
      createLiveClient({
        mode: 'live',
        databaseId: DB_ID,
        env: {},
        requireFn
      })
      throw new Error('should have thrown')
    } catch (error) {
      expect(error.code).toBe('live.token-missing')
    }
    expect(requireFn).not.toHaveBeenCalled()
  })

  test('live + database + token 才惰性实例化，且只传 auth', () => {
    let received = null
    class FakeClient {
      constructor(options) {
        received = options
      }
    }
    const client = createLiveClient({
      mode: 'live',
      databaseId: DB_ID,
      env: { NOTION_PUBLISH_TOKEN: 'secret_publish_token' },
      requireFn: () => ({ Client: FakeClient })
    })
    expect(client).toBeInstanceOf(FakeClient)
    expect(received).toEqual({ auth: 'secret_publish_token' })
  })
})

describe('CLI preflight / sync / recovery', () => {
  async function cli(argv, hooks = {}) {
    const captured = collectOutput()
    const result = await runCli(argv, captured.io, hooks)
    return { ...result, out: captured.out(), err: captured.err() }
  }

  test('preflight --mock 读取注入 schema，并明确 remoteVerified=false', async () => {
    const ctx = context()
    const schemaFile = writeJson(ctx.temp, 'schema.json', SCHEMA_ALLOWLIST)
    const result = await cli([
      'preflight',
      ctx.dir,
      '--state',
      ctx.stateFile,
      '--journal',
      ctx.journalFile,
      '--schema',
      schemaFile,
      '--mock',
      '--json'
    ])
    expect(result.exitCode).toBe(0)
    expect(result.report.preflight.ok).toBe(true)
    expect(result.report.preflight.remoteVerified).toBe(false)
    expect(result.report.preflight.claimedBy).toBe('user')
    expect(result.report.preflight.source).toBe('mock')
  })

  test('sync --mock 默认 dry-run；媒体未解析时 fail closed 不 create', async () => {
    const ctx = context()
    const schemaFile = writeJson(ctx.temp, 'schema.json', SCHEMA_ALLOWLIST)
    const result = await cli([
      'sync',
      ctx.dir,
      '--state',
      ctx.stateFile,
      '--journal',
      ctx.journalFile,
      '--schema',
      schemaFile,
      '--mock',
      '--json'
    ])
    expect(result.exitCode).toBe(2)
    expect(result.report.sync.blocked).toBe('sync.media-blocked')
    expect(fs.existsSync(ctx.journalFile)).toBe(false)
    expect(fs.existsSync(ctx.stateFile)).toBe(false)
  })

  test('recovery 无 journal 时只读返回 none', async () => {
    const ctx = context()
    const result = await cli([
      'recovery',
      ctx.dir,
      '--state',
      ctx.stateFile,
      '--journal',
      ctx.journalFile,
      '--mock',
      '--json'
    ])
    expect(result.exitCode).toBe(0)
    expect(result.report.recovery.status).toBe('none')
    expect(fs.existsSync(ctx.journalFile)).toBe(false)
  })

  test('sync --write --mock 走完整事务并落盘 state/journal；再次执行 noop', async () => {
    const ctx = context({ body: '## 小节\n\n正文段落。\n' })
    const schemaFile = writeJson(ctx.temp, 'schema.json', SCHEMA_ALLOWLIST)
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
    const first = await cli(argv, { mediaResolver })
    expect(first.exitCode).toBe(0)
    expect(first.report.sync.kind).toBe('created')
    expect(first.report.sync.journalStatus).toBe('success')

    const mockStateFile = ctx.stateFile.replace(/\.json$/, '.mock.json')
    const mockJournalFile = ctx.journalFile.replace(/\.json$/, '.mock.json')
    const state = new StateStore(mockStateFile).load()
    const entry = state.get(ctx.article.frontmatter.id)
    expect(entry.pageId).toBe(first.report.sync.pageId)
    expect(entry.databaseId).toBe(DB_ID)
    expect(entry.remoteHash).toBe(first.report.sync.remoteHash)
    // Finding1: CLI sync 写出的新 state/journal 记录必须带来源文章的一级相对目录名，
    // 否则下一次 runOnce 会把它误判为 legacy 缺 dir 旧登记而永久阻断新稿。
    expect(entry.dir).toBe(path.basename(ctx.dir))
    const journal = new JournalStore(mockJournalFile).load()
    expect(journal.get(ctx.article.frontmatter.id).status).toBe('success')
    expect(journal.get(ctx.article.frontmatter.id).dir).toBe(path.basename(ctx.dir))

    const second = await cli(argv, { mediaResolver })
    expect(second.exitCode).toBe(0)
    expect(second.report.sync.kind).toBe('noop')
  })
})
