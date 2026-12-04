'use strict'

/* eslint-disable @typescript-eslint/require-await -- 注入的 fake tagger/resolver 故意同步返回 */

const fs = require('fs')
const path = require('path')
const { QueueStore, acquireQueueLock, QueueError } = require('../lib/queue')
const { makeTempDir, cleanup, makeArticle, SCHEMA_ALLOWLIST } = require('../test-utils/fixtures')
const { runOnce } = require('../lib/auto-runner')
const { createNotionMockClient } = require('../lib/notion-mock-client')
const { JournalStore, mockJournalPath } = require('../lib/journal')
const { StateStore, mockStatePath } = require('../lib/state')

afterEach(cleanup)

const HASH = /^[a-f0-9]{64}$/
const PREVIEW = { siteUrl: 'https://example.com', postUrlPrefix: 'article' }

function mediaResolver(item) {
  const name = path.basename(String(item.src || item.path))
  return Promise.resolve({ url: `https://cdn.example.com/${item.kind}/${name}`, persistent: true, type: 'external' })
}

// 在 root 下建一篇文章，保留真实 fixtures 的 assets，用于走完整 sync/publish。
function prepareRoot({ tags = true, frontmatter = {} } = {}) {
  const root = makeTempDir()
  const article = makeArticle({ ...(tags ? {} : { removeFields: ['tags'] }), ...(Object.keys(frontmatter).length ? { frontmatter } : {}) })
  const target = path.join(root, 'one')
  fs.mkdirSync(target)
  fs.copyFileSync(article.articleFile, path.join(target, 'article.md'))
  fs.cpSync(path.join(article.dir, 'assets'), path.join(target, 'assets'), { recursive: true })
  return { root, article }
}

function countStatusMutations(client) {
  const state = { update: 0 }
  const realUpdate = client.pages.update.bind(client.pages)
  client.pages.update = async (args) => {
    state.update += 1
    return realUpdate(args)
  }
  return state
}

function tempFiles(dir) {
  return fs.readdirSync(dir).filter(name => name.includes('.tmp'))
}

// 本轮只需失败关闭：注入确定性 preflight 阻断，避免真实 create（不会产生任何远端 mutation）。
function blockPreflight(client) {
  client.databases.retrieve = async () => {
    throw Object.assign(new Error('tmp preflight block'), { code: 'tmp.preflight' })
  }
}

// 在不改动实现的前提下观察「实际 save 路径」是否捕获住落盘故障：spy fs.renameSync，
// 先执行真实 rename（磁盘已更新），再把同一个目标文件的一次性 EIO 抛给调用方。
// 注入点只看写到哪个文件 + 当时远端阶段，不读业务错误消息、不手动 guard.record。
function injectPostRenameEio(targetFile, stagePredicate) {
  const rename = fs.renameSync
  const state = { injected: false }
  state.spy = jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
    if (!state.injected && path.resolve(to) === path.resolve(targetFile) && stagePredicate(state)) {
      rename(from, to) // 真实落盘：目标文件已更新
      const error = new Error('EIO: injected post-rename persistence fault')
      error.code = 'EIO'
      state.injected = true
      throw error
    }
    return rename(from, to)
  })
  return state
}

function eio(meta) {
  return expect.objectContaining({ kind: expect.stringMatching(meta) })
}

function autoArgs({ root, work, schema, client, tagger }) {
  return {
    root,
    queueFile: path.join(work, 'q.json'),
    mode: 'mock',
    schemaAllowlist: schema,
    databaseId: schema.databaseId,
    stateFile: path.join(work, 'state.json'),
    journalFile: path.join(work, 'journal.json'),
    previewOptions: PREVIEW,
    mediaResolver,
    tagger,
    createClient: () => client
  }
}

describe('mock-only 单篇审核入口', () => {
  test('仅精确候选可写入；同轮其他稿零 mutation，复跑不重放', async () => {
    // 用独立 root 先跑出稳定的 prepared 快照，仅用于取得精确 hash；该 root 的发布不计入断言。
    const { root } = prepareRoot({ tags: true, frontmatter: { id: 'approved-id', slug: 'approved-slug' } })
    const second = makeArticle({ frontmatter: { id: 'other-id', slug: 'other-slug' } })
    fs.mkdirSync(path.join(root, 'two'))
    fs.copyFileSync(second.articleFile, path.join(root, 'two', 'article.md'))
    fs.cpSync(path.join(second.dir, 'assets'), path.join(root, 'two', 'assets'), { recursive: true })
    const schema = { ...SCHEMA_ALLOWLIST }
    const harvest = autoArgs({ root, work: makeTempDir(), schema, client: createNotionMockClient({ databaseId: schema.databaseId, schema }) })
    await runOnce(harvest) // 不稳定基线，零 mutation
    await runOnce(harvest) // 稳定 → ready，落 prepared 快照供取 hash
    const harvestQueue = new QueueStore(harvest.queueFile); harvestQueue.load()
    const cached = harvestQueue.data.cache.articles['approved-id']
    const approvedArticle = { dir: 'one', sourceId: 'approved-id', snapshotHash: cached.prepared.sourceHash, assetsHash: cached.assetsHash, contentHash: cached.prepared.hash }

    // 真正受测的隔离 root：同一内容建两份稿件（approve 目标 + 同轮旁支），独立 client/work。
    const onlyRoot = makeTempDir()
    fs.cpSync(path.join(root, 'one'), path.join(onlyRoot, 'one'), { recursive: true })
    fs.cpSync(path.join(root, 'two'), path.join(onlyRoot, 'two'), { recursive: true })
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const isolated = autoArgs({ root: onlyRoot, work: makeTempDir(), schema, client })
    // 先跑一次：只建立 pending 稳定性基线，零 mutation，绝不提前发布。
    await runOnce(isolated)
    expect(client.__calls.create).toBe(0)

    const before = { create: client.__calls.create, append: client.__calls.append, update: status.update }
    const published = await runOnce({ ...isolated, approvedArticle })
    expect(published.boundary.mockOnlyApproval).toEqual({ matched: true, writeAuthorization: false })
    // 只有被批准的候选发生 create/append；同轮旁支（other-id）零 mutation。
    expect(client.__calls.create).toBe(before.create + 1)
    expect(client.__calls.append).toBeGreaterThan(before.append)
    const disk = new QueueStore(isolated.queueFile); disk.load()
    expect(disk.data.entries['approved-id'].stage).toBe('published')
    expect(disk.data.entries['other-id'].stage).toBe('pending')
    expect(disk.data.entries['other-id'].pageId).toBeNull()

    // 重复运行不重放：任何远端 mutation 计数都不再增加。
    const after = { create: client.__calls.create, append: client.__calls.append, update: status.update }
    await runOnce({ ...isolated, approvedArticle })
    expect({ create: client.__calls.create, append: client.__calls.append, update: status.update }).toEqual(after)
  })

  test.each(['missing', 'mismatch'])('%s 审核输入不产生 client mutation', async kind => {
    const { root } = prepareRoot({ tags: true, frontmatter: { id: 'approved-id', slug: 'approved-slug' } })
    const work = makeTempDir(); const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema }); const status = countStatusMutations(client)
    const args = autoArgs({ root, work, schema, client })
    const before = { create: client.__calls.create, append: client.__calls.append, update: status.update }
    const approval = kind === 'missing' ? { dir: '../one', sourceId: 'approved-id', snapshotHash: 'a'.repeat(64), assetsHash: 'b'.repeat(64), contentHash: 'c'.repeat(64) } : { dir: 'one', sourceId: 'wrong-id', snapshotHash: 'a'.repeat(64), assetsHash: 'b'.repeat(64), contentHash: 'c'.repeat(64) }
    if (kind === 'missing') await expect(runOnce({ ...args, approvedArticle: approval })).rejects.toThrow('单篇 mock 审核输入无效')
    else {
      await runOnce(args)
      await runOnce({ ...args, approvedArticle: approval })
    }
    expect({ create: client.__calls.create, append: client.__calls.append, update: status.update }).toEqual(before)
  })

  test('同一 work 已提交 ready 缓存时，精确审核从缓存重建并只发布被批准项', async () => {
    // 同内容两篇：approved 目标 + 同轮旁支。先建立 pending 基线，再让第二轮 prepare 把
    // ready 缓存落盘、文章写意图落盘前中断：耐久状态为「缓存 ready + 队列仍 pending、
    // 无 run 意图」（run 意图在文章循环内才写，故这是真实可出现的窗口）。此状态下
    // retrySources 不含被批准项，单篇审核必须仍能从同一份已审核缓存重建 prepared。
    const { root } = prepareRoot({ tags: true, frontmatter: { id: 'approved-id', slug: 'approved-slug' } })
    const second = makeArticle({ frontmatter: { id: 'other-id', slug: 'other-slug' } })
    fs.mkdirSync(path.join(root, 'two'))
    fs.copyFileSync(second.articleFile, path.join(root, 'two', 'article.md'))
    fs.cpSync(path.join(second.dir, 'assets'), path.join(root, 'two', 'assets'), { recursive: true })
    const schema = { ...SCHEMA_ALLOWLIST }
    const work = makeTempDir()
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const tagger = jest.fn(() => Promise.resolve(['创业']))
    const args = autoArgs({ root, work, schema, client, tagger })

    // 第一轮：只登记 pending 稳定性基线，零 mutation、零 tagger。
    await runOnce(args)
    expect(client.__calls.create).toBe(0)
    expect(tagger).not.toHaveBeenCalled()

    // 第二轮：第一次写 queue 是 ready 缓存提交；第二次写 queue 是文章写意图。
    // 在写意图前注入中断，模拟「缓存已提交、文章意图尚未开始」的崩溃窗口。
    const rename = fs.renameSync
    let queueWrites = 0
    let injected = false
    const spy = jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (!injected && path.resolve(to) === path.resolve(args.queueFile)) {
        queueWrites += 1
        if (queueWrites === 2) {
          injected = true
          throw new Error('injected crash before article intent')
        }
      }
      return rename(from, to)
    })
    try {
      await expect(runOnce(args)).rejects.toThrow('injected crash before article intent')
    } finally { spy.mockRestore() }
    expect(injected).toBe(true)
    expect(client.__calls.create).toBe(0)

    const disk = new QueueStore(args.queueFile); disk.load()
    expect(disk.data.run).toBeUndefined()
    expect(disk.data.entries['approved-id'].stage).toBe('pending')
    expect(disk.data.entries['other-id'].stage).toBe('pending')
    const cached = disk.data.cache.articles['approved-id']
    expect(cached.prepared).toBeTruthy()
    expect(disk.data.cache.articles['other-id'].prepared).toBeTruthy()
    const approvedArticle = { dir: 'one', sourceId: 'approved-id', snapshotHash: cached.prepared.sourceHash, assetsHash: cached.assetsHash, contentHash: cached.prepared.hash }
    const cacheBefore = JSON.parse(JSON.stringify(disk.data.cache))

    // 不匹配的审核（contentHash 不符）即使触发缓存重建，也必须零 mutation、零缓存改写。
    const before = { create: client.__calls.create, append: client.__calls.append, update: status.update }
    const mismatched = await runOnce({ ...args, approvedArticle: { ...approvedArticle, contentHash: 'a'.repeat(64) } })
    expect(mismatched.boundary.mockOnlyApproval).toEqual({ matched: false, writeAuthorization: false })
    expect({ create: client.__calls.create, append: client.__calls.append, update: status.update }).toEqual(before)

    // 精确审核：只发布被批准项；同轮旁支保持 pending、零 mutation，其 ready 缓存原样保留。
    const published = await runOnce({ ...args, approvedArticle })
    expect(published.boundary.mockOnlyApproval).toEqual({ matched: true, writeAuthorization: false })
    expect(client.__calls.create).toBe(before.create + 1)
    expect(client.__calls.append).toBeGreaterThan(before.append)
    const after = new QueueStore(args.queueFile); after.load()
    expect(after.data.entries['approved-id'].stage).toBe('published')
    expect(after.data.entries['other-id'].stage).toBe('pending')
    expect(after.data.entries['other-id'].pageId).toBeNull()
    expect(after.data.cache).toEqual(cacheBefore)
    expect(tagger).not.toHaveBeenCalled()

    // 重复审核不重放：任何远端 mutation 计数都不再增加。
    const mutations = { create: client.__calls.create, append: client.__calls.append, update: status.update }
    await runOnce({ ...args, approvedArticle })
    expect({ create: client.__calls.create, append: client.__calls.append, update: status.update }).toEqual(mutations)
  })
})

