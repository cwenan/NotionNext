'use strict'

const fs = require('fs')
const path = require('path')
const {
  StateStore,
  StateError,
  validateState,
  findStateConflicts,
  validateEntryAgainstArticle,
  defaultStatePath,
  mockStatePath,
  STATE_VERSION
} = require('../lib/state')
const {
  planSync,
  runMockPush,
  createPageWithRecovery,
  updatePageWithRecovery,
  appendBlocksWithRecovery,
  writeNotImplemented,
  buildRevalidatePlan,
  isUncertainError,
  PushBlockedError
} = require('../lib/push')
const { createInMemoryClient } = require('../lib/mock-client')
const { resolveMapping } = require('../lib/mapping')
const { buildPropertyPayload } = require('../lib/payload')
const { loadArticle } = require('../lib/article')
const { parseMarkdown } = require('../lib/markdown')
const {
  makeArticle,
  makeTempDir,
  cleanup,
  SCHEMA_ALLOWLIST
} = require('../test-utils/fixtures')

afterEach(cleanup)

const HASH_A = 'a'.repeat(64)
const HASH_B = 'b'.repeat(64)

function emptyStore() {
  const dir = makeTempDir()
  return new StateStore(path.join(dir, 'state.json'))
}

function seededStore(entries) {
  const store = emptyStore()
  store.state = { version: STATE_VERSION, articles: entries }
  return store
}

describe('本地同步状态', () => {
  test('缺失状态文件视为空状态（不报错）', () => {
    const store = emptyStore()
    store.load()
    expect(store.exists).toBe(false)
    expect(store.state.articles).toEqual({})
    expect(defaultStatePath()).toContain('publish-articles')
  })

  test('upsert / save / load 往返，原子写入不残留临时文件', () => {
    const store = emptyStore()
    store.load()
    store.upsert({
      id: 'src-1',
      pageId: 'page-1',
      baseHash: HASH_A,
      slug: 's1'
    })
    store.save()

    const files = fs.readdirSync(path.dirname(store.filePath))
    expect(files).toEqual(['state.json'])
    const content = fs.readFileSync(store.filePath, 'utf8')
    expect(content).not.toMatch(/secret_|Bearer|NOTION_PUBLISH_TOKEN/)

    const reloaded = new StateStore(store.filePath).load()
    expect(reloaded.get('src-1')).toMatchObject({
      pageId: 'page-1',
      baseHash: HASH_A,
      slug: 's1'
    })
  })

  test('状态文件校验 fail closed', () => {
    expect(() => validateState({ version: 99, articles: {} })).toThrow(
      StateError
    )
    expect(() =>
      validateState({
        version: STATE_VERSION,
        articles: {
          a: { pageId: 'p', baseHash: HASH_A, extra: 'x' }
        }
      })
    ).toThrow(/未知字段/)
    expect(() =>
      validateState({
        version: STATE_VERSION,
        articles: { a: { pageId: 'p', baseHash: 'not-a-hash' } }
      })
    ).toThrow(/sha256/)
    expect(() =>
      validateState({
        version: STATE_VERSION,
        articles: { a: { pageId: 'p', baseHash: HASH_A, slug: 'secret_abc' } }
      })
    ).toThrow(/凭据/)
  })

  test('非法 JSON 状态文件报错', () => {
    const dir = makeTempDir()
    const file = path.join(dir, 'state.json')
    fs.writeFileSync(file, '{oops', 'utf8')
    expect(() => new StateStore(file).load()).toThrow(StateError)
    expect(() => new StateStore(file).load()).toThrow(/合法 JSON/)
  })

  test('原子保存 rename 失败时保留旧文件并清理临时文件', () => {
    const store = emptyStore().load()
    store.upsert({ id: 'src-1', pageId: 'page-1', baseHash: HASH_A, slug: 's1' })
    store.save()
    const original = fs.readFileSync(store.filePath, 'utf8')

    store.upsert({ id: 'src-2', pageId: 'page-2', baseHash: HASH_B, slug: 's2' })
    const renameSpy = jest.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' })
    })
    try {
      expect(() => store.save()).toThrow(StateError)
      // 旧状态必须完整保留，不能被删除
      expect(fs.readFileSync(store.filePath, 'utf8')).toBe(original)
      const files = fs.readdirSync(path.dirname(store.filePath))
      expect(files).toEqual(['state.json'])
      expect(files.filter(name => name.endsWith('.tmp'))).toEqual([])
    } finally {
      renameSpy.mockRestore()
    }
  })

  test('mock 状态使用隔离路径，不覆盖真实状态文件', () => {
    const base = path.join(makeTempDir(), 'state.json')
    const mock = mockStatePath(base)
    expect(mock).not.toBe(base)
    expect(mock.endsWith('state.mock.json')).toBe(true)
  })

  test('page id 重复、slug 冲突、slug 变更都阻断', () => {
    const store = seededStore({
      a: { pageId: 'page-1', baseHash: HASH_A, slug: 's-a' },
      b: { pageId: 'page-1', baseHash: HASH_B, slug: 's-b' }
    })
    const article = loadArticle(makeArticle().dir)
    const conflicts = findStateConflicts(store, article)
    expect(conflicts.map(item => item.code)).toContain(
      'state.page-id-duplicate'
    )

    const conflictArticle = loadArticle(
      makeArticle({ frontmatter: { id: 'c', slug: 's-a' } }).dir
    )
    const slugConflicts = findStateConflicts(store, conflictArticle)
    expect(slugConflicts.map(item => item.code)).toContain(
      'state.slug-conflict'
    )

    const changed = seededStore({
      'article-20261129-001': {
        pageId: 'page-2',
        baseHash: HASH_A,
        slug: 'old-slug'
      }
    })
    const changedDiagnostics = validateEntryAgainstArticle(
      changed,
      loadArticle(makeArticle().dir)
    )
    expect(changedDiagnostics.map(item => item.code)).toContain(
      'state.slug-changed'
    )
  })
})

