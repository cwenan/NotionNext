'use strict'

const fs = require('fs')
const path = require('path')
const http = require('http')
const https = require('https')
const { runCli } = require('../index')
const { mockStatePath } = require('../lib/state')
const { createNotionMockClient } = require('../lib/notion-mock-client')
const {
  makeArticle,
  makeTempDir,
  writeJson,
  cleanup,
  collectOutput,
  SCHEMA_ALLOWLIST
} = require('../test-utils/fixtures')

afterEach(cleanup)

async function cli(argv, hooks) {
  const captured = collectOutput()
  const result = await runCli(argv, captured.io, hooks)
  return { ...result, out: captured.out(), err: captured.err() }
}

function autoRepo(tmp) {
  const root = path.join(tmp, 'root')
  const article = makeArticle()
  const target = path.join(root, 'one')
  fs.mkdirSync(target, { recursive: true })
  fs.copyFileSync(article.articleFile, path.join(target, 'article.md'))
  fs.cpSync(path.join(article.dir, 'assets'), path.join(target, 'assets'), { recursive: true })
  return { root, article }
}

function mediaResolver(item) {
  const name = path.basename(String(item.src || item.path))
  return Promise.resolve({ url: `https://cdn.example.com/${item.kind}/${name}`, persistent: true, type: 'external' })
}

function codes(report) {
  return report.diagnostics.map(item => item.code)
}