describe('写入意图与真实链落盘故障', () => {
  test('status 后 queue rename 失败立即停轮，不发布第二篇', async () => {
    const { root, article } = prepareRoot()
    const second = makeArticle({ frontmatter: { id: 'second-source', slug: 'second-slug' } })
    fs.cpSync(second.dir, path.join(root, 'two'), { recursive: true })
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const args = autoArgs({ root, work, schema, client })
    await runOnce(args)
    const rename = fs.renameSync
    let injected = false
    const spy = jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (!injected && path.resolve(to) === args.queueFile && status.update === 1) {
        injected = true
        throw new Error('injected disk fault')
      }
      return rename(from, to)
    })
    try {
      await expect(runOnce(args)).rejects.toThrow()
      expect(injected).toBe(true)
      expect(client.__calls.create).toBe(1)
      expect(status.update).toBe(1)
    } finally { spy.mockRestore() }

    // 磁盘阶段（不是内存）：status 已发出、queue rename 失败，第一篇停在 publishing 意图，
    // 第二篇仍是 pending。写意图随队列一起落盘，重启据此只读核对。
    const disk = new QueueStore(args.queueFile); disk.load()
    expect(disk.data.entries[article.frontmatter.id].stage).toBe('publishing')
    expect(disk.data.entries[article.frontmatter.id].pageId).toBeTruthy()
    expect(disk.data.entries['second-source'].stage).toBe('pending')
    expect(disk.data.run).toBeTruthy()

    // 重启：不 prepare、不调用 client、不落盘、不重放；第二篇零写入。
    const before = { create: client.__calls.create, append: client.__calls.append, update: status.update }
    const restarted = await runOnce(args)
    expect(restarted.status).toBe('needs-reconciliation')
    expect(restarted.boundary.reconciliation.kind).toBe('run-intent')
    expect(restarted.entries.find(entry => entry.sourceId === 'second-source').stage).toBe('pending')
    expect(client.__calls.create).toBe(before.create)
    expect(client.__calls.append).toBe(before.append)
    expect(status.update).toBe(before.update)
    // 只读核对不清理意图：仍需人工核验后处理。
    const reopened = new QueueStore(args.queueFile); reopened.load()
    expect(reopened.data.run).toBeTruthy()
  })

  test('create-intent（create 前）journal 落盘失败：零 mutation 整轮中止，重启只读', async () => {
    const { root, article } = prepareRoot({ tags: true })
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const args = autoArgs({ root, work, schema, client })
    const journalPath = mockJournalPath(args.journalFile)

    await runOnce(args) // 建立 pending 基线
    const rename = fs.renameSync
    let injected = false
    const spy = jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (!injected && path.resolve(to) === path.resolve(journalPath) && client.__calls.create === 0) {
        injected = true
        throw new Error('injected journal intent fault')
      }
      return rename(from, to)
    })
    try {
      await expect(runOnce(args)).rejects.toThrow()
      expect(injected).toBe(true)
      expect(client.__calls.create).toBe(0)
      expect(client.__calls.append).toBe(0)
      expect(status.update).toBe(0)
    } finally { spy.mockRestore() }

    // queue 的 prepared 意图已落盘（先于 journal/远端），重启只读，不补发 create。
    const disk = new QueueStore(args.queueFile); disk.load()
    expect(disk.data.entries[article.frontmatter.id].stage).toBe('prepared')
    const restarted = await runOnce(args)
    expect(restarted.status).toBe('needs-reconciliation')
    expect(client.__calls.create).toBe(0)
    expect(client.__calls.append).toBe(0)
    expect(status.update).toBe(0)
  })

  test('create 已生效但 journal 保存 pageId 失败：整轮中止，重启只读且不重放', async () => {
    const { root } = prepareRoot({ tags: true })
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const args = autoArgs({ root, work, schema, client })
    const journalPath = mockJournalPath(args.journalFile)

    await runOnce(args)
    const rename = fs.renameSync
    let injected = false
    const spy = jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (!injected && path.resolve(to) === path.resolve(journalPath) && client.__calls.create === 1) {
        injected = true
        throw new Error('injected journal save-after-create fault')
      }
      return rename(from, to)
    })
    try {
      await expect(runOnce(args)).rejects.toThrow()
      expect(injected).toBe(true)
      expect(client.__calls.create).toBe(1)
      expect(client.__calls.append).toBe(0)
      expect(status.update).toBe(0)
    } finally { spy.mockRestore() }

    // 磁盘 journal 仍是 create-intent（pageId 未知），属结果不明；重启只读。
    const journal = new JournalStore(journalPath); journal.load()
    const record = Object.values(journal.journal.entries)[0]
    expect(record.status).toBe('create-intent')
    expect(record.pageId).toBeNull()
    const restarted = await runOnce(args)
    expect(restarted.status).toBe('needs-reconciliation')
    expect(client.__calls.create).toBe(1)
    expect(client.__calls.append).toBe(0)
    expect(status.update).toBe(0)
  })

  test('append 已生效但 journal 保存批次失败：整轮中止，重启只读且不重放', async () => {
    const { root } = prepareRoot({ tags: true })
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const args = autoArgs({ root, work, schema, client })
    const journalPath = mockJournalPath(args.journalFile)

    await runOnce(args)
    const rename = fs.renameSync
    let injected = false
    const spy = jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (!injected && path.resolve(to) === path.resolve(journalPath) && client.__calls.append >= 1) {
        injected = true
        throw new Error('injected journal save-after-append fault')
      }
      return rename(from, to)
    })
    try {
      await expect(runOnce(args)).rejects.toThrow()
      expect(injected).toBe(true)
      expect(client.__calls.create).toBe(1)
      expect(client.__calls.append).toBe(1)
      expect(status.update).toBe(0)
    } finally { spy.mockRestore() }

    const restarted = await runOnce(args)
    expect(restarted.status).toBe('needs-reconciliation')
    expect(client.__calls.create).toBe(1)
    expect(client.__calls.append).toBe(1)
    expect(status.update).toBe(0)
  })

  test('publishing 意图（status mutation 前）queue 落盘失败：零 status 更新且第二篇零写入', async () => {
    const { root, article } = prepareRoot()
    const second = makeArticle({ frontmatter: { id: 'second-source', slug: 'second-slug' } })
    fs.cpSync(second.dir, path.join(root, 'two'), { recursive: true })
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const args = autoArgs({ root, work, schema, client })

    await runOnce(args) // 两篇 pending 基线
    const rename = fs.renameSync
    let postCreateQueueSaves = 0
    let injected = false
    const spy = jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (
        !injected &&
        path.resolve(to) === path.resolve(args.queueFile) &&
        client.__calls.create === 1 &&
        status.update === 0
      ) {
        // 第一篇 create 后第一次 queue 保存是 synced，第二次是 publishing 意图。
        if (postCreateQueueSaves === 1) {
          injected = true
          throw new Error('injected publishing-intent fault')
        }
        postCreateQueueSaves += 1
      }
      return rename(from, to)
    })
    try {
      await expect(runOnce(args)).rejects.toThrow()
      expect(injected).toBe(true)
      expect(status.update).toBe(0)
      expect(client.__calls.create).toBe(1)
    } finally { spy.mockRestore() }

    const disk = new QueueStore(args.queueFile); disk.load()
    expect(disk.data.entries[article.frontmatter.id].stage).toBe('synced')
    expect(disk.data.entries['second-source'].stage).toBe('pending')
    const restarted = await runOnce(args)
    expect(restarted.status).toBe('needs-reconciliation')
    expect(status.update).toBe(0)
    expect(client.__calls.create).toBe(1)
  })

  test('准备后素材被改写：按准备快照复核阻断，旧 hash 不写远端', async () => {
    const { root, article } = prepareRoot()
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const args = autoArgs({ root, work, schema, client })

    // 第一轮只建立 pending 稳定性基线，零 mutation。
    await runOnce(args)
    expect(client.__calls.create).toBe(0)

    // 受控变更 fixture：prepare 结束、缓存落盘后（同一轮内）改写素材字节。
    // sync 会用 resolver 再次读盘，必须按 prepared 的 sourceHash/assetsHash 复核，
    // 不能把后来读到的素材当成原已核验版本。
    const chart = path.join(root, 'one', 'assets', 'chart.png')
    const rename = fs.renameSync
    let changed = false
    const spy = jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (!changed && path.resolve(to) === path.resolve(args.queueFile)) {
        changed = true
        fs.writeFileSync(chart, 'tampered-asset-bytes')
      }
      return rename(from, to)
    })
    let stage
    try {
      const result = await runOnce(args)
      stage = result.entries.find(entry => entry.sourceId === article.frontmatter.id).stage
    } finally { spy.mockRestore() }

    expect(changed).toBe(true)
    expect(stage).toBe('blocked')
    expect(client.__calls.create).toBe(0)
    expect(client.__calls.append).toBe(0)
    expect(status.update).toBe(0)

    // 以磁盘阶段为准：旧 hash 的条目只落可重试 blocked，page 未绑定。
    const disk = new QueueStore(args.queueFile); disk.load()
    const entry = disk.data.entries[article.frontmatter.id]
    expect(entry.stage).toBe('blocked')
    expect(entry.pageId).toBeNull()
  })
})