describe('push 计划与幂等编排（mock client）', () => {
  function articleAndPayload(options = {}) {
    const article = loadArticle(makeArticle(options).dir)
    const { mapping, values } = resolveMapping()
    const payload = buildPropertyPayload(article, {
      mapping,
      values,
      schema: options.schema || SCHEMA_ALLOWLIST
    })
    return { article, payload }
  }

  test('new / update / noop 由本地状态与 hash 决定', () => {
    const { article, payload } = articleAndPayload()
    const store = emptyStore().load()
    expect(planSync({ article, payload, store }).kind).toBe('new')

    store.upsert({
      id: article.frontmatter.id,
      pageId: 'page-1',
      baseHash: article.hash,
      slug: article.frontmatter.slug
    })
    expect(planSync({ article, payload, store }).kind).toBe('noop')

    store.upsert({
      id: article.frontmatter.id,
      pageId: 'page-1',
      baseHash: HASH_A,
      slug: article.frontmatter.slug
    })
    const updatePlan = planSync({ article, payload, store })
    expect(updatePlan.kind).toBe('update')
    expect(updatePlan.pageId).toBe('page-1')
  })

  test('slug 已登记在其他 source id 下时 blocked，不按 slug 覆盖', () => {
    const { article, payload } = articleAndPayload()
    const store = seededStore({
      other: {
        pageId: 'page-x',
        baseHash: HASH_A,
        slug: article.frontmatter.slug
      }
    })
    const plan = planSync({ article, payload, store })
    expect(plan.kind).toBe('blocked')
    expect(plan.diagnostics.map(item => item.code)).toContain(
      'push.slug-conflict'
    )
  })

  test('schema 已提供但 payload 未通过 allowlist 时 blocked', () => {
    const article = loadArticle(
      makeArticle({ frontmatter: { category: '不存在的分类' } }).dir
    )
    const { mapping, values } = resolveMapping()
    const payload = buildPropertyPayload(article, {
      mapping,
      values,
      schema: SCHEMA_ALLOWLIST
    })
    const store = emptyStore().load()
    const plan = planSync({ article, payload, store, schemaProvided: true })
    expect(plan.kind).toBe('blocked')
    expect(payload.verified).toBe(false)
  })

  test('本地校验有 error 时 blocked', () => {
    const article = loadArticle(
      makeArticle({ frontmatter: { status: 'weird' } }).dir
    )
    const { mapping, values } = resolveMapping()
    const payload = buildPropertyPayload(article, {
      mapping,
      values,
      schema: SCHEMA_ALLOWLIST
    })
    const store = emptyStore().load()
    expect(planSync({ article, payload, store }).kind).toBe('blocked')
  })

  test('B2: mock 正文完整保留表格/代码语言/to_do.checked，不静默有损', async () => {
    const { article, payload } = articleAndPayload()
    const body = [
      '| 列A | 列B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '',
      '```js',
      'const a = 1',
      '```',
      '',
      '- [x] 已完成的待办',
      ''
    ].join('\n')
    const parsed = parseMarkdown(body)
    const store = emptyStore().load()
    const client = createInMemoryClient()
    const result = await runMockPush({
      client,
      plan: { kind: 'new', pageId: null },
      payload: { properties: payload.properties, blocks: parsed.blocks },
      article,
      store,
      persistState: false
    })
    const stored = client.__pages.get(result.pageId).children

    const table = stored.find(block => block.type === 'table')
    expect(table).toBeTruthy()
    expect(table.table_width).toBe(2)
    expect(table.has_column_header).toBe(true)
    expect(table.rows).toEqual([
      ['列A', '列B'],
      ['1', '2']
    ])

    const code = stored.find(block => block.type === 'code')
    expect(code).toBeTruthy()
    expect(code.language).toBe('js')
    expect(code.rich_text[0].text.content).toBe('const a = 1')

    const todo = stored.find(block => block.type === 'to_do')
    expect(todo).toBeTruthy()
    expect(todo.checked).toBe(true)

    // 源行号仅用于诊断，不属于 Notion 内容，不应进入 mock 正文
    expect(table.line).toBeUndefined()
    expect(code.line).toBeUndefined()
  })

  test('new 写入：首 100 块 + 回查式 append 剩余块，并登记状态', async () => {
    const { article, payload } = articleAndPayload()
    const store = emptyStore().load()
    const client = createInMemoryClient()
    const blocks = Array.from({ length: 150 }, (_, index) => ({
      type: 'paragraph',
      rich_text: [{ type: 'text', text: { content: `段落 ${index}` } }]
    }))
    const result = await runMockPush({
      client,
      plan: { kind: 'new', pageId: null },
      payload: { properties: payload.properties, blocks },
      article,
      store,
      persistState: false
    })
    expect(result.kind).toBe('new')
    expect(result.appended).toBe(50)
    const page = client.__pages.get(result.pageId)
    expect(page.children).toHaveLength(150)
    expect(store.get(article.frontmatter.id)).toMatchObject({
      pageId: result.pageId,
      baseHash: article.hash
    })
  })

  test('new 之前校验不允许：无 schema 时不写入', () => {
    const article = loadArticle(makeArticle().dir)
    const { mapping, values } = resolveMapping()
    const payload = buildPropertyPayload(article, { mapping, values })
    expect(() =>
      require('../lib/push').assertWriteAllowed({
        kind: 'new',
        payload,
        schemaProvided: false
      })
    ).toThrow(PushBlockedError)
  })

  test('create 结果不确定且无 page id：禁止盲目重试', async () => {
    const create = jest.fn(() => {
      const error = new Error('timeout')
      error.code = 'ETIMEDOUT'
      throw error
    })
    const client = { pages: { create } }
    await expect(
      createPageWithRecovery(client, { properties: {}, children: [] })
    ).rejects.toMatchObject({ code: 'push.uncertain-create' })
    expect(create).toHaveBeenCalledTimes(1)
  })

  test('update 不确定时用已知 page id 回查后重试一次', async () => {
    const update = jest
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('boom'), { status: 503 }))
      .mockResolvedValueOnce({ id: 'page-1' })
    const retrieve = jest.fn(() => ({ id: 'page-1', archived: false }))
    const client = { pages: { update, retrieve } }
    const result = await updatePageWithRecovery(client, {
      pageId: 'page-1',
      properties: {}
    })
    expect(result.retrieved).toBe(true)
    expect(update).toHaveBeenCalledTimes(2)
    expect(retrieve).toHaveBeenCalledWith({ page_id: 'page-1' })
  })

  test('A5: append 成功时不重试', async () => {
    const append = jest.fn(() => ({ results: [{}, {}] }))
    const client = { blocks: { children: { append, list: jest.fn() } } }
    const result = await appendBlocksWithRecovery(client, {
      pageId: 'page-1',
      children: [{ type: 'paragraph' }, { type: 'paragraph' }]
    })
    expect(result.attempts).toBe(1)
    expect(append).toHaveBeenCalledTimes(1)
    expect(client.blocks.children.list).not.toHaveBeenCalled()
  })

  test('A5: append 不确定时失败关闭，即使回查数量已满足也不宣布成功', async () => {
    const appended = []
    const append = jest.fn(({ children }) => {
      appended.push(...children)
      throw new Error('socket hang up')
    })
    const list = jest.fn(() => ({ results: appended.map(() => ({})) }))
    const client = { blocks: { children: { append, list } } }
    await expect(
      appendBlocksWithRecovery(client, {
        pageId: 'page-1',
        children: [{ type: 'paragraph' }, { type: 'paragraph' }]
      })
    ).rejects.toMatchObject({ code: 'push.uncertain-append' })
    expect(append).toHaveBeenCalledTimes(1)
    expect(appended).toHaveLength(2)
  })

  test('A5: 部分写入后 timeout 不重试整批（避免 [old,A,A,B]）', async () => {
    const appended = []
    const append = jest.fn(({ children }) => {
      appended.push(children[0])
      const error = new Error('timeout')
      error.code = 'ETIMEDOUT'
      throw error
    })
    const list = jest.fn(() => ({ results: [{}, {}] }))
    const client = { blocks: { children: { append, list } } }
    await expect(
      appendBlocksWithRecovery(client, {
        pageId: 'page-1',
        children: [
          { type: 'paragraph', id: 'A' },
          { type: 'paragraph', id: 'B' }
        ]
      })
    ).rejects.toMatchObject({ code: 'push.uncertain-append' })
    // 只尝试一次；不把 [A] 再补成 [A,A,B]
    expect(append).toHaveBeenCalledTimes(1)
    expect(appended).toHaveLength(1)
  })

  test('A5: 分页/并发导致数量相等也不能据此宣布成功', async () => {
    const append = jest.fn(() => {
      const error = new Error('timeout')
      error.code = 'ETIMEDOUT'
      throw error
    })
    // 回查看起来"数量刚好满足"，但并发场景下无法证明是本次写入
    const list = jest.fn(() => ({ results: [{}, {}] }))
    const client = { blocks: { children: { append, list } } }
    await expect(
      appendBlocksWithRecovery(client, {
        pageId: 'page-1',
        children: [{ type: 'paragraph' }, { type: 'paragraph' }]
      })
    ).rejects.toMatchObject({ code: 'push.uncertain-append' })
    expect(append).toHaveBeenCalledTimes(1)
  })

  test('A1: update 正文未实现时失败关闭，保留原 baseHash', async () => {
    const { article, payload } = articleAndPayload()
    const store = emptyStore().load()
    store.upsert({
      id: article.frontmatter.id,
      pageId: 'page-1',
      baseHash: HASH_A,
      slug: article.frontmatter.slug
    })
    const client = {
      pages: { update: jest.fn(), retrieve: jest.fn() }
    }
    await expect(
      runMockPush({
        client,
        plan: { kind: 'update', pageId: 'page-1' },
        payload: { properties: payload.properties, blocks: [] },
        article,
        store,
        persistState: false
      })
    ).rejects.toMatchObject({ code: 'push.body-update-unsupported' })
    // 未写正文，绝不能把整篇新 hash 记为已同步
    expect(store.get(article.frontmatter.id).baseHash).toBe(HASH_A)
    expect(client.pages.update).not.toHaveBeenCalled()
  })

  test('noop 不调用 client', async () => {
    const { article, payload } = articleAndPayload()
    const store = emptyStore().load()
    const client = {
      pages: {
        create: jest.fn(),
        update: jest.fn(),
        retrieve: jest.fn()
      },
      blocks: { children: { append: jest.fn(), list: jest.fn() } }
    }
    const result = await runMockPush({
      client,
      plan: { kind: 'noop', pageId: 'page-1' },
      payload: { properties: payload.properties, blocks: [] },
      article,
      store,
      persistState: false
    })
    expect(result.kind).toBe('noop')
    expect(client.pages.create).not.toHaveBeenCalled()
    expect(client.pages.update).not.toHaveBeenCalled()
  })

  test('真实写入未实现：writeNotImplemented 给出所需授权', () => {
    try {
      writeNotImplemented()
      throw new Error('should not reach')
    } catch (error) {
      expect(error).toBeInstanceOf(PushBlockedError)
      expect(error.code).toBe('push.write-not-implemented')
      expect(error.details.length).toBeGreaterThanOrEqual(4)
      expect(error.details.join('\n')).toContain('NOTION_PUBLISH_TOKEN')
    }
  })

  test('revalidate 只是人工可读计划，不声称已刷新', () => {
    const plan = buildRevalidatePlan({
      status: 'resolved',
      url: 'https://example.com/article/slug'
    })
    expect(plan.status).toBe('plan-only')
    expect(plan.paths).toContain('/article/slug')
    expect(plan.paths).toContain('/category')
    expect(plan.paths).toContain('/tag')
    expect(plan.paths).not.toContain('/categories')
    expect(plan.paths).not.toContain('/tags')
    expect(plan.note).toContain('网站没有被刷新')

    const unresolved = buildRevalidatePlan({
      status: 'unresolved',
      url: null
    })
    expect(unresolved.status).toBe('unresolved')
    expect(unresolved.paths).toEqual([])
  })

  test('isUncertainError 判定超时与 5xx', () => {
    expect(isUncertainError({ status: 503 })).toBe(true)
    expect(isUncertainError({ code: 'ETIMEDOUT' })).toBe(true)
    expect(isUncertainError(new Error('Request timeout'))).toBe(true)
    expect(isUncertainError({ status: 400 })).toBe(false)
  })
})