describe('离线 CLI', () => {
  test('--help 展示安装前提示、dry-run 示例与安全边界', async () => {
    const result = await cli(['--help'])
    expect(result.exitCode).toBe(0)
    expect(result.out).toContain('check')
    expect(result.out).toContain('--write')
    expect(result.out).toContain('不读取 .env')
    expect(result.out).toContain('publish')
  })

  test('缺少文章目录时报参数错误', async () => {
    const result = await cli([])
    expect(result.exitCode).toBe(1)
    expect(codes(result.report)).toContain('cli.target-required')
  })

  test('未知参数返回用法错误码 3', async () => {
    const result = await cli(['check', 'x', '--nope'])
    expect(result.exitCode).toBe(3)
    expect(result.err).toContain('未知参数')
  })

  test('默认命令 = check；--json 输出结构化报告且不写状态', async () => {
    const { dir } = makeArticle()
    const stateFile = path.join(makeTempDir(), 'state.json')
    const result = await cli([dir, '--state', stateFile, '--json'])
    expect(result.exitCode).toBe(0)
    expect(result.report.command).toBe('check')
    expect(result.report.plan.kind).toBe('new')
    expect(result.report.mapping.mapping.title).toBe('title')
    expect(result.report.preview.status).toBe('unresolved')
    expect(result.report.markdown.summary.total).toBeGreaterThan(0)
    expect(fs.existsSync(stateFile)).toBe(false)
    const parsed = JSON.parse(result.out)
    expect(parsed.article.id).toBe('article-20261129-001')
    expect(parsed.counts.error).toBe(0)
  })

  test('check 不联网、不实例化 Notion client、不读取/回显 token', async () => {
    const { dir } = makeArticle()
    const stateFile = path.join(makeTempDir(), 'state.json')
    const httpSpy = jest.spyOn(http, 'request')
    const httpsSpy = jest.spyOn(https, 'request')
    const savedToken = process.env.NOTION_TOKEN_V2
    const savedPublishToken = process.env.NOTION_PUBLISH_TOKEN
    process.env.NOTION_TOKEN_V2 = 'secret_read_token_value'
    process.env.NOTION_PUBLISH_TOKEN = 'secret_publish_token_value'
    delete require.cache[require.resolve('@notionhq/client')]

    try {
      const check = await cli([dir, '--state', stateFile, '--json'])
      const preview = await cli([
        'preview',
        dir,
        '--site-url',
        'https://example.com',
        '--post-prefix',
        'article',
        '--json'
      ])
      const push = await cli([
        'push',
        dir,
        '--state',
        stateFile,
        '--schema',
        writeJson(makeTempDir(), 'schema.json', SCHEMA_ALLOWLIST),
        '--json'
      ])

      expect(check.exitCode).toBe(0)
      expect(preview.report.preview.url).toBe(
        'https://example.com/article/test-article'
      )
      expect(push.report.plan.kind).toBe('new')

      expect(httpSpy).not.toHaveBeenCalled()
      expect(httpsSpy).not.toHaveBeenCalled()
      expect(require.cache[require.resolve('@notionhq/client')]).toBeUndefined()

      const combined = check.out + preview.out + push.out
      expect(combined).not.toContain('secret_read_token_value')
      expect(combined).not.toContain('secret_publish_token_value')
      expect(fs.existsSync(stateFile)).toBe(false)
    } finally {
      httpSpy.mockRestore()
      httpsSpy.mockRestore()
      if (savedToken === undefined) delete process.env.NOTION_TOKEN_V2
      else process.env.NOTION_TOKEN_V2 = savedToken
      if (savedPublishToken === undefined) {
        delete process.env.NOTION_PUBLISH_TOKEN
      } else {
        process.env.NOTION_PUBLISH_TOKEN = savedPublishToken
      }
    }
  })

  test('push 默认 dry-run：输出计划/映射/摘要，不写状态', async () => {
    const { dir } = makeArticle()
    const stateFile = path.join(makeTempDir(), 'state.json')
    const result = await cli(['push', dir, '--state', stateFile])
    expect(result.exitCode).toBe(0)
    expect(result.out).toContain('计划: new')
    expect(result.out).toContain('属性映射草案')
    expect(result.out).toContain('摘要预览')
    expect(result.out).toContain('revalidate 计划')
    expect(result.out).not.toContain('写入编排')
    expect(fs.existsSync(stateFile)).toBe(false)
  })

  test('push --draft 是显式草稿意图，默认 dry-run', async () => {
    const { dir } = makeArticle()
    const result = await cli([
      'push',
      dir,
      '--draft',
      '--state',
      path.join(makeTempDir(), 'state.json'),
      '--json'
    ])
    expect(result.exitCode).toBe(0)
    expect(codes(result.report)).toContain('push.draft-only')
    expect(result.report.plan.kind).toBe('new')
  })

  test('push --write 真实写入未实现：安全停止并列出授权', async () => {
    const { dir } = makeArticle()
    const result = await cli([
      'push',
      dir,
      '--state',
      path.join(makeTempDir(), 'state.json'),
      '--write',
      '--json'
    ])
    expect(result.exitCode).toBe(2)
    expect(codes(result.report)).toContain('push.write-not-implemented')
    expect(result.out).toContain('push.write-requirement')
  })

  test('push --write --mock 缺少二次确认时停止', async () => {
    const { dir } = makeArticle()
    const schemaFile = writeJson(makeTempDir(), 'schema.json', SCHEMA_ALLOWLIST)
    const result = await cli([
      'push',
      dir,
      '--state',
      path.join(makeTempDir(), 'state.json'),
      '--schema',
      schemaFile,
      '--write',
      '--mock',
      '--json'
    ])
    expect(result.exitCode).toBe(2)
    expect(codes(result.report)).toContain('push.confirm-required')
  })

  test('push --write 同传 --mock 与 --live：冲突阻断，不加锁也不写 state', async () => {
    const { dir } = makeArticle()
    const stateFile = path.join(makeTempDir(), 'state.json')
    const mockFile = mockStatePath(stateFile)
    const schemaFile = writeJson(makeTempDir(), 'schema.json', SCHEMA_ALLOWLIST)
    // pushWrite 需要 mock && !live，两个模式同传时 CLI 层不会加锁；若仍按 mock 写入
    // 就会绕过锁。必须在副作用前显式阻断。
    const result = await cli([
      'push', dir, '--state', stateFile, '--schema', schemaFile,
      '--mock', '--live', '--write', '--confirm-write', 'article-20261129-001', '--json'
    ])
    expect(result.exitCode).toBe(2)
    expect(codes(result.report)).toContain('push.mode-conflict')
    expect(result.report.write.result.blocked).toBe('push.mode-conflict')
    expect(fs.existsSync(mockFile)).toBe(false)
    expect(fs.existsSync(`${mockFile}.lock`)).toBe(false)
    expect(fs.existsSync(stateFile)).toBe(false)
  })

  test('mock 写入→noop→update 的完整本地链路（隔离状态）', async () => {
    const { dir, articleFile } = makeArticle()
    const stateDir = makeTempDir()
    const stateFile = path.join(stateDir, 'state.json')
    const mockFile = mockStatePath(stateFile)
    const schemaFile = writeJson(makeTempDir(), 'schema.json', SCHEMA_ALLOWLIST)
    const baseArgs = [
      'push',
      dir,
      '--state',
      stateFile,
      '--schema',
      schemaFile,
      '--mock',
      '--json'
    ]

    const written = await cli([
      ...baseArgs,
      '--write',
      '--confirm-write',
      'article-20261129-001'
    ])
    expect(written.exitCode).toBe(0)
    expect(written.report.write.result.kind).toBe('new')
    // mock 写入只能落到隔离的 mock 状态，绝不能污染真实同步记录
    expect(fs.existsSync(stateFile)).toBe(false)
    expect(fs.existsSync(mockFile)).toBe(true)
    const state = JSON.parse(fs.readFileSync(mockFile, 'utf8'))
    expect(state.articles['article-20261129-001'].pageId).toMatch(/^mock-page/)

    const second = await cli(baseArgs)
    expect(second.report.plan.kind).toBe('noop')

    fs.appendFileSync(articleFile, '\n追加一段。\n', 'utf8')
    const third = await cli(baseArgs)
    expect(third.report.plan.kind).toBe('update')
    expect(third.report.plan.pageId).toBe(
      state.articles['article-20261129-001'].pageId
    )
  })

  test('push --write --mock 在 state 锁保护下：持锁时 fail closed，未锁零副作用', async () => {
    const { acquireWriteLock } = require('../index')
    const { dir } = makeArticle()
    const stateFile = path.join(makeTempDir(), 'state.json')
    const mockFile = mockStatePath(stateFile)
    const schemaFile = writeJson(makeTempDir(), 'schema.json', SCHEMA_ALLOWLIST)
    const writeArgv = [
      'push', dir, '--state', stateFile, '--schema', schemaFile,
      '--mock', '--write', '--confirm-write', 'article-20261129-001', '--json'
    ]
    // 本进程持同一物理 mock state 锁时，push 写入在 client/文件写入之前冲突关闭。
    const held = acquireWriteLock(mockFile)
    try {
      const blocked = await cli(writeArgv)
      expect(blocked.exitCode).toBe(2)
      expect(codes(blocked.report)).toContain('lock.conflict')
      expect(blocked.report.write).toBeNull()
      // 未锁窗口内零副作用：没有 mock state，也没有残留锁。
      expect(fs.existsSync(mockFile)).toBe(false)
      expect(fs.existsSync(`${mockFile}.lock`)).toBe(true) // 只是外层持有的锁
    } finally {
      expect(held()).toBe(true)
    }
    // 锁释放后可正常写入并建出隔离 mock state。
    const written = await cli(writeArgv)
    expect(written.exitCode).toBe(0)
    expect(written.report.write.result.kind).toBe('new')
    expect(fs.existsSync(mockFile)).toBe(true)
    expect(fs.existsSync(`${mockFile}.lock`)).toBe(false)
  })

  test('A1: 正文变化后的 update 写入被阻断，不会登记新 hash 变成 noop', async () => {
    const { dir, articleFile } = makeArticle()
    const stateFile = path.join(makeTempDir(), 'state.json')
    const mockFile = mockStatePath(stateFile)
    const schemaFile = writeJson(makeTempDir(), 'schema.json', SCHEMA_ALLOWLIST)
    const base = [
      'push',
      dir,
      '--state',
      stateFile,
      '--schema',
      schemaFile,
      '--mock',
      '--json'
    ]

    const created = await cli([
      ...base,
      '--write',
      '--confirm-write',
      'article-20261129-001'
    ])
    expect(created.exitCode).toBe(0)
    const before = JSON.parse(fs.readFileSync(mockFile, 'utf8')).articles[
      'article-20261129-001'
    ].baseHash

    fs.appendFileSync(articleFile, '\n新增正文。\n', 'utf8')
    const updated = await cli([
      ...base,
      '--write',
      '--confirm-write',
      'article-20261129-001'
    ])
    expect(updated.exitCode).toBe(2)
    expect(codes(updated.report)).toContain('push.body-update-unsupported')

    // 未写正文，hash 保持不变；下一次仍然是 update，绝不变成 noop
    const after = JSON.parse(fs.readFileSync(mockFile, 'utf8')).articles[
      'article-20261129-001'
    ].baseHash
    expect(after).toBe(before)
    const replan = await cli(base)
    expect(replan.report.plan.kind).toBe('update')
  })

  test('publish 默认是离线 dry-run，不冒充已发布', async () => {
    const { dir } = makeArticle()
    const temp = makeTempDir()
    const result = await cli([
      'publish',
      dir,
      '--state',
      path.join(temp, 'state.json'),
      '--journal',
      path.join(temp, 'journal.json'),
      '--json'
    ])
    expect(result.exitCode).toBe(0)
    expect(result.report.publish.kind).toBe('publish-dry-run')
    expect(result.report.publish.wouldWrite).toBe(false)
    expect(result.report.publish.remoteStatus).toBe('unchecked')
    expect(codes(result.report)).not.toContain('publish.not-implemented')
  })

  test('schema allowlist 不匹配时 push 计划 blocked', async () => {
    const { dir } = makeArticle({ frontmatter: { category: '不在选项里' } })
    const schemaFile = writeJson(makeTempDir(), 'schema.json', SCHEMA_ALLOWLIST)
    const result = await cli([
      'push',
      dir,
      '--state',
      path.join(makeTempDir(), 'state.json'),
      '--schema',
      schemaFile,
      '--json'
    ])
    expect(result.report.plan.kind).toBe('blocked')
    expect(codes(result.report)).toContain('schema.select-option-unknown')
  })

  test('A2: markdown.raw-html 等 error 在副作用前阻断 mock 创建', async () => {
    const { dir } = makeArticle({ body: '<div class="x">内容</div>\n' })
    const stateFile = path.join(makeTempDir(), 'state.json')
    const schemaFile = writeJson(makeTempDir(), 'schema.json', SCHEMA_ALLOWLIST)
    const result = await cli([
      'push',
      dir,
      '--state',
      stateFile,
      '--schema',
      schemaFile,
      '--mock',
      '--write',
      '--confirm-write',
      'article-20261129-001',
      '--json'
    ])
    expect(result.exitCode).toBe(2)
    expect(codes(result.report)).toContain('markdown.raw-html')
    expect(codes(result.report)).toContain('push.blocked-diagnostics')
    expect(result.report.plan.kind).toBe('blocked')
    expect(fs.existsSync(mockStatePath(stateFile))).toBe(false)
  })

  test('A3: mapping 把草稿设为 Published 时阻断，不能绕过发布门', async () => {
    const { dir } = makeArticle()
    const mappingFile = writeJson(makeTempDir(), 'mapping.json', {
      status_draft: 'Published'
    })
    const schemaFile = writeJson(makeTempDir(), 'schema.json', SCHEMA_ALLOWLIST)
    const stateFile = path.join(makeTempDir(), 'state.json')
    const result = await cli([
      'push',
      dir,
      '--state',
      stateFile,
      '--mapping',
      mappingFile,
      '--schema',
      schemaFile,
      '--mock',
      '--write',
      '--confirm-write',
      'article-20261129-001',
      '--json'
    ])
    expect(result.exitCode).toBe(2)
    expect(codes(result.report)).toContain('mapping.invalid')
    expect(result.report.plan.kind).toBe('blocked')
    expect(fs.existsSync(mockStatePath(stateFile))).toBe(false)
  })

  test('A4: mapping 属性目标碰撞时阻断', async () => {
    const { dir } = makeArticle()
    const mappingFile = writeJson(makeTempDir(), 'mapping.json', {
      slug: 'summary'
    })
    const schemaFile = writeJson(makeTempDir(), 'schema.json', SCHEMA_ALLOWLIST)
    const stateFile = path.join(makeTempDir(), 'state.json')
    const result = await cli([
      'push',
      dir,
      '--state',
      stateFile,
      '--mapping',
      mappingFile,
      '--schema',
      schemaFile,
      '--json'
    ])
    expect(codes(result.report)).toContain('mapping.invalid')
    expect(result.report.plan.kind).toBe('blocked')
    expect(result.exitCode).toBe(1)
  })

  test('A6: --slug-index 数组形式（无 owner）也阻断同 slug', async () => {
    const { dir } = makeArticle()
    const slugIndexFile = writeJson(makeTempDir(), 'slug-index.json', [
      'test-article'
    ])
    const result = await cli([
      'push',
      dir,
      '--state',
      path.join(makeTempDir(), 'state.json'),
      '--slug-index',
      slugIndexFile,
      '--json'
    ])
    expect(result.report.plan.kind).toBe('blocked')
    expect(codes(result.report)).toContain('push.slug-conflict')
  })
})