describe('持久 queue 与 once runner', () => {
  test('queue 原子保存、重开，损坏/秘密/非法条目失败关闭', () => {
    const dir = makeTempDir()
    const file = path.join(dir, 'queue.json')
    const entry = { sourceId: 'x', snapshotHash: 'a'.repeat(64), contentHash: 'b'.repeat(64), assetsHash: 'c'.repeat(64), stage: 'candidate' }
    const store = new QueueStore(file); store.load(); store.set(entry)
    expect(new QueueStore(file).load().entries.x).toEqual(entry)

    fs.writeFileSync(file, '{')
    expect(() => new QueueStore(file).load()).toThrow(QueueError)

    const bad = new QueueStore(path.join(dir, 'bad.json')); bad.load()
    bad.data.entries.x = { ...entry, body: 'private' }
    expect(() => bad.save()).toThrow('禁止字段')

    // 回归：scan 未产出 hash 时不能把 null 写进队列（snapshotHash 曾是唯一漏网的字段）。
    const invalid = new QueueStore(path.join(dir, 'invalid.json')); invalid.load()
    invalid.data.entries.x = { ...entry, snapshotHash: null }
    expect(() => invalid.save()).toThrow('snapshotHash')
    invalid.data.entries.x = { ...entry, stage: 'weird' }
    expect(() => invalid.save()).toThrow('stage')
    invalid.data.entries.x = { ...entry, sourceId: 'other' }
    expect(() => invalid.save()).toThrow('sourceId')
  })

  test('nonce 锁 busy、拒删旧 owner 锁、仅 owner 释放', () => {
    const file = path.join(makeTempDir(), 'queue.json')
    // 旧/异主锁（非本进程持有）→ busy，且绝不自动清理。
    fs.writeFileSync(`${file}.lock`, JSON.stringify({ nonce: 'stale', pid: 999999 }))
    expect(() => acquireQueueLock(file)).toThrow('锁已存在')
    expect(fs.existsSync(`${file}.lock`)).toBe(true)
    fs.unlinkSync(`${file}.lock`)

    const owner = acquireQueueLock(file)
    // 本进程重复获取同一物理锁 → conflict（不继承、不替换 owner）。
    expect(() => acquireQueueLock(file)).toThrow('拒绝重复获取')
    fs.writeFileSync(owner.path, JSON.stringify({ nonce: 'other' }))
    expect(owner.release()).toBe(false)
    // 旧 owner 的锁文件不得被误删。
    expect(fs.existsSync(owner.path)).toBe(true)
    fs.unlinkSync(owner.path)
    // 登记仍在：即使锁文件已被人工移除，本进程也不会被当作已释放。
    expect(() => acquireQueueLock(file)).toThrow('拒绝重复获取')
    expect(fs.existsSync(owner.path)).toBe(false)
  })

  test('once live 与未显式 mock 阻断，不触发 tagger/client', async () => {
    const root = makeTempDir()
    const queue = path.join(makeTempDir(), 'q.json')
    let taggerCalls = 0
    let clientCalls = 0
    const tagger = async () => { taggerCalls += 1; return ['创业'] }
    const createClient = () => { clientCalls += 1; return createNotionMockClient({}) }
    await expect(runOnce({ root, queueFile: queue, mode: 'live', tagger, createClient })).rejects.toThrow('live 模式硬阻断')
    await expect(runOnce({ root, queueFile: queue, tagger, createClient })).rejects.toThrow('live 模式硬阻断')
    expect(taggerCalls).toBe(0)
    expect(clientCalls).toBe(0)
  })

  test('扫描阻断且无有效 hash 的文章不写伪造队列条目，队列仍可重开', async () => {
    const root = makeTempDir()
    const article = makeArticle()
    const target = path.join(root, 'one')
    fs.mkdirSync(target)
    fs.copyFileSync(article.articleFile, path.join(target, 'article.md'))
    // assets 变成普通文件：front matter 仍可解析出 id，但 scan blocked，contentHash/assetsHash 为空。
    fs.writeFileSync(path.join(target, 'assets'), 'not-a-dir')
    const queue = path.join(makeTempDir(), 'q.json')

    const result = await runOnce({ root, queueFile: queue, mode: 'mock', databaseId: SCHEMA_ALLOWLIST.databaseId, schemaAllowlist: { ...SCHEMA_ALLOWLIST } })
    expect(result.summary.blocked).toBeGreaterThanOrEqual(1)
    const store = new QueueStore(queue); store.load()
    expect(store.data.entries[article.frontmatter.id]).toBeUndefined()
    expect(() => new QueueStore(queue).load()).not.toThrow()
  })

  test('once runner prepares missing metadata from stable snapshot and mock receives values; rerun has no duplicate mutation', async () => {
    const { root } = prepareRoot()
    const articleFile = path.join(root, 'one', 'article.md')
    const original = fs.readFileSync(articleFile, 'utf8')
    fs.writeFileSync(articleFile, original
      .replace('slug: "test-article"', 'slug: ""')
      .replace('summary: "这是一段用于列表页的摘要。"', 'summary: ""'))
    const work = makeTempDir()
    const queueFile = path.join(work, 'q.json')
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const propertyPayloads = []
    const realCreate = client.pages.create.bind(client.pages)
    client.pages.create = async args => {
      propertyPayloads.push(args.properties)
      return realCreate(args)
    }
    const status = countStatusMutations(client)
    const args = {
      root, queueFile, mode: 'mock', schemaAllowlist: schema, databaseId: schema.databaseId,
      stateFile: path.join(work, 'state.json'), journalFile: path.join(work, 'journal.json'),
      previewOptions: PREVIEW, mediaResolver, createClient: () => client
    }
    const first = await runOnce(args)
    expect(first.entries[0].stage).toBe('pending')
    expect(client.__calls.create).toBe(0)
    const second = await runOnce(args)
    expect(second.entries[0].stage).toBe('published')
    expect(propertyPayloads).toHaveLength(1)
    const properties = propertyPayloads[0]
    expect(properties.slug.rich_text[0].text.content).toMatch(/^post-[a-f0-9]{8}$/)
    // fixture 正文为 `## 小节\n\n正文第一段。...`；摘录必须跳过 Markdown 标题行，
    // 精确收到第一段可读正文，而不是旧标题“小节”。
    expect(properties.summary.rich_text[0].text.content).toBe('正文第一段。')
    expect(fs.readFileSync(articleFile, 'utf8')).toBe(original
      .replace('slug: "test-article"', 'slug: ""')
      .replace('summary: "这是一段用于列表页的摘要。"', 'summary: ""'))
    const mutations = { create: client.__calls.create, append: client.__calls.append, update: status.update }
    const third = await runOnce(args)
    expect(third.entries[0].stage).toBe('published')
    expect(client.__calls.create).toBe(mutations.create)
    expect(client.__calls.append).toBe(mutations.append)
    expect(status.update).toBe(mutations.update)
  })

  test('跨 runner 用共享 fake client/state/journal 完成 prepare→sync→publish 且重复 once 幂等', async () => {
    const { root } = prepareRoot({ tags: false })
    const work = makeTempDir()
    const queue = path.join(work, 'q.json')
    const stateFile = path.join(work, 'state.json')
    const journalFile = path.join(work, 'journal.json')
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    let taggerCalls = 0
    const tagger = async () => { taggerCalls += 1; return ['创业'] }
    const args = {
      root, queueFile: queue, mode: 'mock', schemaAllowlist: schema, databaseId: schema.databaseId,
      stateFile, journalFile, tagger, taggerIdentity: 'fake-tagger-v1', previewOptions: PREVIEW,
      mediaResolver, createClient: () => client
    }

    // 第一轮：无历史快照 → 只登记 pending 基线，不调用 AI/create。
    const first = await runOnce(args)
    expect(first.entries[0].stage).toBe('pending')
    expect(client.__calls.create).toBe(0)
    expect(taggerCalls).toBe(0)

    // 第二轮：稳定 → 真正 create/append/发布一次。
    const second = await runOnce(args)
    expect(second.entries[0].stage).toBe('published')
    expect(second.entries[0].pageId).toBeTruthy()
    expect(second.entries[0].expectedUrl).toBe('https://example.com/article/test-article')
    expect(client.__calls.create).toBe(1)
    expect(client.__calls.append).toBeGreaterThanOrEqual(1)
    expect(status.update).toBe(1)
    expect(taggerCalls).toBe(1)

    const afterSecond = { create: client.__calls.create, append: client.__calls.append, list: client.__calls.list, retrieve: client.__calls.retrieve, update: status.update, tagger: taggerCalls }

    // 第三轮：重建 runner（同一持久 client/state/journal 文件），不得重复 AI/create/sync/publish。
    const third = await runOnce(args)
    expect(third.entries[0].stage).toBe('published')
    expect(third.entries[0].pageId).toBe(second.entries[0].pageId)
    expect(client.__calls.create).toBe(afterSecond.create)
    expect(client.__calls.append).toBe(afterSecond.append)
    expect(client.__calls.list).toBe(afterSecond.list)
    expect(client.__calls.retrieve).toBe(afterSecond.retrieve)
    expect(status.update).toBe(afterSecond.update)
    expect(taggerCalls).toBe(afterSecond.tagger)

    // 终态队列绑定完整且 schema 有效。
    const store = new QueueStore(queue); store.load()
    const entry = store.data.entries[second.entries[0].sourceId]
    expect(entry.stage).toBe('published')
    expect(entry.pageId).toBe(second.entries[0].pageId)
    expect(entry.databaseId).toBe(schema.databaseId)
    expect(entry.journalRef).toBe(journalFile)
    expect(entry.providerIdentity).toBe('fake-tagger-v1')
    expect(entry.expectedUrl).toBe('https://example.com/article/test-article')
    for (const field of ['snapshotHash', 'contentHash', 'assetsHash']) expect(entry[field]).toMatch(HASH)
  })

  test('已登记 state 的来源即便已稳定可发布也只读，零 client mutation 且不改 state', async () => {
    const { root, article } = prepareRoot({ tags: true })
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const args = autoArgs({ root, work, schema, client })

    // 第一轮无 state：只登记 pending 稳定性基线。
    const first = await runOnce(args)
    expect(first.entries[0].stage).toBe('pending')
    expect(client.__calls.create).toBe(0)

    // 同一 source 出现既存 state（已登记到远端 page）：下一轮即使内容已稳定、
    // 准备结果 READY，也只能只读跳过，不得 create/append/status update 或改写 state。
    const state = new StateStore(mockStatePath(args.stateFile))
    state.load()
    state.upsert({
      id: article.frontmatter.id,
      pageId: 'mock-page-existing',
      baseHash: 'a'.repeat(64),
      slug: 'test-article',
      databaseId: schema.databaseId,
      remoteHash: 'b'.repeat(64)
    })
    state.save()
    const stateBytes = fs.readFileSync(mockStatePath(args.stateFile), 'utf8')
    const queueBefore = new QueueStore(args.queueFile)
    queueBefore.load()
    queueBefore.data.cache.articles = {}
    queueBefore.data.cache.pending = {}
    queueBefore.save()
    let taggerCalls = 0
    args.tagger = async () => { taggerCalls += 1; return ['must-not-run'] }

    const second = await runOnce(args)
    expect(second.status).toBe('ok')
    expect(second.entries[0].stage).toBe('pending')
    expect(second.boundary.readOnlySources).toEqual([
      { sourceId: article.frontmatter.id, stage: 'pending', reason: 'registered-read-only' }
    ])
    expect(client.__calls.create).toBe(0)
    expect(client.__calls.append).toBe(0)
    expect(status.update).toBe(0)
    expect(taggerCalls).toBe(0)
    expect(fs.readFileSync(mockStatePath(args.stateFile), 'utf8')).toBe(stateBytes)
  })

  test('已登记来源：queue 缺项/blocked/本地 slug 变化都只读且不改 state', async () => {
    const { root, article } = prepareRoot()
    const id = article.frontmatter.id
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const args = autoArgs({ root, work, schema, client })

    await runOnce(args) // pending 基线，零远端写
    expect(client.__calls.create).toBe(0)

    const state = new StateStore(mockStatePath(args.stateFile))
    state.load()
    state.upsert({
      id,
      pageId: 'mock-page-existing',
      baseHash: 'a'.repeat(64),
      slug: 'test-article',
      databaseId: schema.databaseId,
      remoteHash: 'b'.repeat(64)
    })
    state.save()
    const stateBytes = fs.readFileSync(mockStatePath(args.stateFile), 'utf8')
    const assertZeroMutation = () => {
      expect(client.__calls.create).toBe(0)
      expect(client.__calls.append).toBe(0)
      expect(status.update).toBe(0)
      expect(fs.readFileSync(mockStatePath(args.stateFile), 'utf8')).toBe(stateBytes)
    }

    // 1) queue 缺项（删除为新文件）：仍只读回报，不补建可发布条目。
    fs.rmSync(args.queueFile)
    const missing = await runOnce(args)
    expect(missing.boundary.readOnlySources).toEqual([
      { sourceId: id, stage: null, reason: 'registered-read-only' }
    ])
    assertZeroMutation()

    // 2) queue 显式 blocked：不得因「可重试」就绕过登记约束。
    const blocked = new QueueStore(args.queueFile)
    blocked.load()
    blocked.set({
      sourceId: id,
      snapshotHash: 'a'.repeat(64),
      contentHash: 'b'.repeat(64),
      assetsHash: 'c'.repeat(64),
      stage: 'blocked',
      pageId: null,
      databaseId: schema.databaseId,
      providerIdentity: null,
      expectedUrl: null,
      journalRef: null
    })
    const stillBlocked = await runOnce(args)
    expect(stillBlocked.boundary.readOnlySources).toEqual([
      { sourceId: id, stage: 'blocked', reason: 'registered-read-only' }
    ])
    assertZeroMutation()
    const reopened = new QueueStore(args.queueFile)
    reopened.load()
    expect(reopened.data.entries[id].stage).toBe('blocked')

    // 3) 本地 slug 已变化：仍不得自动更新/发布。
    const articleFile = path.join(root, 'one', 'article.md')
    fs.writeFileSync(
      articleFile,
      fs.readFileSync(articleFile, 'utf8').replace('slug: "test-article"', 'slug: "test-article-changed"')
    )
    const changed = await runOnce(args)
    expect(changed.boundary.readOnlySources).toEqual([
      { sourceId: id, stage: 'blocked', reason: 'registered-read-only' }
    ])
    assertZeroMutation()
  })

  test('同目录换 ID：state 登记后（queue 缺 / 在）都失败关闭，无 tagger、缓存目录映射不变、新 ID 不写', async () => {
    const { root } = prepareRoot({ tags: true, frontmatter: { id: 'orig-id', slug: 'orig-slug' } })
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const args = autoArgs({ root, work, schema, client })
    const failIfTagger = () => { throw new Error('tagger must not run for a rebound directory') }

    // 正常发布 orig-id：state / journal / queue 均指向 orig-id，queue 与 ready 缓存带 dir=one。
    await runOnce(args) // pending 基线
    const published = await runOnce(args)
    expect(published.entries[0].stage).toBe('published')
    const origStage = published.entries[0].stage
    const queueStore = new QueueStore(args.queueFile); queueStore.load()
    expect(queueStore.data.entries['orig-id'].dir).toBe('one')
    expect(queueStore.data.cache.articles['orig-id'].dir).toBe('one')
    const stateStore = new StateStore(mockStatePath(args.stateFile)); stateStore.load()
    expect(stateStore.get('orig-id').dir).toBe('one')
    const stateBytes = fs.readFileSync(mockStatePath(args.stateFile), 'utf8')
    const afterPublish = { create: client.__calls.create, append: client.__calls.append, update: status.update }
    const assertUntouchedOrig = () => {
      expect(client.__calls.create).toBe(afterPublish.create)
      expect(client.__calls.append).toBe(afterPublish.append)
      expect(status.update).toBe(afterPublish.update)
      expect(fs.readFileSync(mockStatePath(args.stateFile), 'utf8')).toBe(stateBytes)
      // 目录关联：orig-id 的 ready 缓存 dir 仍是 one，绝不被写成 new-id 或清空。
      const reopened = new QueueStore(args.queueFile); reopened.load()
      expect(reopened.data.cache.articles['orig-id'].dir).toBe('one')
      expect(reopened.data.cache.articles['new-id']).toBeUndefined()
      expect(reopened.data.entries['new-id']).toBeUndefined()
      expect(reopened.data.entries['orig-id'].stage).toBe(origStage)
    }

    // 同一目录改成 new-id、保留原 slug、去掉 tags（缺 tags 会走 tagger；failIfTagger 会抛，
    // 因此只要没被前置拦截就会暴露为失败）。
    const articleFile = path.join(root, 'one', 'article.md')
    const rebound = makeArticle({ removeFields: ['tags'], frontmatter: { id: 'new-id', slug: 'orig-slug' } })
    fs.writeFileSync(articleFile, fs.readFileSync(rebound.articleFile, 'utf8'))
    fs.rmSync(path.join(root, 'one', 'assets'), { recursive: true, force: true })
    fs.cpSync(path.join(rebound.dir, 'assets'), path.join(root, 'one', 'assets'), { recursive: true })
    args.tagger = failIfTagger
    // 唯一需要真实链的地方：第 2 轮条目已可发布；注入确定性 preflight 阻断，绝不真实 create。
    blockPreflight(client)
    for (let round = 0; round < 2; round += 1) {
      const blocked = await runOnce(args)
      const item = blocked.articles.find(entry => entry.dir === 'one')
      expect(item.reason).toBe('directory-id-changed')
      // failIfTagger 未抛即证明未调用 tagger；目录换 ID 属于本地人工身份核对：不可当可重试
      // blocked、也不冒充远端结果未知。顶层 status 必须是 needs-review，且显式列出核对象。
      expect(blocked.status).toBe('needs-review')
      expect(blocked.boundary.readOnlySources).toEqual([])
      expect(blocked.boundary.manualReviewSources).toEqual([
        expect.objectContaining({ sourceId: 'new-id', dir: 'one', reason: 'manual.directory-id-changed' })
      ])
      assertUntouchedOrig()
    }

    // B：queue 缺失（新文件），state + ready 缓存 dir=one 是唯一 durable 目录关联。
    fs.rmSync(args.queueFile)
    // queue 新文件 → cache 为空；state（dir=one）是唯一 durable 目录关联，据此拦截。
    const missingQueue = await runOnce(args)
    expect(missingQueue.articles.find(entry => entry.dir === 'one').reason).toBe('directory-id-changed')
    expect(missingQueue.entries.find(entry => entry.sourceId === 'new-id')).toBeUndefined()
    expect(client.__calls.create).toBe(afterPublish.create)
    expect(client.__calls.append).toBe(afterPublish.append)
    expect(status.update).toBe(afterPublish.update)
    // state 记录不变（orig-id 仍绑定 page + dir=one）。
    expect(new StateStore(mockStatePath(args.stateFile)).load().get('orig-id').dir).toBe('one')
    expect(fs.readFileSync(mockStatePath(args.stateFile), 'utf8')).toBe(stateBytes)
    // 重试仍失败关闭，不为 new-id 建 cache/queue 条目。
    const second = await runOnce(args)
    expect(second.articles.find(entry => entry.dir === 'one').reason).toBe('directory-id-changed')
    expect(second.entries.find(entry => entry.sourceId === 'new-id')).toBeUndefined()
    expect(fs.readFileSync(mockStatePath(args.stateFile), 'utf8')).toBe(stateBytes)
  })

  test('journal-only 登记的目录改 ID 后失败关闭；queue 丢失时已发布 ID 保护仍有效', async () => {
    const { root } = prepareRoot({ tags: true, frontmatter: { id: 'orig-id', slug: 'orig-slug' } })
    const work = makeTempDir()
    const queue = path.join(work, 'q.json')
    const stateFile = path.join(work, 'state.json')
    const journalFile = path.join(work, 'journal.json')
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema: schema })
    const status = countStatusMutations(client)
    const failIfTagger = () => { throw new Error('tagger must not run for a rebound directory') }
    const args = {
      root, queueFile: queue, mode: 'mock', schemaAllowlist: schema, databaseId: schema.databaseId,
      stateFile, journalFile, tagger: failIfTagger, previewOptions: PREVIEW, mediaResolver, createClient: () => client
    }
    // 有 tags、无 pending：第一轮只登记 pending 稳定性基线，第二轮稳定后 create/发布一次。
    await runOnce(args)
    const published = await runOnce(args)
    expect(published.entries[0].stage).toBe('published')
    expect(client.__calls.create).toBe(1)
    expect(new StateStore(mockStatePath(stateFile)).load().get('orig-id').dir).toBe('one')

    // 模拟「state 目录字段缺失（旧记录）、只靠 queue 目录关联」：删掉 state 的 dir，
    // 只留 queue 条目 / ready 缓存的 dir=orig-id。再把目录改成 new-id 并重写缺 tags 的
    // 稿件（缺 tags 会走 tagger；failIfTagger 会抛，若被误放行则测试失败）。
    const state = new StateStore(mockStatePath(stateFile)); state.load()
    const patched = JSON.parse(JSON.stringify(state.state))
    delete patched.articles['orig-id'].dir
    fs.writeFileSync(mockStatePath(stateFile), JSON.stringify(patched, null, 2) + '\n')
    const articleFile = path.join(root, 'one', 'article.md')
    const rebound = makeArticle({ removeFields: ['tags'], frontmatter: { id: 'new-id', slug: 'orig-slug' } })
    fs.writeFileSync(articleFile, fs.readFileSync(rebound.articleFile, 'utf8'))
    fs.rmSync(path.join(root, 'one', 'assets'), { recursive: true, force: true })
    fs.cpSync(path.join(rebound.dir, 'assets'), path.join(root, 'one', 'assets'), { recursive: true })
    const afterPublish = { create: client.__calls.create, append: client.__calls.append, update: status.update }
    blockPreflight(client)

    const blocked = await runOnce(args)
    expect(blocked.articles.find(entry => entry.dir === 'one').reason).toBe('directory-id-changed')
    expect(blocked.entries.find(entry => entry.sourceId === 'new-id')).toBeUndefined()
    const reopened = new QueueStore(queue); reopened.load()
    expect(reopened.data.entries['new-id']).toBeUndefined()
    expect(reopened.data.cache.pending['dir:one']).toBeUndefined()
    expect(reopened.data.cache.articles['orig-id'].dir).toBe('one')
    expect(client.__calls.create).toBe(afterPublish.create)
    expect(client.__calls.append).toBe(afterPublish.append)
    expect(status.update).toBe(afterPublish.update)

    // journal-only 来源：删掉 queue（cache 随之丢失）并清掉 state 映射，只余 journal 里的
    // orig-id（journal 本身无目录字段）。目录里已是 new-id，无法证明该目录属于 new-id；
    // 按「有既存 journal 的目录不得自动发布」零 tagger、不为 new-id 建条目、零 mutation。
    fs.rmSync(queue)
    const stateOnlyJournal = new StateStore(mockStatePath(stateFile)); stateOnlyJournal.load()
    stateOnlyJournal.state.articles = {}
    stateOnlyJournal.save()
    const orphan = await runOnce(args)
    expect(orphan.articles.find(entry => entry.dir === 'one').reason).toBe('directory-id-changed')
    expect(orphan.entries.find(entry => entry.sourceId === 'new-id')).toBeUndefined()
    expect(client.__calls.create).toBe(afterPublish.create)
    expect(client.__calls.append).toBe(afterPublish.append)
    expect(status.update).toBe(afterPublish.update)
    const again = await runOnce(args)
    expect(again.entries.find(entry => entry.sourceId === 'new-id')).toBeUndefined()
    expect(client.__calls.create).toBe(afterPublish.create)
    expect(status.update).toBe(afterPublish.update)
  })

  test('全新目录不受既有登记影响，正常完成 mock 发布', async () => {
    const { root } = prepareRoot({ frontmatter: { id: 'orig-id', slug: 'orig-slug' } })
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const args = autoArgs({ root, work, schema, client })
    await runOnce(args)
    await runOnce(args)
    expect(client.__calls.create).toBe(1)

    // 新增一个完全不同的目录 / 新 ID：既有登记不得把它当「同目录换 ID」拦下。
    const fresh = makeArticle({ frontmatter: { id: 'fresh-id', slug: 'fresh-slug' } })
    fs.cpSync(fresh.dir, path.join(root, 'two'), { recursive: true })
    const first = await runOnce(args)
    expect(first.entries.find(entry => entry.sourceId === 'fresh-id').stage).toBe('pending')
    const second = await runOnce(args)
    expect(second.entries.find(entry => entry.sourceId === 'fresh-id').stage).toBe('published')
    expect(client.__calls.create).toBe(2)
    expect(status.update).toBe(2)
    const reopened = new QueueStore(args.queueFile); reopened.load()
    expect(reopened.data.entries['fresh-id'].dir).toBe('two')
  })

  test('Finding1: CLI sync --write 写出的新 state/journal 带 dir，随后 auto once 不再被 legacy 缺 dir 误判', async () => {
    const { runCli } = require('../index')
    const { loadArticle } = require('../lib/article')
    const { makeArticle: makeArticleFixture } = require('../test-utils/fixtures')
    // 共享工作目录：CLI 先用同一 state/journal 基路径写入一篇新稿（带 dir），随后 auto 用同一
    // 工作文件运行，必须不把它当成 legacy 缺 dir 旧登记而阻断其他新稿。
    const { root, article } = prepareRoot({ tags: true, frontmatter: { id: 'cli-first', slug: 'cli-first-slug' } })
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const stateFile = path.join(work, 'state.json')
    const journalFile = path.join(work, 'journal.json')
    const schemaFile = path.join(work, 'schema.json')
    fs.writeFileSync(schemaFile, JSON.stringify(schema))
    const articleDir = path.join(root, 'one')
    const syncClient = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const syncArgv = [
      'sync', articleDir, '--state', stateFile, '--journal', journalFile,
      '--schema', schemaFile, '--mock', '--write', '--confirm-write',
      loadArticle(articleDir).frontmatter.id, '--json'
    ]
    const syncRun = await runCli(syncArgv, {}, { createClient: () => syncClient, mediaResolver })
    expect(syncRun.exitCode).toBe(0)
    // CLI 写出的 state/journal 记录确实带 dir（来源目录名），不是 undefined。
    const stateEntry = new StateStore(mockStatePath(stateFile)).load().get('cli-first')
    expect(stateEntry.dir).toBe('one')
    const journalEntry = new JournalStore(mockJournalPath(journalFile)).load().get('cli-first')
    expect(journalEntry.dir).toBe('one')

    // 再加一个全新的目录/新 ID；auto 用同一工作文件运行：CLI 的已登记稿只读跳过，
    // 新稿不应因「存在缺 dir 旧登记」而被失败关闭。
    const fresh = makeArticleFixture({ frontmatter: { id: 'auto-second', slug: 'auto-second-slug', tags: ['创业'] } })
    fs.cpSync(fresh.dir, path.join(root, 'two'), { recursive: true })
    const autoClient = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const autoArgv = ['auto', '--once', '--root', root, '--queue', path.join(work, 'q.json'),
      '--state', stateFile, '--journal', journalFile, '--mock', '--json']
    const autoRun = await runCli(autoArgv, {}, { createClient: () => autoClient, tagger: async () => ['创业'], mediaResolver })
    expect(autoRun.exitCode).toBe(0)
    expect(autoRun.report.status).toBe('ok')
    // 新稿被正常处理（至少进入 pending，未因 legacy 缺 dir 被 directory-id-changed 拦成 review）。
    const freshView = autoRun.report.result.articles.find(view => view.dir === 'two')
    expect(freshView.reason).not.toBe('directory-id-changed')
    expect(autoRun.report.result.boundary.manualReviewSources).toEqual([])
  })

  // 用户 2026-12-01 批准的 legacy 策略：state/journal 存在任何缺 dir 的旧登记条目时，
  // 候选目录无法与已登记 ID 建立可靠关联就失败关闭——不调用 tagger、不写新 ID 的
  // pending/ready/queue 条目、不发远端 mutation，只产生只读 reconciliation；不自动填充/
  // 迁移/删除历史映射。同 slug 由 seo 阻断，不能当作 identity guard，所以这里用新 slug。
  describe('legacy 缺 dir 旧登记：无法关联身份的候选失败关闭', () => {
    // 直接写一个「旧记录」state：无 dir 字段的候选状态条目。
    function seedLegacyState(stateFile, id, extra = {}) {
      const file = mockStatePath(stateFile)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const legacy = {
        version: 1,
        articles: {
          [id]: {
            pageId: 'mock-page-legacy',
            baseHash: 'a'.repeat(64),
            slug: 'orig-slug',
            updatedAt: '2025-01-01T00:00:00.000Z',
            databaseId: SCHEMA_ALLOWLIST.databaseId,
            remoteHash: 'b'.repeat(64),
            ...extra
          }
        }
      }
      delete legacy.articles[id].dir
      fs.writeFileSync(file, JSON.stringify(legacy, null, 2) + '\n')
    }
    // 直接写一个「旧记录」journal：无 dir 字段，终态 success，避免触发 needs-reconciliation。
    function seedLegacyJournal(journalFile, id) {
      const file = mockJournalPath(journalFile)
      fs.mkdirSync(path.dirname(file), { recursive: true })
      const legacy = {
        version: 1,
        entries: {
          [id]: {
            mode: 'mock',
            operation: 'create',
            status: 'success',
            sourceId: id,
            databaseId: SCHEMA_ALLOWLIST.databaseId,
            pageId: 'mock-page-legacy',
            targetHash: 'a'.repeat(64),
            remoteHash: 'b'.repeat(64),
            managedBlockIds: [],
            batches: [],
            batchHashes: [],
            totalBatches: 0,
            currentBatch: 0,
            oldSnapshot: null,
            oldManagedBlockIds: [],
            archivedBlockIds: [],
            newBatchHashes: [],
            error: null,
            createdAt: '2025-01-01T00:00:00.000Z',
            updatedAt: '2025-01-01T00:00:00.000Z'
          }
        }
      }
      delete legacy.entries[id].dir
      fs.writeFileSync(file, JSON.stringify(legacy, null, 2) + '\n')
    }

    test('legacy state + legacy journal 均缺 dir，queue/cache 缺失，同目录换 ID+新 slug：零 tagger/create/append/status', async () => {
      const { root } = prepareRoot({ tags: true, frontmatter: { id: 'new-id', slug: 'new-slug' } })
      const work = makeTempDir()
      const schema = { ...SCHEMA_ALLOWLIST }
      const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
      const status = countStatusMutations(client)
      const stateFile = path.join(work, 'state.json')
      const journalFile = path.join(work, 'journal.json')
      // 旧登记：orig-id 无 dir；queue/cache 完全不存在（新文件）。
      seedLegacyState(stateFile, 'orig-id')
      seedLegacyJournal(journalFile, 'orig-id')
      let taggerCalls = 0
      const args = {
        root, queueFile: path.join(work, 'q.json'), mode: 'mock', schemaAllowlist: schema, databaseId: schema.databaseId,
        stateFile, journalFile, previewOptions: PREVIEW, mediaResolver, createClient: () => client,
        tagger: async () => { taggerCalls += 1; return ['must-not-run'] }
      }
      const stateBytes = fs.readFileSync(mockStatePath(stateFile), 'utf8')
      const journalBytes = fs.readFileSync(mockJournalPath(journalFile), 'utf8')

      for (let round = 0; round < 2; round += 1) {
        const result = await runOnce(args)
        // 目录换 ID 属于本地人工身份核对：不可当可重试 blocked，也不冒充远端结果未知。
        expect(result.status).toBe('needs-review')
        const item = result.articles.find(entry => entry.dir === 'one')
        expect(item.reason).toBe('directory-id-changed')
        // 人工身份核对必须机器可见：显式列 sourceId/dir/reason，且不进 readOnlySources。
        expect(result.boundary.manualReviewSources).toEqual([
          expect.objectContaining({ sourceId: 'new-id', dir: 'one', reason: 'manual.unbound-identity' })
        ])
        // 零 tagger：fail-closed 必须在 tagger 之前发生。
        expect(taggerCalls).toBe(0)
        // 零远端 mutation。
        expect(client.__calls.create).toBe(0)
        expect(client.__calls.append).toBe(0)
        expect(status.update).toBe(0)
        // 不为新 ID 写 queue 条目 / ready 缓存 / pending 基线。
        expect(result.entries.find(entry => entry.sourceId === 'new-id')).toBeUndefined()
        const reopened = new QueueStore(args.queueFile); reopened.load()
        expect(reopened.data.entries['new-id']).toBeUndefined()
        expect(reopened.data.cache.articles['new-id']).toBeUndefined()
        expect(reopened.data.cache.pending['dir:one']).toBeUndefined()
        // state / journal 旧映射保持原样：不自动填充、迁移、删除。
        expect(fs.readFileSync(mockStatePath(stateFile), 'utf8')).toBe(stateBytes)
        expect(fs.readFileSync(mockJournalPath(journalFile), 'utf8')).toBe(journalBytes)
        expect(fs.readFileSync(mockStatePath(stateFile), 'utf8')).toContain('orig-id')
      }
    })

    test('仅 legacy state 缺 dir（journal 空），queue/cache 缺失：新 ID 候选失败关闭', async () => {
      const { root } = prepareRoot({ tags: true, frontmatter: { id: 'new-id', slug: 'new-slug' } })
      const work = makeTempDir()
      const schema = { ...SCHEMA_ALLOWLIST }
      const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
      const status = countStatusMutations(client)
      const stateFile = path.join(work, 'state.json')
      const journalFile = path.join(work, 'journal.json')
      seedLegacyState(stateFile, 'orig-id')
      let taggerCalls = 0
      const args = {
        root, queueFile: path.join(work, 'q.json'), mode: 'mock', schemaAllowlist: schema, databaseId: schema.databaseId,
        stateFile, journalFile, previewOptions: PREVIEW, mediaResolver, createClient: () => client,
        tagger: async () => { taggerCalls += 1; return ['must-not-run'] }
      }
      const result = await runOnce(args)
      expect(result.articles.find(entry => entry.dir === 'one').reason).toBe('directory-id-changed')
      expect(taggerCalls).toBe(0)
      expect(client.__calls.create).toBe(0)
      expect(client.__calls.append).toBe(0)
      expect(status.update).toBe(0)
      expect(result.entries.find(entry => entry.sourceId === 'new-id')).toBeUndefined()
    })

    test('完全新鲜 state/journal 不存在：全新目录仍可正常 mock 发布', async () => {
      const { root } = prepareRoot({ frontmatter: { id: 'orig-id', slug: 'orig-slug' } })
      const work = makeTempDir()
      const schema = { ...SCHEMA_ALLOWLIST }
      const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
      const status = countStatusMutations(client)
      const args = autoArgs({ root, work, schema, client })
      // state / journal 文件一开始都不存在：不得触发 requireDirBinding。
      expect(fs.existsSync(mockStatePath(args.stateFile))).toBe(false)
      expect(fs.existsSync(mockJournalPath(args.journalFile))).toBe(false)
      const first = await runOnce(args)
      expect(first.entries[0].stage).toBe('pending')
      const second = await runOnce(args)
      expect(second.entries[0].stage).toBe('published')
      expect(client.__calls.create).toBe(1)
      expect(status.update).toBe(1)
    })

    test('旧记录缺 dir 但候选 ID 相同：same-id 只读继续可用，零 mutation', async () => {
      const { root, article } = prepareRoot({ tags: true })
      const id = article.frontmatter.id
      const work = makeTempDir()
      const schema = { ...SCHEMA_ALLOWLIST }
      const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
      const status = countStatusMutations(client)
      const stateFile = path.join(work, 'state.json')
      const journalFile = path.join(work, 'journal.json')
      // 旧登记：与候选同 ID，但无 dir。
      seedLegacyState(stateFile, id)
      const stateBytes = fs.readFileSync(mockStatePath(stateFile), 'utf8')
      let taggerCalls = 0
      const args = {
        root, queueFile: path.join(work, 'q.json'), mode: 'mock', schemaAllowlist: schema, databaseId: schema.databaseId,
        stateFile, journalFile, previewOptions: PREVIEW, mediaResolver, createClient: () => client,
        tagger: async () => { taggerCalls += 1; return ['must-not-run'] }
      }
      const result = await runOnce(args)
      // same-id 由 registered-read-only 只读放行，不被 legacy 强保护拦成 directory-id-changed。
      expect(result.status).toBe('ok')
      expect(result.articles.find(entry => entry.dir === 'one').reason).toBe('registered-read-only')
      expect(result.boundary.readOnlySources).toEqual([
        { sourceId: id, stage: null, reason: 'registered-read-only' }
      ])
      expect(taggerCalls).toBe(0)
      expect(client.__calls.create).toBe(0)
      expect(client.__calls.append).toBe(0)
      expect(status.update).toBe(0)
      expect(fs.readFileSync(mockStatePath(stateFile), 'utf8')).toBe(stateBytes)
    })

    // 审计缺口：重复 slug/ID 早于身份门判定，runner 会把 blocked 落成「带 dir」的持久绑定；
    // 一旦移走冲突稿、冲突解除，残留绑定就把身份不明的候选当成可信来源放行发布。
    // 身份判定必须独立于冲突 reason：解除冲突后仍须人工核对，零 tagger / 新 ID 落盘 / 写入。
    test.each([
      ['重复 source id', { a: { id: 'dup-id', slug: 'dup-slug-a' }, b: { id: 'dup-id', slug: 'dup-slug-b' } }],
      ['重复 slug', { a: { id: 'dup-id-a', slug: 'dup-slug' }, b: { id: 'dup-id-b', slug: 'dup-slug' } }]
    ])('legacy 缺 dir 下%s：冲突解除后仍须人工核对，零 tagger/新 ID 落盘/写入', async (_label, drafts) => {
      const root = makeTempDir()
      const work = makeTempDir()
      const schema = { ...SCHEMA_ALLOWLIST }
      const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
      const status = countStatusMutations(client)
      const stateFile = path.join(work, 'state.json')
      const journalFile = path.join(work, 'journal.json')
      seedLegacyState(stateFile, 'orig-id')
      seedLegacyJournal(journalFile, 'orig-id')
      const stateBytes = fs.readFileSync(mockStatePath(stateFile), 'utf8')
      const journalBytes = fs.readFileSync(mockJournalPath(journalFile), 'utf8')
      const dirs = Object.keys(drafts)
      for (const name of dirs) {
        // 去掉 tags：若身份门失效而走到 tagger，taggerCalls 会暴露。
        const draft = makeArticle({ removeFields: ['tags'], frontmatter: drafts[name] })
        const target = path.join(root, name)
        fs.mkdirSync(target)
        fs.copyFileSync(draft.articleFile, path.join(target, 'article.md'))
        fs.cpSync(path.join(draft.dir, 'assets'), path.join(target, 'assets'), { recursive: true })
      }
      const newIds = Array.from(new Set(Object.values(drafts).map(draft => draft.id)))
      let taggerCalls = 0
      const args = {
        root, queueFile: path.join(work, 'q.json'), mode: 'mock', schemaAllowlist: schema, databaseId: schema.databaseId,
        stateFile, journalFile, previewOptions: PREVIEW, mediaResolver, createClient: () => client,
        tagger: async () => { taggerCalls += 1; return ['must-not-run'] }
      }

      const assertNoNewBinding = () => {
        const store = new QueueStore(args.queueFile); store.load()
        for (const newId of newIds) expect(store.data.entries[newId]).toBeUndefined()
        for (const name of dirs) expect(store.data.cache.pending[`dir:${name}`]).toBeUndefined()
        expect(fs.readFileSync(mockStatePath(stateFile), 'utf8')).toBe(stateBytes)
        expect(fs.readFileSync(mockJournalPath(journalFile), 'utf8')).toBe(journalBytes)
      }

      // 冲突仍在：两篇都因身份无法可靠关联而失败关闭，绝不退化成普通重复冲突证据。
      const conflict = await runOnce(args)
      expect(conflict.status).toBe('needs-review')
      for (const name of dirs) {
        const item = conflict.articles.find(entry => entry.dir === name)
        expect(item.reason).toBe('directory-id-changed')
      }
      expect(conflict.boundary.manualReviewSources.length).toBe(dirs.length)
      expect(taggerCalls).toBe(0)
      expect(client.__calls.create).toBe(0)
      expect(client.__calls.append).toBe(0)
      expect(status.update).toBe(0)
      assertNoNewBinding()

      // 移走冲突稿、解除重复冲突：身份仍无法确认，必须继续人工核对，绝不自动发布。
      fs.rmSync(path.join(root, dirs[1]), { recursive: true, force: true })
      for (let round = 0; round < 3; round += 1) {
        const result = await runOnce(args)
        expect(result.status).toBe('needs-review')
        const item = result.articles.find(entry => entry.dir === dirs[0])
        expect(item.reason).toBe('directory-id-changed')
        for (const newId of newIds) {
          expect(result.entries.find(entry => entry.sourceId === newId)).toBeUndefined()
        }
        expect(taggerCalls).toBe(0)
        expect(client.__calls.create).toBe(0)
        expect(client.__calls.append).toBe(0)
        expect(status.update).toBe(0)
        assertNoNewBinding()
      }
    })
  })

  test('status 更新后 queue 写回 rename 已生效再抛 EIO：typed fault、磁盘 published、次篇零写、重启零重放', async () => {
    const { root, article } = prepareRoot({ tags: true })
    const second = makeArticle({ frontmatter: { id: 'second-source', slug: 'second-slug' } })
    fs.cpSync(second.dir, path.join(root, 'two'), { recursive: true })
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const args = autoArgs({ root, work, schema, client })

    // 第一轮只登记两篇 pending 基线，零远端写。
    await runOnce(args)
    expect(client.__calls.create).toBe(0)

    // 只有远端 status 已真正更新成功后，后续 queue 原子写才命中注入点（此时已进入
    // 同步发布路径的写回阶段，不再依赖文章循环里的 publishing 意图那次写）。
    const fault = injectPostRenameEio(args.queueFile, () => status.update === 1)
    let caught
    try {
      await runOnce(args)
    } catch (error) {
      caught = error
    } finally { fault.spy.mockRestore() }

    expect(fault.injected).toBe(true)
    // typed fault：runner 把实际 save 链上的 EIO 登记成持久化故障，并按文章循环边界中止。
    expect(caught).toBeDefined()
    expect(caught).toEqual(eio(/^article-loop:queue$/))
    expect(caught.code).toBe('persistence.aborted')
    expect(caught.cause).toBeInstanceOf(Error)
    expect(caught.cause.code).toBe('EIO')
    expect(client.__calls.create).toBe(1)
    expect(client.__calls.append).toBe(1)
    expect(status.update).toBe(1)
    // 次篇零写：第二次远端 create 从未发出（否则会拿到 mock-page-0002）。
    await expect(client.pages.retrieve({ page_id: 'mock-page-0002' })).rejects.toMatchObject({ status: 404 })

    // 磁盘实际阶段（不是内存）：status 已发出，随后那次「published」写回自己落盘成功但
    // 调用方拿到 EIO —— 实现把这次已 rename 生效的写也判为失败关闭、整轮中止；第二篇
    // 连写意图都没落（仍 pending 基线）。
    const disk = new QueueStore(args.queueFile); disk.load()
    const first = disk.get(article.frontmatter.id)
    expect(first.stage).toBe('published')
    expect(first.pageId).toBeTruthy()
    expect(first.databaseId).toBe(schema.databaseId)
    expect(disk.get('second-source').stage).toBe('pending')
    expect(disk.data.run).toBeTruthy()
    const journal = new JournalStore(mockJournalPath(args.journalFile)); journal.load()
    expect(journal.get(article.frontmatter.id).status).toBe('success')

    // 重启：保留 queue/state/journal stores，重开同一共享 fake。首篇已是 published 终态、
    // 不重复发布；但本轮写意图（run）落在盘上，runner 先按写意图只读核对 → 零
    // create/append/update、第二篇零写入。
    const beforeRestart = { create: client.__calls.create, append: client.__calls.append, update: status.update }
    const restarted = await runOnce(args)
    expect(restarted.status).toBe('needs-reconciliation')
    expect(restarted.boundary.reconciliation.kind).toBe('run-intent')
    expect(restarted.entries.find(entry => entry.sourceId === 'second-source').stage).toBe('pending')
    expect(client.__calls.create).toBe(beforeRestart.create)
    expect(client.__calls.append).toBe(beforeRestart.append)
    expect(status.update).toBe(beforeRestart.update)
    expect(tempFiles(work)).toEqual([])

    // 再重启一次仍只读、零重复。
    const again = await runOnce(args)
    expect(again.status).toBe('needs-reconciliation')
    expect(client.__calls.create).toBe(beforeRestart.create)
    expect(status.update).toBe(beforeRestart.update)
  })

  test('首篇 append 后 state 写 rename 已生效再抛 EIO：typed fault、state 已登记、queue 停 prepared、次篇零写、重启零重放', async () => {
    const { root, article } = prepareRoot({ tags: true })
    const second = makeArticle({ frontmatter: { id: 'second-source', slug: 'second-slug' } })
    fs.cpSync(second.dir, path.join(root, 'two'), { recursive: true })
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const args = autoArgs({ root, work, schema, client })
    const statePath = mockStatePath(args.stateFile)

    await runOnce(args)
    expect(client.__calls.create).toBe(0)

    // 首篇 append 已真正发生后，第一次 state 原子写命中注入点。
    const fault = injectPostRenameEio(statePath, () => client.__calls.append >= 1)
    let caught
    try {
      await runOnce(args)
    } catch (error) {
      caught = error
    } finally { fault.spy.mockRestore() }

    expect(fault.injected).toBe(true)
    expect(caught).toBeDefined()
    expect(caught).toEqual(eio(/^article-loop:state$/))
    expect(caught.code).toBe('persistence.aborted')
    // 下层捕获 EIO 后按自己的语义转成 state.save-failed 再抛；guard 交给 runner 的
    // cause 即这条实际被捕获到的错误（不是 EIO 原样，也不是错误消息子串判定）。
    expect(caught.cause).toBeInstanceOf(Error)
    expect(caught.cause.code).toBe('state.save-failed')
    expect(client.__calls.create).toBe(1)
    expect(client.__calls.append).toBe(1)
    expect(status.update).toBe(0)

    // 磁盘实际阶段：state.save 抛出后，runner 的 catch 里 guard 已登记故障，不再 queue.set，
    // queue 停在最近一次落盘成功的 prepared（远端 create/append 已发出、state 已登记该篇）；
    // 第二篇仍 pending。append/state 都已落盘，但本轮已被判失败关闭。
    const disk = new QueueStore(args.queueFile); disk.load()
    const first = disk.get(article.frontmatter.id)
    expect(first.stage).toBe('prepared')
    expect(disk.get('second-source').stage).toBe('pending')
    expect(disk.data.run).toBeTruthy()
    const state = new StateStore(statePath); state.load()
    expect(state.get(article.frontmatter.id).pageId).toBeTruthy()

    // 保留 stores，重开同一共享 fake：只读核对，零 create/append/update，次篇零写。
    const beforeRestart = { create: client.__calls.create, append: client.__calls.append, update: status.update }
    const restarted = await runOnce(args)
    expect(restarted.status).toBe('needs-reconciliation')
    expect(restarted.boundary.reconciliation.kind).toBe('run-intent')
    expect(restarted.entries.find(entry => entry.sourceId === 'second-source').stage).toBe('pending')
    expect(client.__calls.create).toBe(beforeRestart.create)
    expect(client.__calls.append).toBe(beforeRestart.append)
    expect(status.update).toBe(beforeRestart.update)
    expect(tempFiles(work)).toEqual([])
  })


  test('append 结果不确定时落成 needs-reconciliation，下一轮不重复相同 mutation', async () => {
    const { root } = prepareRoot({ tags: true })
    const work = makeTempDir()
    const queue = path.join(work, 'q.json')
    const stateFile = path.join(work, 'state.json')
    const journalFile = path.join(work, 'journal.json')
    const schema = { ...SCHEMA_ALLOWLIST }
    const uncertain = Object.assign(new Error('socket hang up'), { status: 503 })
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema, failAppendAt: 1, failAppendError: uncertain })
    const status = countStatusMutations(client)
    const args = {
      root, queueFile: queue, mode: 'mock', schemaAllowlist: schema, databaseId: schema.databaseId,
      stateFile, journalFile, previewOptions: PREVIEW, mediaResolver, createClient: () => client
    }

    const first = await runOnce(args)
    expect(first.entries[0].stage).toBe('pending')
    expect(client.__calls.create).toBe(0)

    const second = await runOnce(args)
    expect(second.entries[0].stage).toBe('needs-reconciliation')
    expect(second.entries[0].pageId).toBeTruthy()
    expect(client.__calls.create).toBe(1)
    expect(client.__calls.append).toBe(1)
    expect(status.update).toBe(0)

    const afterSecond = { create: client.__calls.create, append: client.__calls.append, retrieve: client.__calls.retrieve, update: status.update }

    const third = await runOnce(args)
    expect(third.entries[0].stage).toBe('needs-reconciliation')
    expect(third.entries[0].pageId).toBe(second.entries[0].pageId)
    expect(client.__calls.create).toBe(afterSecond.create)
    expect(client.__calls.append).toBe(afterSecond.append)
    expect(client.__calls.retrieve).toBe(afterSecond.retrieve)
    expect(status.update).toBe(afterSecond.update)
  })

  test('A2/A3: create+append 后回读失败 → 首篇 needs-reconciliation、整轮停、第二篇零 mutation、重启零重放', async () => {
    // 两篇待发布文章；首篇在 create+append 之后、验证回读时失败（远端已写入，结果未知）。
    const root = makeTempDir()
    const a = makeArticle({ frontmatter: { id: 'first-source', slug: 'first-slug', tags: ['创业'] } })
    const b = makeArticle({ frontmatter: { id: 'second-source', slug: 'second-slug', tags: ['marketing'] } })
    for (const [name, source] of [['one', a], ['two', b]]) {
      const target = path.join(root, name)
      fs.mkdirSync(target)
      fs.copyFileSync(source.articleFile, path.join(target, 'article.md'))
      fs.cpSync(path.join(source.dir, 'assets'), path.join(target, 'assets'), { recursive: true })
    }
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    // 只让第一次 verify 分页回读（children.list）失败：append 之后、hash 核对之前。
    let readbackFailed = false
    const realList = client.blocks.children.list.bind(client.blocks.children)
    client.blocks.children.list = async args => {
      if (!readbackFailed && client.__calls.append >= 1) {
        readbackFailed = true
        throw Object.assign(new Error('socket hang up'), { status: 503, code: 'ECONNRESET' })
      }
      return realList(args)
    }
    const args = autoArgs({ root, work, schema, client })

    // 第一轮只登记 pending 基线（两篇都需稳定性第二扫描），零远端写。
    const firstRound = await runOnce(args)
    expect(client.__calls.create).toBe(0)

    // 第二轮：首篇 create+append 成功，随后回读失败 → journal needs-recovery → 队列落
    // needs-reconciliation；此时本轮必须立即停止，第二篇零 create/append/status。
    const second = await runOnce(args)
    const stageById = Object.fromEntries(second.entries.map(entry => [entry.sourceId, entry.stage]))
    expect(second.status).toBe('needs-reconciliation')
    expect(readbackFailed).toBe(true)
    expect(client.__calls.create).toBe(1)
    expect(stageById['first-source']).toBe('needs-reconciliation')
    // 第二篇没有任何远端 mutation。
    expect(stageById['second-source']).not.toBe('published')
    expect(status.update).toBe(0)

    const journal = new JournalStore(mockJournalPath(args.journalFile)); journal.load()
    expect(journal.get('first-source').status).toBe('needs-recovery')

    // 重启：只读核对，零重放（不重复 create/append/status；第二篇本轮仍未被写入）。
    const after = { create: client.__calls.create, append: client.__calls.append, update: status.update }
    const third = await runOnce(args)
    expect(client.__calls.create).toBe(after.create)
    expect(client.__calls.append).toBe(after.append)
    expect(status.update).toBe(after.update)
    expect(third.status).toBe('needs-reconciliation')
  })

  test('create 远端已生效但响应未知：落 needs-reconciliation 且后续 once 不再 create/append', async () => {
    const { root } = prepareRoot({ tags: true })
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const uncertain = Object.assign(new Error('socket hang up'), { status: 503 })
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const realCreate = client.pages.create.bind(client.pages)
    // 模拟：create 已在共享远端生效，但返回响应丢失 → 结果不确定。
    client.pages.create = async (args) => {
      await realCreate(args)
      throw uncertain
    }
    const args = autoArgs({ root, work, schema, client })

    const first = await runOnce(args)
    expect(first.entries[0].stage).toBe('pending')
    expect(client.__calls.create).toBe(0)

    const second = await runOnce(args)
    const sourceId = second.entries[0].sourceId
    expect(second.entries[0].stage).toBe('needs-reconciliation')
    expect(second.entries[0].pageId).toBeNull()
    expect(client.__calls.create).toBe(1)
    expect(client.__calls.append).toBe(0)
    expect(status.update).toBe(0)

    // 无 page 绑定也要落持久终态；journal 保留 needs-recovery，禁止盲目重试 create。
    const store = new QueueStore(args.queueFile); store.load()
    const entry = store.data.entries[sourceId]
    expect(entry.stage).toBe('needs-reconciliation')
    expect(entry.pageId).toBeNull()
    expect(entry.databaseId).toBe(schema.databaseId)
    // runner 会把 journal 隔离到 mock 路径，和 state 一样不污染真实记录。
    const journal = new JournalStore(mockJournalPath(args.journalFile)); journal.load()
    expect(journal.get(sourceId).status).toBe('needs-recovery')

    // 后续 once 只读已持久阶段：零 create/append/status update。
    const third = await runOnce(args)
    expect(third.entries[0].stage).toBe('needs-reconciliation')
    expect(client.__calls.create).toBe(1)
    expect(client.__calls.append).toBe(0)
    expect(status.update).toBe(0)
  })

  test('publish status 已生效但响应不确定、回读成功：只读回读确认，后续 once 不重复 update', async () => {
    const { root } = prepareRoot({ tags: true })
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const uncertain = Object.assign(new Error('socket hang up'), { status: 503 })
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const countedUpdate = client.pages.update.bind(client.pages)
    client.pages.update = async (args) => {
      await countedUpdate(args) // status 已写入远端
      throw uncertain // 但响应丢失
    }
    const args = autoArgs({ root, work, schema, client })

    await runOnce(args) // 建立稳定基线
    const second = await runOnce(args)
    expect(second.entries[0].stage).toBe('published')
    expect(status.update).toBe(1)
    expect(client.__calls.create).toBe(1)

    // 回读已确认发布值 → 安全恢复；再次 once 不得重复 status update。
    const third = await runOnce(args)
    expect(third.entries[0].stage).toBe('published')
    expect(status.update).toBe(1)
    expect(client.__calls.create).toBe(1)
  })

  test('publish status 已生效但响应与回读均未知：落 needs-reconciliation 且后续 once 不重复 update', async () => {
    const { root } = prepareRoot({ tags: true })
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const uncertain = Object.assign(new Error('socket hang up'), { status: 503 })
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const countedUpdate = client.pages.update.bind(client.pages)
    const realRetrieve = client.pages.retrieve.bind(client.pages)
    let readbackArmed = false
    client.pages.update = async (args) => {
      await countedUpdate(args) // status 可能已写入远端
      readbackArmed = true
      throw uncertain // 响应未知
    }
    client.pages.retrieve = async (args) => {
      if (readbackArmed) {
        readbackArmed = false
        throw Object.assign(new Error('socket hang up'), { status: 503 })
      }
      return realRetrieve(args)
    }
    const args = autoArgs({ root, work, schema, client })

    await runOnce(args)
    const second = await runOnce(args)
    const sourceId = second.entries[0].sourceId
    expect(second.entries[0].stage).toBe('needs-reconciliation')
    expect(second.entries[0].pageId).toBeTruthy()
    expect(status.update).toBe(1)
    expect(client.__calls.create).toBe(1)

    const store = new QueueStore(args.queueFile); store.load()
    const entry = store.data.entries[sourceId]
    expect(entry.stage).toBe('needs-reconciliation')
    expect(entry.pageId).toBe(second.entries[0].pageId)

    // 外部 mutation 结果未知 → 后续 once 零同类 update/create/append。
    const after = { create: client.__calls.create, append: client.__calls.append, list: client.__calls.list, retrieve: client.__calls.retrieve, update: status.update }
    const third = await runOnce(args)
    expect(third.entries[0].stage).toBe('needs-reconciliation')
    expect(client.__calls.create).toBe(after.create)
    expect(client.__calls.append).toBe(after.append)
    expect(client.__calls.list).toBe(after.list)
    expect(client.__calls.retrieve).toBe(after.retrieve)
    expect(status.update).toBe(after.update)
  })

  test('publish-needs-confirmation 正常返回也整轮停机：首篇回读未知、次篇零 mutation、重启零重放', async () => {
    // 复现审计缺口：runPublish 以正常返回值（publish-needs-confirmation）报告「写结果未知」，
    // 旧 runner 只把它落成 needs-reconciliation 就继续循环，并清掉 run 意图，导致次篇照常发布。
    const root = makeTempDir()
    const first = makeArticle({ frontmatter: { id: 'first-source', slug: 'first-slug', tags: ['创业'] } })
    const second = makeArticle({ frontmatter: { id: 'second-source', slug: 'second-slug', tags: ['营销'] } })
    for (const [name, source] of [['one', first], ['two', second]]) {
      const target = path.join(root, name)
      fs.mkdirSync(target)
      fs.copyFileSync(source.articleFile, path.join(target, 'article.md'))
      fs.cpSync(path.join(source.dir, 'assets'), path.join(target, 'assets'), { recursive: true })
    }
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const uncertain = Object.assign(new Error('socket hang up'), { status: 503 })
    const realUpdate = client.pages.update.bind(client.pages)
    const realRetrieve = client.pages.retrieve.bind(client.pages)
    let readbackArmed = false
    client.pages.update = async (args) => {
      await realUpdate(args) // status 已在共享远端生效
      readbackArmed = true
      throw uncertain // 但更新响应未知
    }
    client.pages.retrieve = async (args) => {
      if (readbackArmed) {
        readbackArmed = false
        throw Object.assign(new Error('socket hang up'), { status: 503 }) // 回读也未知
      }
      return realRetrieve(args)
    }
    const args = autoArgs({ root, work, schema, client })

    // 第一轮只登记两篇的稳定性基线，零远端写。
    const baseline = await runOnce(args)
    expect(client.__calls.create).toBe(0)
    expect(status.update).toBe(0)

    // 第二轮：首篇 status 写后响应与回读均未知 → publish-needs-confirmation。本轮必须停机，
    // 次篇零 create/append/status；写意图保留给重启只读核对。
    const secondRound = await runOnce(args)
    const stageById = Object.fromEntries(secondRound.entries.map(entry => [entry.sourceId, entry.stage]))
    expect(secondRound.status).toBe('needs-reconciliation')
    expect(stageById['first-source']).toBe('needs-reconciliation')
    expect(status.update).toBe(1)
    expect(client.__calls.create).toBe(1)
    expect(client.__calls.append).toBe(1)
    // 次篇没有任何远端 mutation，也没有进入 synced/published。
    expect(stageById['second-source']).toBe('pending')
    expect(baseline.entries.find(entry => entry.sourceId === 'second-source').stage).toBe('pending')

    // 磁盘上写意图必须保留（不能因为正常返回而被清掉）。
    const disk = new QueueStore(args.queueFile); disk.load()
    expect(disk.data.run).toBeTruthy()

    // 重启：findInFlightIntent 以 run 意图为准，全轮只读，零重放。
    const before = {
      create: client.__calls.create,
      append: client.__calls.append,
      retrieve: client.__calls.retrieve,
      update: status.update
    }
    const restarted = await runOnce(args)
    expect(restarted.status).toBe('needs-reconciliation')
    expect(restarted.boundary.reconciliation.kind).toBe('run-intent')
    expect(client.__calls.create).toBe(before.create)
    expect(client.__calls.append).toBe(before.append)
    expect(client.__calls.retrieve).toBe(before.retrieve)
    expect(status.update).toBe(before.update)
    const reopened = new QueueStore(args.queueFile); reopened.load()
    expect(reopened.data.run).toBeTruthy()
  })

  test('确定性 preflight 错误即使码含 recovery/incomplete 也只 blocked，journal 不置 needs-recovery，修正后可再次 once 推进', async () => {
    const { root } = prepareRoot({ tags: true })
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const realRetrieveDb = client.databases.retrieve.bind(client.databases)
    // 逐次消耗：'fail' 返回结构异常的 schema 对象——访问 properties 时抛确定性错误，
    // 错误码故意含 recovery/incomplete；其余放行真实 schema。
    let preflightPlan = []
    client.databases.retrieve = async (args) => {
      const step = preflightPlan.shift()
      if (step === 'fail') {
        return {
          id: schema.databaseId,
          object: 'database',
          get properties () {
            throw Object.assign(new Error('schema recovery incomplete input'), { code: 'schema-recovery-incomplete-input' })
          }
        }
      }
      return realRetrieveDb(args)
    }
    const args = autoArgs({ root, work, schema, client })

    // 第一轮：建立稳定基线，不写远端。
    const first = await runOnce(args)
    expect(first.entries[0].stage).toBe('pending')
    expect(client.__calls.create).toBe(0)

    const sourceId = first.entries[0].sourceId
    // 第二轮：auto-runner preflight 放行，runSync preflight 抛确定性 schema 错误。
    // 未发生任何 mutation，journal 也没有该来源记录，不得升级成不确定终态。
    preflightPlan = [undefined, 'fail']
    const blocked = await runOnce(args)
    expect(blocked.entries[0].stage).toBe('blocked')
    expect(blocked.entries[0].pageId).toBeNull()
    expect(client.__calls.create).toBe(0)
    expect(client.__calls.append).toBe(0)
    expect(status.update).toBe(0)

    const journal = new JournalStore(mockJournalPath(args.journalFile)); journal.load()
    expect(journal.get(sourceId)).toBeNull()

    // 仍用坏输入再跑一次：保持 blocked（可重试、未被终态锁死），依旧零 mutation。
    // 关键回归：本轮不再手工清 cache；auto-runner 仍要因 queue stage=blocked 重新
    // 产出 prepare，只是坏输入让它再次失败、不推进。
    preflightPlan = [undefined, 'fail']
    const stillBlocked = await runOnce(args)
    expect(stillBlocked.entries[0].stage).toBe('blocked')
    expect(client.__calls.create).toBe(0)
    expect(status.update).toBe(0)

    // 修正输入（preflight 恢复正常）：不触碰 queue/cache 内部字段，单次 runOnce
    // 自动重新产出 prepare 并推进到 published，且只 create 一次。
    preflightPlan = []
    const recovered = await runOnce(args)
    expect(recovered.entries[0].stage).toBe('published')
    expect(recovered.entries[0].pageId).toBeTruthy()
    expect(client.__calls.create).toBe(1)
    expect(status.update).toBe(1)
  })

  test('多文章隔离：单篇 preflight 阻断不拖累另一篇，修复后自然重试且不需手工改 cache', async () => {
    const root = makeTempDir()
    const articleA = makeArticle({
      frontmatter: {
        id: 'article-multi-a',
        slug: 'multi-a',
        cover: 'assets/cover-a.jpg',
        tags: ['创业']
      },
      assets: { 'cover-a.jpg': 'cover-a', 'chart-a.png': 'chart-a' },
      body: '## A\n\n正文 A。\n\n![a](assets/chart-a.png)\n'
    })
    const articleB = makeArticle({
      frontmatter: {
        id: 'article-multi-b',
        slug: 'multi-b',
        cover: 'assets/cover-b.jpg',
        tags: ['marketing']
      },
      assets: { 'cover-b.jpg': 'cover-b', 'chart-b.png': 'chart-b' },
      body: '## B\n\n正文 B。\n\n![b](assets/chart-b.png)\n'
    })
    for (const [name, source] of [['a', articleA], ['b', articleB]]) {
      const target = path.join(root, name)
      fs.mkdirSync(target)
      fs.copyFileSync(source.articleFile, path.join(target, 'article.md'))
      fs.cpSync(path.join(source.dir, 'assets'), path.join(target, 'assets'), { recursive: true })
    }

    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const realRetrieveDb = client.databases.retrieve.bind(client.databases)
    let preflightPlan = []
    client.databases.retrieve = async (args) => {
      const step = preflightPlan.shift()
      if (step === 'fail') {
        return {
          id: schema.databaseId,
          object: 'database',
          get properties () {
            throw Object.assign(new Error('schema recovery incomplete input'), { code: 'schema-recovery-incomplete-input' })
          }
        }
      }
      return realRetrieveDb(args)
    }
    const args = autoArgs({ root, work, schema, client })

    // 第一轮：两篇都只登记 pending 基线，不碰远端。
    const first = await runOnce(args)
    expect(first.entries.every(entry => entry.stage === 'pending')).toBe(true)
    expect(client.__calls.create).toBe(0)

    // 第二轮：目录名 a 先处理；只让 a 的 auto-runner preflight 确定性失败，
    // b 独立继续 create→append→publish。
    preflightPlan = ['fail']
    const second = await runOnce(args)
    const stageById = Object.fromEntries(second.entries.map(entry => [entry.sourceId, entry.stage]))
    expect(stageById['article-multi-a']).toBe('blocked')
    expect(stageById['article-multi-b']).toBe('published')
    expect(client.__calls.create).toBe(1)
    expect(status.update).toBe(1)

    // a 的失败发生在任何远端写之前：journal 无记录，也没有多余的 create。
    const journal = new JournalStore(mockJournalPath(args.journalFile)); journal.load()
    expect(journal.get('article-multi-a')).toBeNull()

    // 修复 a 的输入：不改 queue/cache 内部字段，单次 runOnce 只推进 a；
    // 已 published 的 b 不重复 create/append/status update。
    preflightPlan = []
    const recovered = await runOnce(args)
    const recoveredStage = Object.fromEntries(recovered.entries.map(entry => [entry.sourceId, entry.stage]))
    expect(recoveredStage['article-multi-a']).toBe('published')
    expect(recoveredStage['article-multi-b']).toBe('published')
    expect(client.__calls.create).toBe(2)
    expect(status.update).toBe(2)
  })

  test('queue atomicWrite 崩溃点：beforeRename 原文件不变，afterRename 新阶段可重开且重启零 mutation', async () => {
    const entry = { sourceId: 'x', snapshotHash: 'a'.repeat(64), contentHash: 'b'.repeat(64), assetsHash: 'c'.repeat(64), stage: 'candidate' }

    // beforeRename 崩溃：临时文件已写出但未 rename，原队列保持完整，无 temp 残留。
    const dir = makeTempDir()
    const file = path.join(dir, 'q.json')
    const store = new QueueStore(file); store.load(); store.set(entry)
    const original = fs.readFileSync(file, 'utf8')
    const crashBefore = new QueueStore(file, { beforeRename() { throw new Error('before-rename-crash') } })
    crashBefore.load()
    expect(() => crashBefore.set({ ...entry, stage: 'prepared' })).toThrow('before-rename-crash')
    expect(fs.readFileSync(file, 'utf8')).toBe(original)
    expect(tempFiles(dir)).toEqual([])

    // afterRename 崩溃：rename 已成功但调用方拿到异常；新文件必须可重开，记录已写阶段。
    const { root } = prepareRoot({ tags: true })
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const status = countStatusMutations(client)
    const args = autoArgs({ root, work, schema, client })

    const seeded = await runOnce(args)
    expect(seeded.entries[0].stage).toBe('pending')
    expect(client.__calls.create).toBe(0)

    const seededStore = new QueueStore(args.queueFile); seededStore.load()
    const pendingEntry = seededStore.data.entries[seeded.entries[0].sourceId]
    const crashAfter = new QueueStore(args.queueFile, { afterRename() { throw new Error('after-rename-crash') } })
    crashAfter.load()
    expect(() =>
      crashAfter.set({ ...pendingEntry, stage: 'synced', pageId: 'mock-page-9000' })
    ).toThrow('after-rename-crash')

    const reopened = new QueueStore(args.queueFile); reopened.load()
    const written = reopened.data.entries[pendingEntry.sourceId]
    expect(written.stage).toBe('synced')
    expect(written.pageId).toBe('mock-page-9000')
    expect(tempFiles(work)).toEqual([])

    // 重启只读取已写阶段：零 create/append/status update。
    const before = { create: client.__calls.create, append: client.__calls.append, update: status.update }
    const restarted = await runOnce(args)
    expect(restarted.entries[0].stage).toBe('synced')
    expect(client.__calls.create).toBe(before.create)
    expect(client.__calls.append).toBe(before.append)
    expect(status.update).toBe(before.update)
  })

  test('损坏队列失败关闭且不被重置', async () => {
    const root = makeTempDir()
    const queue = path.join(makeTempDir(), 'q.json')
    fs.writeFileSync(queue, '{not json')
    await expect(runOnce({ root, queueFile: queue, mode: 'mock', databaseId: SCHEMA_ALLOWLIST.databaseId })).rejects.toBeInstanceOf(QueueError)
    expect(fs.readFileSync(queue, 'utf8')).toBe('{not json')
  })
})


describe('工作文件锁：runner 与 CLI 同路径同协议', () => {
  const { acquireWriteLock, runCli, writeIntentPaths } = require('../index')
  const { acquireWorkLocks } = require('../lib/work-lock')
  const { mockStatePath } = require('../lib/state')

  function runnerArgs({ root, queueFile, stateFile, journalFile, client, tagger }) {
    return {
      root,
      queueFile,
      mode: 'mock',
      databaseId: SCHEMA_ALLOWLIST.databaseId,
      stateFile,
      journalFile,
      previewOptions: PREVIEW,
      mediaResolver,
      tagger,
      createClient: () => client
    }
  }

  test('同 state 不同 queue：runner 拿到锁才开始 prepare，竞争者零 tagger 副作用', async () => {
    // 原稳定基线无 tags：本轮 prepare 会在异步段调用 tagger，其时 runner 必须已持有 state/queue 锁。
    const { root } = prepareRoot({ tags: false, frontmatter: { id: 'article-lock-a', slug: 'lock-a' } })
    const work = makeTempDir()
    const stateFile = path.join(work, 'state.json')
    const journalFile = path.join(work, 'journal.json')
    const queueA = path.join(work, 'a.json')
    const queueB = path.join(work, 'b.json')
    const stateLock = `${mockStatePath(stateFile)}.lock`
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const observedAtTagger = { stateLock: null, queueLock: null }
    let releaseFirst
    const held = new Promise(resolve => { releaseFirst = resolve })
    // tagger 只在真正调用时的异步窗口里让出，供竞争者在同一时间窗口内尝试。
    let firstCall = true
    const taggerA = async () => {
      observedAtTagger.stateLock = fs.existsSync(stateLock)
      observedAtTagger.queueLock = fs.existsSync(`${queueA}.lock`)
      if (firstCall) { firstCall = false; await held }
      return ['创业']
    }
    let taggerBCalls = 0
    const taggerB = async () => { taggerBCalls += 1; return ['创业'] }
    const argsA = runnerArgs({ root, queueFile: queueA, stateFile, journalFile, client, tagger: taggerA })
    const argsB = runnerArgs({ root, queueFile: queueB, stateFile, journalFile, client, tagger: taggerB })
    await runOnce(argsA) // 第一轮只登记基线

    const roundA = runOnce(argsA)
    for (let i = 0; i < 400 && observedAtTagger.stateLock === null; i += 1) await new Promise(resolve => setTimeout(resolve, 5))
    expect(observedAtTagger).toEqual({ stateLock: true, queueLock: true })
    // A 持有同一物理 state 锁时，B（不同 queue、同 state）在任何 prepare/tagger 之前失败关闭。
    // 同进程竞争由持有表立即判 lock.conflict（仍是 fail closed，且不会误删 A 的磁盘锁）。
    await expect(runOnce(argsB)).rejects.toMatchObject({ code: 'lock.conflict' })
    expect(taggerBCalls).toBe(0)
    expect(fs.existsSync(queueB)).toBe(false)
    releaseFirst()
    const resultA = await roundA
    expect(resultA.entries).toHaveLength(1)
    expect(fs.existsSync(stateLock)).toBe(false)
    expect(fs.existsSync(`${queueA}.lock`)).toBe(false)
  })

  test('runner 保留 queue 锁：同 queue 竞争者先被队列锁拒绝', async () => {
    // 未稳定基线就已完成一次 once，tagger 会在本轮 prepare 立即被调用。
    const { root } = prepareRoot({ tags: false, frontmatter: { id: 'article-lock-q', slug: 'lock-q' } })
    const work = makeTempDir()
    const stateFile = path.join(work, 'state.json')
    const journalFile = path.join(work, 'journal.json')
    const queueFile = path.join(work, 'q.json')
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    // 竞争者与前者同 queue（state 路径写字面不同、但同一物理文件）：必须是队列锁先拒绝。
    const args = runnerArgs({ root, queueFile, stateFile, journalFile, client, tagger: async () => ['创业'] })
    await runOnce(args) // 第一轮只登记不稳定基线
    const competitor = { ...args, stateFile: path.join(work, '.', 'state.json') }
    let observed = null
    let releaseFirst
    let taggerEntered = false
    const held = new Promise(resolve => { releaseFirst = resolve })
    const first = runOnce({
      ...args,
      tagger: async () => {
        if (!taggerEntered) { taggerEntered = true; await held }
        return ['创业']
      }
    })
    for (let i = 0; i < 400 && !taggerEntered; i += 1) await new Promise(resolve => setTimeout(resolve, 5))
    expect(taggerEntered).toBe(true)
    expect(fs.existsSync(`${queueFile}.lock`)).toBe(true)
    try { await runOnce(competitor) } catch (error) { observed = error }
    // 两个工作文件的锁都用同一协议；竞争者在字典序第一个锁（state）即被拒绝
    // （同进程已持有同一物理 state 锁 → lock.conflict）。
    expect(observed).toMatchObject({ code: 'lock.conflict' })
    releaseFirst()
    const result = await first
    expect(result.entries).toHaveLength(1)
    expect(fs.existsSync(`${queueFile}.lock`)).toBe(false)
  })

  test('释放只认 owner：runner 结束不误删被接管的锁，旧锁不自动清理', async () => {
    const { root } = prepareRoot({ tags: false, frontmatter: { id: 'article-lock-owner', slug: 'lock-owner' } })
    const work = makeTempDir()
    const stateFile = path.join(work, 'state.json')
    const schema = { ...SCHEMA_ALLOWLIST }
    const stateLock = `${mockStatePath(stateFile)}.lock`
    const args = { ...autoArgs({ root, work, schema }), tagger: async () => ['创业'] }
    // 每轮使用独立 client：runner 会在客户端上包一层计数，跨轮复用会把包装叠加成多次。
    let currentClient = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const roundArgs = () => ({ ...args, createClient: () => currentClient })
    await runOnce(roundArgs()) // 不稳定基线，不触远端
    // 模拟锁在 runner 收尾前被接管（nonce 不同）：publish 的 status 更新后立刻替换锁。
    currentClient = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const realUpdate = currentClient.pages.update.bind(currentClient.pages)
    currentClient.pages.update = async (updateArgs) => {
      const result = await realUpdate(updateArgs)
      fs.writeFileSync(stateLock, JSON.stringify({ nonce: 'other-owner', pid: 1 }))
      return result
    }
    const published = await runOnce(roundArgs())
    expect(published.entries[0].stage).toBe('published')
    // 新一轮 runner 释放时 nonce 不符 → 不删，费用由接管者/人工核对。
    expect(fs.readFileSync(stateLock, 'utf8')).toContain('other-owner')

    // 旧锁存在时没有自动清理：再次 once 直接失败关闭，未产生第二次 prepare。上一轮 runner
    // 的释放因 nonce 不符失败，本进程的持有登记保留 → 同进程冲突（仍是 fail closed）。
    let secondTagger = 0
    await expect(runOnce({ ...roundArgs(), tagger: async () => { secondTagger += 1; return ['创业'] } })).rejects.toMatchObject({ code: 'lock.conflict' })
    expect(secondTagger).toBe(0)
    expect(fs.existsSync(stateLock)).toBe(true)
    fs.unlinkSync(stateLock)
  })

  test('CLI 双向竞争：CLI 写锁挡住 runner，runner 写锁期间 CLI 写入被拒，零 client 副作用', async () => {
    const { loadArticle } = require('../lib/article')
    // CLI sync 夹具需要有 tags（否则在锁之后因 article.missing-field 阻断，client 不会被调用）。
    const { root } = prepareRoot({ frontmatter: { id: 'article-lock-cli', slug: 'lock-cli' } })
    const articleDir = path.join(root, 'one')
    const work = makeTempDir()
    const stateFile = path.join(work, 'state.json')
    const journalFile = path.join(work, 'journal.json')
    const queueFile = path.join(work, 'q.json')
    const schemaFile = path.join(work, 'schema.json')
    // C2 的 CLI sync 夹具无论新稿旧稿都只走 dry-run 记录，不做远端写；这里验证的是锁边界。
    fs.writeFileSync(schemaFile, JSON.stringify(SCHEMA_ALLOWLIST))
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const argv = [
      'sync', articleDir, '--state', stateFile, '--journal', journalFile,
      '--schema', schemaFile, '--mock', '--write', '--confirm-write',
      loadArticle(articleDir).frontmatter.id, '--json'
    ]
    const stateLock = `${mockStatePath(stateFile)}.lock`
    const queueLock = `${path.resolve(queueFile)}.lock`
    const journalLock = `${mockJournalPath(journalFile)}.lock`
    const lockCodes = report => report.diagnostics.map(d => d.code).filter(code => code.startsWith('lock.'))
    const autoArgv = ['auto', '--once', '--root', root, '--queue', queueFile, '--state', stateFile, '--journal', journalFile, '--mock', '--json']

    // 方向一：CLI sync 持锁（同一 <state>.lock），runner 与 CLI 写入都在 prepare/client 之前拒绝。
    let cliClientCalls = 0
    let taggerCalls = 0
    const release = acquireWriteLock(mockStatePath(stateFile))
    try {
      const blockedAuto = await runCli(autoArgv, {}, {
        createClient: () => { cliClientCalls += 1; return client },
        tagger: async () => { taggerCalls += 1; return ['创业'] }
      })
      expect(blockedAuto.exitCode).toBe(2)
      // 同进程已持同一物理 state 锁 → lock.conflict；不是 lock.busy 也不算放行。
      expect(lockCodes(blockedAuto.report)).toEqual(['lock.conflict'])
      expect(cliClientCalls).toBe(0)
      expect(taggerCalls).toBe(0)
      expect(fs.existsSync(queueFile)).toBe(false)
      expect(fs.existsSync(queueLock)).toBe(false)
      expect(fs.existsSync(journalLock)).toBe(false)
      const blockedCli = await runCli(autoArgv, {}, {
        createClient: () => { cliClientCalls += 1; return client },
        tagger: async () => { taggerCalls += 1; return ['创业'] }
      })
      expect(blockedCli.exitCode).toBe(2)
      expect(lockCodes(blockedCli.report)).toEqual(['lock.conflict'])
      expect(cliClientCalls).toBe(0)
      expect(taggerCalls).toBe(0)
    } finally {
      release()
    }
    expect(fs.existsSync(stateLock)).toBe(false)

    // 方向二：runner 持锁窗口内 CLI 写入被拒（直接以 runner 同路径同协议的锁占住窗口，
    // 不依赖 mock 调用中的重入时序）。
    let cliDuringRunner = 0
    const holding = acquireWriteLock(mockStatePath(stateFile))
    try {
      const blocked = await runCli(argv, {}, { createClient: () => { cliDuringRunner += 1; return client }, mediaResolver })
      expect(blocked.exitCode).toBe(2)
      expect(lockCodes(blocked.report)).toEqual(['lock.conflict'])
      expect(cliDuringRunner).toBe(0)
    } finally {
      expect(holding()).toBe(true)
    }
    expect(fs.existsSync(stateLock)).toBe(false)

    // 方向三：CLI `auto --mock` 在 runner 全程持锁窗口内运行（含最后一次落盘与 releaseAll），
    // 由 client.create 观察三把锁都在磁盘上；CLI 自身不提前创建任何锁。
    // 由 mock queue 原子保存观察：runner 在持锁窗口内每推进一个阶段都会落盘队列
    // （最后一次落盘到 releaseAll 之间仍全程持锁）。atomicWrite 是模块导出的普通函数，
    // 直接以模块对象持有原实现，避免 unbound method。
    let locksDuringSave = null
    const observingClient = createNotionMockClient({ databaseId: schema.databaseId, schema })
    // 以 queue 原子写入真正的 rename 边界观察（queue.js 在 require 时已解构 atomicWrite，
    // 之后替换模块导出不会影响已绑定引用；renameSync 才是「新内容生效」的时刻）。
    const realRename = fs.renameSync
    const renameSpy = jest.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (typeof to === 'string' && path.resolve(to) === path.resolve(queueFile)) {
        locksDuringSave = {
          queue: fs.existsSync(queueLock),
          state: fs.existsSync(stateLock),
          journal: fs.existsSync(journalLock)
        }
      }
      return realRename(from, to)
    })
    const autoDone = await runCli(autoArgv, {}, {
      createClient: () => observingClient,
      tagger: async () => ['创业'],
      mediaResolver
    })
    renameSpy.mockRestore()
    expect(autoDone.exitCode).toBe(0)
    expect(locksDuringSave).toEqual({ queue: true, state: true, journal: true })
    for (const lockPath of [queueLock, stateLock, journalLock]) {
      expect(fs.existsSync(lockPath)).toBe(false)
    }

    // 方向四（竞争仍 fail closed）：runner 持锁窗口内 CLI auto 被拒，零 tagger/client。
    const args = autoArgs({ root, work, schema, client })
    await runOnce({ ...args, tagger: async () => ['创业'] })
    let duringAutoTagger = 0
    let duringAutoClients = 0
    const releasing = acquireWriteLock(mockStatePath(stateFile))
    try {
      const duringAuto = await runCli(autoArgv, {}, {
        createClient: () => { duringAutoClients += 1; return client },
        tagger: async () => { duringAutoTagger += 1; return ['创业'] }
      })
      expect(duringAuto.exitCode).toBe(2)
      expect(lockCodes(duringAuto.report)).toEqual(['lock.conflict'])
    } finally {
      expect(releasing()).toBe(true)
    }
    expect(duringAutoTagger).toBe(0)
    expect(duringAutoClients).toBe(0)
    expect(fs.existsSync(stateLock)).toBe(false)

    // 正常路径：锁全部释放后 CLI 写入可继续并看到 runner 留下的 mock state。
    const during = await runCli(argv, {}, { createClient: () => { cliDuringRunner += 1; return client }, mediaResolver })
    expect(lockCodes(during.report)).toEqual([])
    expect(cliDuringRunner).toBe(1)

    const resumed = await runCli(argv, {}, { createClient: () => client, mediaResolver })
    // 本 C2 夹具的 CLI sync 对已有条目只做 dry-run 报告（不扩展写入阶段）；这里只证明
    // 锁释放后 CLI 能正常进入并读出 runner 留下的 mock state，不再被锁拒绝。
    expect(lockCodes(resumed.report)).toEqual([])
    expect(resumed.report.state).not.toBeNull()
    expect(fs.existsSync(mockStatePath(stateFile))).toBe(true)
  })

  test('拒绝扫描根内工作文件、物理别名与锁碰撞，且零副作用', async () => {
    const { root } = prepareRoot({ tags: false, frontmatter: { id: 'article-lock-collide', slug: 'lock-collide' } })
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    let taggerCalls = 0
    const tagger = async () => { taggerCalls += 1; return ['创业'] }

    // 1) queue / state / journal 任一位于扫描根内（会与文章/素材混在一起）都拒绝。
    for (const slot of ['queueFile', 'stateFile', 'journalFile']) {
      const inside = path.join(root, `work-inside-${slot}.json`)
      const files = {
        queueFile: path.join(makeTempDir(), 'q.json'),
        stateFile: path.join(makeTempDir(), 'state.json'),
        journalFile: path.join(makeTempDir(), 'journal.json')
      }
      files[slot] = inside
      await expect(runOnce(runnerArgs({ root, ...files, client, tagger }))).rejects.toMatchObject({ code: 'work.path-inside-root' })
      expect(fs.existsSync(inside)).toBe(false)
    }

    // 2) queue 与 state 词法不同但同一物理文件（hardlink），经 CLI 同协议入口拒绝。
    const dir = makeTempDir()
    const stateFile = path.join(dir, 'state.json')
    const queueFile = path.join(dir, 'q.json')
    fs.writeFileSync(stateFile, '{}')
    fs.linkSync(stateFile, queueFile)
    expect(() => acquireWriteLock(queueFile, { aliases: [stateFile] })).toThrow(/物理文件|硬链接/)
    expect(fs.existsSync(`${queueFile}.lock`)).toBe(false)
    fs.unlinkSync(queueFile)
    // 合法队列 + state 是队列的 hardlink：runner 在锁绑定阶段拒绝，不会读到队列后继续写。
    const work1 = makeTempDir()
    const q1 = path.join(work1, 'q.json')
    new QueueStore(q1).save()
    const s1 = path.join(work1, 'state.json')
    fs.linkSync(q1, s1)
    await expect(runOnce(runnerArgs({ root, queueFile: q1, stateFile: s1, journalFile: path.join(work1, 'j.json'), client, tagger }))).rejects.toMatchObject({ code: 'work.lock-collision' })
    expect(fs.readdirSync(work1).sort()).toEqual(['q.json', 'state.json'])

    // 3) symlink 别名（指向同一 state）。Windows 普通账户无 symlink 权限时跳过文件型
    // symlink，仍覆盖下面的目录型祖先别名。
    const linked = path.join(makeTempDir(), 'state-link.json')
    let fileSymlink = true
    try { fs.symlinkSync(stateFile, linked) } catch (_) { fileSymlink = false }
    if (fileSymlink) {
      expect(() => acquireWriteLock(linked, { aliases: [stateFile] })).toThrow(/别名|物理文件|硬链接/)
      await expect(runOnce(runnerArgs({ root, queueFile: path.join(dir, 'q2.json'), stateFile: linked, journalFile: path.join(dir, 'j3.json'), client, tagger }))).rejects.toMatchObject({ code: 'work.lock-collision' })
    }

    // 4) 不存在的 journal 路径的祖先目录是 symlink 别名：无法安全绑定，拒绝。
    const realDir = makeTempDir()
    const linkDir = path.join(dir, 'link-dir')
    let dirSymlink = true
    try { fs.symlinkSync(realDir, linkDir, 'dir') } catch (_) { dirSymlink = false }
    if (dirSymlink) {
      await expect(runOnce(runnerArgs({ root, queueFile: path.join(dir, 'q3.json'), stateFile: path.join(realDir, 'state.json'), journalFile: path.join(linkDir, 'journal.json'), client, tagger }))).rejects.toMatchObject({ code: 'work.lock-unsafe' })
    }

    // 5) 工作文件的 lock 是 hardlink 指向工作文件本身：锁碰撞，不清旧锁。
    //    runner 的 state 是 mock 隔离路径（state.mock.json），以该路径构造。
    const work2 = makeTempDir()
    const lockTarget = mockStatePath(path.join(work2, 'state.json'))
    fs.writeFileSync(lockTarget, '{}')
    fs.linkSync(lockTarget, `${lockTarget}.lock`)
    await expect(runOnce(runnerArgs({ root, queueFile: path.join(work2, 'q.json'), stateFile: path.join(work2, 'state.json'), journalFile: path.join(work2, 'j.json'), client, tagger }))).rejects.toMatchObject({ code: 'work.lock-collision' })
    expect(fs.existsSync(`${lockTarget}.lock`)).toBe(true)
    expect(fs.statSync(lockTarget).nlink).toBe(2)

    // 6) 已存在的 queue 旧锁不会被自动清理，直接 busy。
    const work3 = makeTempDir()
    const queue3 = path.join(work3, 'q.json')
    fs.writeFileSync(`${queue3}.lock`, JSON.stringify({ nonce: 'stale', pid: 999999 }))
    await expect(runOnce(runnerArgs({ root, queueFile: queue3, stateFile: path.join(work3, 'state.json'), journalFile: path.join(work3, 'j.json'), client, tagger }))).rejects.toMatchObject({ code: 'lock.busy' })
    expect(fs.existsSync(`${queue3}.lock`)).toBe(true)

    // 7) 以点开头的根内子目录（`..private` / `.foo`）必须按「根内」拒绝：不能用 startsWith('..')
    //    把 `..private` 误判成上溯。runner 实际写入前失败关闭，扫描根下不新建任何目录/文件。
    for (const dirName of ['..private', '.foo']) {
      const insideDir = path.join(root, dirName)
      const q = path.join(insideDir, 'queue.json')
      let observed = null
      try {
        await runOnce(runnerArgs({
          root,
          queueFile: q,
          stateFile: path.join(insideDir, 'state.json'),
          journalFile: path.join(insideDir, 'journal.json'),
          client,
          tagger
        }))
      } catch (error) { observed = error }
      expect(observed).toMatchObject({ code: 'work.path-inside-root' })
      expect(fs.existsSync(insideDir)).toBe(false)
      expect(fs.existsSync(q)).toBe(false)
    }
    const { assertOutsideRoot } = require('../lib/work-lock')
    expect(() => assertOutsideRoot(path.join(root, '..private', 'work.json'), root)).toThrow(/扫描根/)
    expect(() => assertOutsideRoot(path.join(root, '.foo', 'work.json'), root)).toThrow(/扫描根/)
    expect(() => assertOutsideRoot(path.join(root, 'nested', 'work.json'), root)).toThrow(/扫描根/)
    const sibling = path.join(path.dirname(root), `sibling-${path.basename(root)}`)
    expect(() => assertOutsideRoot(sibling, root)).not.toThrow()

    expect(taggerCalls).toBe(0)
    expect(client.__calls.create).toBe(0)
  })

  test('CLI sync 的 --state 与 --journal 同基路径：mock 变换后落成同一物理文件，在 client/文件写入前判 work.lock-collision', async () => {
    const { loadArticle } = require('../lib/article')
    const { root } = prepareRoot({ frontmatter: { id: 'article-lock-samebase', slug: 'lock-samebase' } })
    const articleDir = path.join(root, 'one')
    const work = makeTempDir()
    const schemaFile = path.join(work, 'schema.json')
    fs.writeFileSync(schemaFile, JSON.stringify(SCHEMA_ALLOWLIST))
    // 同一基路径：mock 变换后 state.mock.json 同时被当 state 与 journal，后写会覆写前写。
    const sharedBase = path.join(work, 'publish.json')
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const argv = [
      'sync', articleDir, '--state', sharedBase, '--journal', sharedBase,
      '--schema', schemaFile, '--mock', '--write', '--confirm-write',
      loadArticle(articleDir).frontmatter.id, '--json'
    ]
    let clientCalls = 0
    let mediaCalls = 0
    const blocked = await runCli(argv, {}, {
      createClient: () => { clientCalls += 1; return client },
      mediaResolver: (item) => { mediaCalls += 1; return mediaResolver(item) }
    })
    expect(blocked.exitCode).toBe(2)
    const blockedCodes = blocked.report.diagnostics.map(d => d.code)
    // 同基路径在 mock 变换后是同一物理文件：现在由 assertWorkFilesDisjoint 在取锁前
    // 显式判成 work.lock-collision，而不是靠「第二次 acquire 才发现重复持有」兜底。
    expect(blockedCodes).toContain('work.lock-collision')
    // client 创建、文件读写都在失败关闭之后：无 client、无素材解析、磁盘上没有 mock 文件。
    expect(clientCalls).toBe(0)
    expect(mediaCalls).toBe(0)
    expect(fs.existsSync(mockStatePath(sharedBase))).toBe(false)
    expect(fs.existsSync(`${mockStatePath(sharedBase)}.lock`)).toBe(false)
    // 同样形状经 auto runner 入口（状态与 journal 同基）：也在 prepare/client 之前拒绝。
    // 现在由集合校验显式判成 work.lock-collision（不再依赖重复取锁兜底）。
    await expect(runOnce(runnerArgs({
      root,
      queueFile: path.join(work, 'q.json'),
      stateFile: sharedBase,
      journalFile: sharedBase,
      client,
      tagger: async () => ['创业']
    }))).rejects.toMatchObject({ code: 'work.lock-collision' })
    expect(fs.existsSync(path.join(work, 'q.json'))).toBe(false)
  })

  test('同进程重复获取同一物理锁直接 lock.conflict：不继承、不产生假释放', () => {
    const dir = makeTempDir()
    const file = path.join(dir, 'state.json')
    const outer = acquireWriteLock(file)
    try {
      // 词法别名（`./`、`..` 往返）落到同一物理工作文件，也必须冲突。
      const alias = path.join(dir, 'nested', '..', '.', 'state.json')
      expect(() => acquireWriteLock(alias)).toThrow(/重复获取/)
      try { acquireWriteLock(file) } catch (error) { expect(error.code).toBe('lock.conflict') }
      // 冲突不会替换 owner：磁盘锁仍是 outer 的 nonce。
      expect(fs.existsSync(`${file}.lock`)).toBe(true)
    } finally {
      expect(outer()).toBe(true)
    }
    expect(fs.existsSync(`${file}.lock`)).toBe(false)
    // 释放后同一进程可以正常再次获取（冲突只发生在持有期间）。
    const again = acquireWriteLock(file)
    expect(again()).toBe(true)
  })

  test('runner 以 root/../work 形式的字面路径启动时，与已持同一 state 锁的竞争者仍冲突', async () => {
    const { root } = prepareRoot({ tags: false, frontmatter: { id: 'article-lock-alias', slug: 'lock-alias' } })
    const work = makeTempDir()
    const stateFile = path.join(work, 'state.json')
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const release = acquireWriteLock(mockStatePath(stateFile))
    let taggerCalls = 0
    try {
      // 字面不同（经子目录 `..` 往返）但同一物理文件：同一进程已持有 → lock.conflict，
      // 不得当作「另一把锁」放行，更不得把外层锁「继承」后提前释放。
      const aliasedState = path.join(work, 'tmp-sub', '..', 'state.json')
      await expect(runOnce(runnerArgs({
        root,
        queueFile: path.join(work, 'q.json'),
        stateFile: aliasedState,
        journalFile: path.join(work, 'j.json'),
        client,
        tagger: async () => { taggerCalls += 1; return ['创业'] }
      }))).rejects.toMatchObject({ code: 'lock.conflict' })
    } finally {
      release()
    }
    expect(taggerCalls).toBe(0)
    expect(fs.existsSync(path.join(work, 'q.json'))).toBe(false)
  })

  test('扫描根内的 `..` 往返路径（root/../root 内）仍判 work.path-inside-root', async () => {
    const { root } = prepareRoot({ tags: false, frontmatter: { id: 'article-lock-dotdot', slug: 'lock-dotdot' } })
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    let taggerCalls = 0
    // `root/one/../private/queue.json` 词法上看起来在子目录外，解析后仍落在扫描根内。
    const sneaky = path.join(root, 'one', '..', 'private', 'queue.json')
    await expect(runOnce(runnerArgs({
      root,
      queueFile: sneaky,
      stateFile: path.join(makeTempDir(), 'state.json'),
      journalFile: path.join(makeTempDir(), 'j.json'),
      client,
      tagger: async () => { taggerCalls += 1; return ['创业'] }
    }))).rejects.toMatchObject({ code: 'work.path-inside-root' })
    expect(fs.existsSync(sneaky)).toBe(false)
    expect(fs.existsSync(path.join(root, 'private'))).toBe(false)
    expect(taggerCalls).toBe(0)
  })

  test('锁初始化失败（fsync/owner 未持久化）不残留锁，报 init-failed 后可立即重试', () => {
    const dir = makeTempDir()
    const file = path.join(dir, 'state.json')
    const lockPath = `${path.resolve(file)}.lock`
    const spy = jest.spyOn(fs, 'fsyncSync').mockImplementationOnce(() => {
      const error = new Error('EIO: simulated fsync failure')
      error.code = 'EIO'
      throw error
    })
    try {
      let observed = null
      try { acquireWriteLock(file) } catch (error) { observed = error }
      expect(observed).toMatchObject({ code: 'lock.init-failed' })
    } finally {
      spy.mockRestore()
    }
    // 本 owner 的空残留可核验 → 清理；否则后续竞争者会被永久 busy。
    expect(fs.existsSync(lockPath)).toBe(false)
    const retry = acquireWriteLock(file)
    expect(fs.existsSync(lockPath)).toBe(true)
    expect(retry()).toBe(true)
    expect(fs.existsSync(lockPath)).toBe(false)
  })

  test('锁初始化失败后残留若已属异主（内容被他人写入）则保留，不删也不放行', () => {
    const dir = makeTempDir()
    const file = path.join(dir, 'state.json')
    const lockPath = `${path.resolve(file)}.lock`
    // 模拟：create 成功后写内容/fsync 失败，同时窗口内另一 owner 写入自己的 nonce。
    const spy = jest.spyOn(fs, 'fsyncSync').mockImplementationOnce(() => {
      fs.writeFileSync(lockPath, JSON.stringify({ nonce: 'foreign-owner', pid: 42 }))
      throw new Error('EIO')
    })
    try {
      expect(() => acquireWriteLock(file)).toThrow(/初始化失败/)
    } finally {
      spy.mockRestore()
    }
    expect(fs.readFileSync(lockPath, 'utf8')).toContain('foreign-owner')
    expect(() => acquireWriteLock(file)).toThrow(/写入锁已存在/)
    expect(fs.existsSync(lockPath)).toBe(true)
    fs.unlinkSync(lockPath)
  })

  test('锁初始化失败时空白锁不凭内容认领：无法确证归属则保留并提示，不删异主空锁', () => {
    const dir = makeTempDir()
    const file = path.join(dir, 'state.json')
    const lockPath = `${path.resolve(file)}.lock`
    // 模拟内容尚未持久化：同一路径仍是空文件。并发窗口里另一个 owner 也可能刚 create
    // 出空锁、尚未写入 nonce；空白内容不能作为「本 owner 可删」的证据。
    const spy = jest.spyOn(fs, 'fsyncSync').mockImplementationOnce(() => {
      fs.writeFileSync(lockPath, '')
      throw new Error('EIO')
    })
    try {
      expect(() => acquireWriteLock(file)).toThrow(/初始化失败.*保留|保留.*人工核对/)
    } finally {
      spy.mockRestore()
    }
    expect(fs.existsSync(lockPath)).toBe(true)
    expect(fs.readFileSync(lockPath, 'utf8')).toBe('')
    // 保留后竞争者按 busy 失败关闭，绝不自动清理。
    expect(() => acquireWriteLock(file)).toThrow(/写入锁已存在/)
    fs.unlinkSync(lockPath)
  })

  test('工作文件集合取锁中途碰撞：已取得的部分锁全部释放，零写', () => {
    const dir = makeTempDir()
    const first = path.join(dir, 'state.json')
    const second = path.join(dir, 'journal.json')
    fs.writeFileSync(`${second}.lock`, JSON.stringify({ nonce: 'foreign', pid: 42 }))
    expect(() => acquireWorkLocks([first, second])).toThrow()
    // 第一把已取得的锁必须回滚，不能部分持有。
    expect(fs.existsSync(`${first}.lock`)).toBe(false)
    expect(fs.existsSync(first)).toBe(false)
    expect(fs.existsSync(second)).toBe(false)
    // 异主旧锁保留给人工核对。
    expect(fs.existsSync(`${second}.lock`)).toBe(true)
    // 回滚后同一进程仍可重新取得第一把锁（持有登记未泄漏）。
    const retry = acquireWriteLock(first)
    expect(retry()).toBe(true)
  })

  test('queue 文件与 state 基路径令 queue 锁恰好等于 state 工作文件：取锁前显式拒绝且零写', async () => {
    const { root } = prepareRoot({ tags: false, frontmatter: { id: 'article-lock-cross', slug: 'lock-cross' } })
    const work = makeTempDir()
    const queueFile = path.join(work, 'q.mock')
    // state 基路径 q.lock 经 mock 变换得到 q.mock.lock，恰好是 queue 文件的锁路径：
    // 若放行，queue 的锁文件会占用 state 工作文件，后续保存互相覆写。
    const stateBase = path.join(work, 'q.lock')
    const stateFile = mockStatePath(stateBase)
    expect(stateFile).toBe(`${queueFile}.lock`)
    let taggerCalls = 0
    const schema = { ...SCHEMA_ALLOWLIST }
    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    await expect(runOnce(runnerArgs({
      root,
      queueFile,
      stateFile: stateBase,
      journalFile: path.join(work, 'j.json'),
      client,
      tagger: async () => { taggerCalls += 1; return ['创业'] }
    }))).rejects.toMatchObject({ code: 'work.lock-collision' })
    // 显式拒绝发生在任何锁/文件写入之前。
    expect(fs.existsSync(queueFile)).toBe(false)
    expect(fs.existsSync(stateFile)).toBe(false)
    expect(fs.existsSync(`${queueFile}.lock`)).toBe(false)
    expect(fs.existsSync(`${stateFile}.lock`)).toBe(false)
    expect(taggerCalls).toBe(0)
    expect(client.__calls.create).toBe(0)
  })

  test('recovery --apply 同时覆盖 state 与 journal 锁：journal 被占时零写入并回滚 state 部分锁', async () => {
    const { root } = prepareRoot({ frontmatter: { id: 'article-recovery-lock', slug: 'recovery-lock' } })
    const work = makeTempDir()
    const stateBase = path.join(work, 'state.json')
    const journalBase = path.join(work, 'journal.json')
    const stateFile = mockStatePath(stateBase)
    const journalFile = mockJournalPath(journalBase)
    // 意图必须覆盖实际会被 finalize 写入的两个目标。
    expect(writeIntentPaths('recovery', { mock: true, state: stateBase, journal: journalBase }).write).toEqual([stateFile, journalFile])
    const journal = new JournalStore(journalFile)
    journal.load()
    journal.set('article-recovery-lock', {
      mode: 'mock',
      operation: 'create',
      status: 'needs-recovery',
      sourceId: 'article-recovery-lock',
      databaseId: SCHEMA_ALLOWLIST.databaseId,
      pageId: 'mock-page-0009',
      targetHash: 'a'.repeat(64),
      remoteHash: null,
      managedBlockIds: [],
      batches: [],
      batchHashes: [],
      totalBatches: 0,
      currentBatch: 0,
      oldSnapshot: null,
      oldManagedBlockIds: [],
      archivedBlockIds: [],
      newBatchHashes: [],
      error: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    })
    journal.save()
    const journalBytes = fs.readFileSync(journalFile, 'utf8')
    // 另一写者已持 journal 锁：recovery 必须在任何读取/远端/落盘前失败关闭。
    const holdJournal = acquireWriteLock(journalFile)
    try {
      const blocked = await runCli([
        'recovery', path.join(root, 'one'),
        '--state', stateBase, '--journal', journalBase,
        '--mock', '--apply', '--confirm-recovery', 'article-recovery-lock', '--json'
      ], {}, {})
      expect(blocked.exitCode).toBe(2)
      expect(blocked.report.diagnostics.map(d => d.code)).toContain('lock.conflict')
    } finally {
      expect(holdJournal()).toBe(true)
    }
    // 已取得的第一把 state 锁在 journal 冲突后回滚，state 与 journal 内容都未被改写。
    expect(fs.existsSync(`${stateFile}.lock`)).toBe(false)
    expect(fs.existsSync(stateFile)).toBe(false)
    expect(fs.readFileSync(journalFile, 'utf8')).toBe(journalBytes)
  })

  test('acquireQueueLock 同进程重复获取同样冲突关闭，释放后可重新获取', () => {
    const queue = path.join(makeTempDir(), 'q.json')
    const owner = acquireQueueLock(queue)
    expect(() => acquireQueueLock(queue)).toThrow('拒绝重复获取')
    // 冲突不替换 owner：磁盘锁仍是 owner 的。
    expect(owner()).toBe(true)
    const fresh = acquireQueueLock(queue)
    expect(fresh()).toBe(true)
    expect(fs.existsSync(`${queue}.lock`)).toBe(false)
  })
})