describe('auto --once CLI 入口', () => {
  test('非 mock/live 与缺 root/queue/once 硬阻断，不触发 tagger/client', async () => {
    const tmp = makeTempDir()
    const { root } = autoRepo(tmp)
    const queue = path.join(makeTempDir(), 'q.json')
    let taggerCalls = 0
    let clientCalls = 0
    const hooks = {
      tagger: () => {
        taggerCalls += 1
        return Promise.resolve(['创业'])
      },
      createClient: () => {
        clientCalls += 1
        return createNotionMockClient({})
      }
    }

    const noMode = await cli(
      ['auto', '--once', '--root', root, '--queue', queue, '--json'],
      hooks
    )
    expect(noMode.exitCode).toBe(2)
    expect(codes(noMode.report)).toContain('auto.live-disabled')

    const live = await cli(
      ['auto', '--once', '--root', root, '--queue', queue, '--live', '--json'],
      hooks
    )
    expect(live.exitCode).toBe(2)
    expect(codes(live.report)).toContain('auto.live-disabled')

    const missing = await cli(['auto', '--once', '--json'], hooks)
    expect(missing.exitCode).toBe(2)
    expect(codes(missing.report)).toContain('auto.root-required')
    expect(codes(missing.report)).toContain('auto.queue-required')

    const noOnce = await cli(
      ['auto', '--root', root, '--queue', queue, '--mock', '--json'],
      hooks
    )
    expect(noOnce.exitCode).toBe(2)
    expect(codes(noOnce.report)).toContain('auto.once-required')

    expect(taggerCalls).toBe(0)
    expect(clientCalls).toBe(0)
    expect(fs.existsSync(queue)).toBe(false)
  })

  test('auto 文本模式打印阻断诊断而不因缺少 counts 崩溃', async () => {
    // 不带 --json 时 renderText 读取 report.counts；auto 报告曾缺 counts 导致文本入口
    // 直接 TypeError，而不是输出 auto.root-required / auto.queue-required。
    const result = await cli(['auto', '--once'])
    expect(result.exitCode).toBe(2)
    expect(result.err).toBe('')
    expect(result.out).toContain('auto.root-required')
    expect(result.out).toContain('auto.queue-required')
  })

  test('auto --once --mock 通过 runCli 走通 prepare→sync→publish，JSON 脱敏且无联网', async () => {
    const tmp = makeTempDir()
    const { root } = autoRepo(tmp)
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const schemaFile = writeJson(makeTempDir(), 'schema.json', schema)
    const client = createNotionMockClient({
      databaseId: schema.databaseId,
      schema
    })
    const hooks = { createClient: () => client, mediaResolver }
    const argv = [
      'auto',
      '--once',
      '--root',
      root,
      '--queue',
      path.join(work, 'q.json'),
      '--state',
      path.join(work, 'state.json'),
      '--journal',
      path.join(work, 'journal.json'),
      '--schema',
      schemaFile,
      '--database',
      schema.databaseId,
      '--site-url',
      'https://example.com',
      '--post-prefix',
      'article',
      '--mock',
      '--json'
    ]
    const httpSpy = jest.spyOn(http, 'request')
    const httpsSpy = jest.spyOn(https, 'request')
    try {
      const first = await cli(argv, hooks)
      expect(first.exitCode).toBe(0)
      expect(first.report.status).toBe('ok')
      expect(first.report.result.entries[0].stage).toBe('pending')

      const second = await cli(argv, hooks)
      expect(second.exitCode).toBe(0)
      expect(second.report.status).toBe('ok')
      expect(second.report.result.entries[0].stage).toBe('published')
      expect(second.report.result.entries[0].pageId).toMatch(/^mock-page/)

      expect(client.__calls.create).toBe(1)
      expect(httpSpy).not.toHaveBeenCalled()
      expect(httpsSpy).not.toHaveBeenCalled()

      const parsed = JSON.parse(second.out)
      expect(parsed.command).toBe('auto')
      expect(parsed.boundary.liveDisabled).toBe(true)
      expect(parsed.result.entries[0].stage).toBe('published')
      // stdout 只含结构化脱敏字段：无正文、无凭据。
      expect(second.out).not.toContain('正文第一段')
      expect(second.out).not.toContain('secret')
      expect(second.out).not.toContain('NOTION_PUBLISH_TOKEN')
    } finally {
      httpSpy.mockRestore()
      httpsSpy.mockRestore()
    }
  })

  test('Finding2: legacy 缺 dir 旧登记 + 无法关联的候选 → JSON/text 显式人工身份核对，非 needs-reconciliation、非可重试', async () => {
    const { mockJournalPath } = require('../lib/journal')
    const tmp = makeTempDir()
    const { root, article } = autoRepo(tmp)
    const work = makeTempDir()
    const schema = { ...SCHEMA_ALLOWLIST }
    const schemaFile = writeJson(makeTempDir(), 'schema.json', schema)
    const stateFile = path.join(work, 'state.json')
    const journalFile = path.join(work, 'journal.json')
    // 旧登记：orig-id 缺 dir；候选目录里是另一个 ID（同目录换 ID）。
    const legacyStateFile = mockStatePath(stateFile)
    fs.mkdirSync(path.dirname(legacyStateFile), { recursive: true })
    fs.writeFileSync(legacyStateFile, JSON.stringify({
      version: 1,
      articles: {
        'orig-id': {
          pageId: 'mock-page-legacy', baseHash: 'a'.repeat(64), slug: 'orig-slug',
          updatedAt: '2025-01-01T00:00:00.000Z', databaseId: schema.databaseId, remoteHash: 'b'.repeat(64)
        }
      }
    }, null, 2) + '\n')
    fs.writeFileSync(mockJournalPath(journalFile), JSON.stringify({ version: 1, entries: {} }, null, 2) + '\n')
    // 候选目录里放一个不同 ID 的文章。
    fs.writeFileSync(path.join(root, 'one', 'article.md'), fs.readFileSync(article.articleFile, 'utf8').replace(/^id:.*$/m, 'id: candidate-id'))

    const client = createNotionMockClient({ databaseId: schema.databaseId, schema })
    const hooks = { createClient: () => client, tagger: () => Promise.resolve(['创业']), mediaResolver }
    const argv = [
      'auto', '--once', '--root', root, '--queue', path.join(work, 'q.json'),
      '--state', stateFile, '--journal', journalFile, '--schema', schemaFile,
      '--database', schema.databaseId, '--site-url', 'https://example.com', '--post-prefix', 'article',
      '--mock'
    ]
    // JSON 输出。
    const jsonRun = await cli([...argv, '--json'], hooks)
    expect(jsonRun.exitCode).toBe(0)
    expect(jsonRun.report.status).toBe('needs-review')
    // 不冒充远端写结果未知。
    expect(jsonRun.report.status).not.toBe('needs-reconciliation')
    const manual = jsonRun.report.result.boundary.manualReviewSources
    expect(manual).toEqual([
      expect.objectContaining({
        dir: 'one',
        sourceId: 'candidate-id',
        reason: 'manual.unbound-identity',
        message: expect.stringContaining('人工核对')
      })
    ])
    const parsed = JSON.parse(jsonRun.out)
    expect(parsed.status).toBe('needs-review')
    expect(parsed.result.boundary.manualReviewSources.length).toBe(1)
    // 零远端 mutation。
    expect(client.__calls.create).toBe(0)
    expect(client.__calls.append).toBe(0)

    // 文本输出：显式列出人工身份核对，且不出现「诊断: 无」这种掩盖。
    const textRun = await cli(argv, hooks)
    expect(textRun.exitCode).toBe(0)
    expect(textRun.out).toContain('自动运行状态: needs-review')
    expect(textRun.out).toContain('人工身份核对')
    expect(textRun.out).toContain('manual.unbound-identity')
    expect(textRun.out).not.toContain('诊断: 无')
  })
})
