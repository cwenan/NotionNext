'use strict'

const fs = require('fs')
const os = require('os')
const path = require('path')

const auto = require('../lib/auto-prepare')
const { runAutoPrepare, scanArticle, validateTags } = auto
const { prepareContent } = require('../lib/sync')
const { parseMarkdown } = require('../lib/markdown')
const {
  buildSlugFromId,
  buildSummaryFromBody,
  resolveMetadata,
  SLUG_ALGORITHM,
  SUMMARY_ALGORITHM
} = require('../lib/auto-metadata')
const {
  makeArticle,
  toYaml,
  cleanup,
  createSymlink
} = require('../test-utils/fixtures')

const dirs = []
afterEach(() => {
  jest.restoreAllMocks()
  cleanup()
  while (dirs.length > 0) {
    const dir = dirs.pop()
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch (error) {
      // ignore
    }
  }
})

function makeRoot() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-prepare-root-'))
  dirs.push(dir)
  return dir
}

/**
 * 在 root 下创建一级文章目录（复用 fixtures.makeArticle 生成 article.md + assets）。
 * 返回 { root, dirName, articleDir }。
 */
function writeArticle(root, dirName, options = {}) {
  const { dir } = makeArticle(options)
  const articleDir = path.join(root, dirName)
  fs.renameSync(dir, articleDir)
  return { root, dirName, articleDir }
}

function writeRaw(root, dirName, frontmatter, body = '## 小节\n\n正文。\n') {
  const articleDir = path.join(root, dirName)
  fs.mkdirSync(path.join(articleDir, 'assets'), { recursive: true })
  fs.writeFileSync(
    path.join(articleDir, 'article.md'),
    `---\n${toYaml(frontmatter)}\n---\n\n${body}`,
    'utf8'
  )
  fs.writeFileSync(path.join(articleDir, 'assets', 'cover.jpg'), 'cover-bytes')
  return { root, dirName, articleDir }
}

const PREVIEW_OPTS = {
  siteUrl: 'https://example.com',
  postUrlPrefix: 'article'
}

const GOOD_TAGS = ['创业', '营销']

function baseFrontmatter(overrides = {}) {
  return {
    id: 'article-001',
    title: '测试文章标题',
    slug: 'test-article',
    summary: '这是一段用于列表页的摘要。',
    category: '营销',
    tags: [],
    date: '2026-11-29',
    status: 'draft',
    cover: 'assets/cover.jpg',
    ...overrides
  }
}

function countAiCalls(history) {
  return history.filter(item => item.ai).length
}

describe('auto-metadata：缺失 slug 与摘要', () => {
  test('稳定两轮后生成稳定 slug/摘要；中文标题可用，正文与磁盘字节不变', async () => {
    const root = makeRoot()
    const { articleDir } = writeRaw(
      root,
      'post-a',
      baseFrontmatter({ slug: '', summary: '', title: '纯中文标题', tags: ['营销'] }),
      '## 前言\n\n真实正文段落含😀，且足够用于摘录。\n'
    )
    const file = path.join(articleDir, 'article.md')
    const before = fs.readFileSync(file)
    const first = await runAutoPrepare({ root, previewOptions: PREVIEW_OPTS })
    expect(first.articles[0].status).toBe('unstable')
    expect(first.articles[0].url).toBe('https://example.com/article')
    const second = await runAutoPrepare({
      root,
      cache: first.nextCache,
      previewOptions: PREVIEW_OPTS
    })
    expect(second.articles[0].status).toBe('ready')
    const prepared = second.preparedArticles[0]
    expect(second.articles[0].status).toBe('ready')
    expect(prepared.frontmatter.slug).toMatch(/^post-[a-f0-9]{8}$/)
    expect(prepared.frontmatter.summary).toContain('真实正文段落')
    expect(prepared.url).toBe(`https://example.com/article/${prepared.frontmatter.slug}`)
    expect(prepared.metadataSources).toEqual({ slug: 'generated', summary: 'generated' })
    expect(prepared.metadataAlgorithm).toEqual({ slug: SLUG_ALGORITHM, summary: SUMMARY_ALGORITHM })
    expect(fs.readFileSync(file)).toEqual(before)
    expect(JSON.stringify(second)).not.toContain(prepared.frontmatter.summary)
    expect(second.nextCache.articles['article-001'].prepared.frontmatter.slug).toBe(prepared.frontmatter.slug)
    expect(second.nextCache.articles['article-001'].prepared.summaryHash).toBeTruthy()
  })

  test('slug 由 id 稳定区分；手填有效值原样保留，非法值不修复', async () => {
    const hash = auto.hashText
    const firstSlug = buildSlugFromId('same-id', hash, '纯中文')
    expect(buildSlugFromId('same-id', hash, '纯中文')).toBe(firstSlug)
    expect(buildSlugFromId('another-id', hash, '纯中文')).not.toBe(firstSlug)
    expect(firstSlug).toMatch(/^post-[a-f0-9]{8}$/)

    const root = makeRoot()
    writeRaw(root, 'manual', baseFrontmatter({ slug: 'Manual-Slug', summary: '手填摘要', tags: ['营销'] }))
    const report = await twice(root, {})
    const prepared = report.preparedArticles[0]
    expect(prepared.frontmatter.slug).toBe('Manual-Slug')
    expect(prepared.frontmatter.summary).toBe('手填摘要')
    expect(prepared.metadataSources).toEqual({ slug: 'manual', summary: 'manual' })

    const invalidRoot = makeRoot()
    writeRaw(invalidRoot, 'bad', baseFrontmatter({ slug: ['bad'], summary: 12, tags: ['营销'] }))
    const blocked = await twice(invalidRoot, {})
    expect(blocked.articles[0].status).toBe('blocked')
    expect(blocked.articles[0].reason).toBe('scan-blocked')
    expect(blocked.preparedArticles).toBeUndefined()

    const arraySummaryRoot = makeRoot()
    writeRaw(arraySummaryRoot, 'bad-summary', baseFrontmatter({ summary: ['bad'], tags: ['营销'] }))
    const arraySummary = await twice(arraySummaryRoot, {})
    expect(arraySummary.articles[0].status).toBe('blocked')
    expect(arraySummary.preparedArticles).toBeUndefined()

    const blankBodyRoot = makeRoot()
    writeRaw(blankBodyRoot, 'blank', baseFrontmatter({ summary: '手填', tags: ['营销'] }), '  \n\t\n')
    const blankBody = await twice(blankBodyRoot, {})
    expect(blankBody.articles[0].status).toBe('blocked')
    expect(blankBody.preparedArticles).toBeUndefined()
  })

  test.each(['', '   ', null, undefined])('空摘要 %p 使用首段正文，不纳入后续图注或段落', async summary => {
    const root = makeRoot()
    const frontmatter = baseFrontmatter({ summary, tags: ['营销'] })
    if (summary === undefined) delete frontmatter.summary
    writeRaw(root, 'a', frontmatter, [
      '## 前言', '', '正文第一行，', '正文第二行。', '',
      '![示意图](assets/cover.jpg)', '', '*示意图说明*', '', '后续段落。'
    ].join('\n'))
    const report = await twice(root)
    expect(report.articles[0].status).toBe('ready')
    expect(report.preparedArticles[0].frontmatter.summary).toBe('正文第一行， 正文第二行。')
    expect(report.preparedArticles[0].metadataSources.summary).toBe('generated')
  })

  test.each([
    { summary: ['非字符串'], body: '正文。', code: 'metadata.summary-invalid' },
    { summary: '', body: ' \t\n', code: 'metadata.body-empty' },
    { summary: '手填摘要', body: ' \t\n', code: 'metadata.body-empty' }
  ])('非法摘要或空白正文独立阻断：$code', async ({ summary, body, code }) => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter({ summary, tags: ['营销'] }), body)
    const report = await twice(root)
    expect(report.articles[0].status).toBe('blocked')
    expect(report.articles[0].diagnostics).toContainEqual(expect.objectContaining({ code }))
    expect(report.preparedArticles).toBeUndefined()
  })

  test.each(['![示意图](assets/cover.jpg)', '```js\nconst x = 1\n```'])(
    '手填摘要原样保留，不要求正文可供摘录：%p',
    async body => {
      const root = makeRoot()
      const summary = '  手填摘要  '
      writeRaw(root, 'a', baseFrontmatter({ summary, tags: ['营销'] }), body)
      const report = await twice(root)
      expect(report.articles[0].status).toBe('ready')
      expect(report.preparedArticles[0].frontmatter.summary).toBe(summary)
      expect(report.preparedArticles[0].metadataSources.summary).toBe('manual')
    }
  )

  test('摘录保留首段续行，独立图片即使没有空行也截断该段', () => {
    const body = '第一行。\n续行。\n![图](https://example.invalid/a(b).png)\n图注。\n\n下一段。'
    expect(buildSummaryFromBody(body)).toBe('第一行。 续行。')
    expect(buildSummaryFromBody('![图](assets/cover.jpg)\n\n*图注*\n\n真实正文。')).toBe('真实正文。')
  })

  test('摘要摘录跳过代码/图片地址，链接只取锚文本，Unicode 按码点截断', () => {
    const summary = buildSummaryFromBody([
      '```js',
      'const privateCode = true',
      '```',
      '',
      '![别用图片描述](https://image.example/private.png)',
      '[正文锚文本](https://example.com/private-path) 😀真实段落。'
    ].join('\n'))
    expect(summary).toContain('正文锚文本')
    expect(summary).toContain('😀真实段落')
    expect(summary).not.toContain('privateCode')
    expect(summary).not.toContain('private-path')
    expect(summary).not.toContain('image.example')
    expect(buildSummaryFromBody('```\ncode only\n```')).toBeNull()
    expect(buildSummaryFromBody('`standalone code`')).toBeNull()
    expect(buildSummaryFromBody('https://example.invalid/path')).toBeNull()
    expect(buildSummaryFromBody('![image](https://example.invalid/a(b).png)')).toBeNull()
    expect(buildSummaryFromBody('https://example.invalid/path\n真实文字')).toBe('真实文字')
    expect(buildSummaryFromBody('`only code`\n真实文字')).toBe('真实文字')
    expect(buildSummaryFromBody('![image](https://example.invalid/a(b).png)\n真实文字')).toBe('真实文字')
    expect(buildSummaryFromBody('```js\nprivateCode\n````\n~~~\nignored\n~~~~\n真实文字')).toBe('真实文字')
    const long = buildSummaryFromBody(`${'甲'.repeat(120)}😀乙`, { max: 20 })
    expect([...long]).toHaveLength(20)
    expect([...long].slice(-1)[0]).toBe('…')
    expect([...long.slice(0, -1)]).not.toContain('\ud83d')
  })

  test('摘要跳过 Markdown 标题行取正文；仅标题/代码/图片返回 null，列表/引用/段落保留', () => {
    // 单个标题在前：摘要取标题之后的正文，不含标题文本。
    const single = buildSummaryFromBody('## 前言\n\n真实正文段落。\n')
    expect(single).toBe('真实正文段落。')
    expect(single).not.toContain('前言')

    // 多个标题：都不成为摘要。
    const many = buildSummaryFromBody('# 一级\n\n## 二级\n\n### 三级\n\n正文内容。\n')
    expect(many).toBe('正文内容。')
    expect(many).not.toContain('一级')
    expect(many).not.toContain('二级')
    expect(many).not.toContain('三级')

    // 标题紧邻正文（无空行）：标题仍作为段落边界，不把正文并进标题块。
    expect(buildSummaryFromBody('## 前言\n紧邻正文。\n')).toBe('紧邻正文。')

    // 只有标题/代码/图片/链接地址时不伪造摘要，交由 metadata-unavailable 阻断。
    expect(buildSummaryFromBody('# 仅标题\n\n## 又一个标题\n')).toBeNull()
    expect(
      buildSummaryFromBody('# 标题\n\n```js\nconst x = 1\n```\n\n![图](https://img.example/a.png)\n')
    ).toBeNull()

    // 列表、引用、普通段落行为保留。
    expect(buildSummaryFromBody('- 列表项甲\n- 列表项乙\n')).toContain('列表项甲')
    expect(buildSummaryFromBody('> 引用内容\n')).toBe('引用内容')
    expect(buildSummaryFromBody('普通段落文字。\n')).toBe('普通段落文字。')
  })

  test('无稳定 id/无有效正文时脱敏阻断；不伪造摘要', () => {
    const missingId = resolveMetadata({
      frontmatter: { title: '标题', slug: '', summary: '' },
      body: '有效正文',
      hashText: auto.hashText
    })
    expect(missingId.diagnostics.map(d => d.code)).toContain('metadata.slug-unavailable')
    const emptyBody = resolveMetadata({
      frontmatter: { id: 'valid-id', slug: '', summary: '' },
      body: '```js\nconst x = 1\n```\n![only](assets/pic.png)\n![second](https://example.com/path)',
      hashText: auto.hashText
    })
    expect(emptyBody.summary).toBeNull()
    expect(emptyBody.diagnostics.map(d => d.code)).toContain('metadata.summary-unavailable')
    expect(JSON.stringify(emptyBody)).not.toContain('assets/pic.png')
    expect(JSON.stringify(emptyBody)).not.toContain('example.com')
  })

  test('same-directory generated slug colliding with manual slug blocks both', async () => {
    const root = makeRoot()
    const generated = buildSlugFromId('generated-id', auto.hashText, '纯中文')
    writeRaw(root, 'generated', baseFrontmatter({ id: 'generated-id', title: '纯中文', slug: '', summary: '摘要', tags: ['营销'] }))
    writeRaw(root, 'manual', baseFrontmatter({ id: 'manual-id', slug: generated, summary: '摘要', tags: ['营销'] }))
    const report = await twice(root, {})
    for (const item of report.articles) {
      expect(item.status).toBe('blocked')
      expect(item.reason).toBe('duplicate-slug')
    }
    expect(report.preparedArticles).toBeUndefined()
    expect(report.nextCache.articles['generated-id']).toBeUndefined()
    expect(report.nextCache.articles['manual-id']).toBeUndefined()
  })

  test('副本校验沿用正式 slug 校验并阻断非法值', async () => {
    const root = makeRoot()
    const { articleDir } = writeRaw(root, 'bad-slug', baseFrontmatter({ slug: 'bad slug', tags: ['营销'] }))
    const first = await runAutoPrepare({ root, previewOptions: PREVIEW_OPTS })
    const second = await runAutoPrepare({ root, cache: first.nextCache, previewOptions: PREVIEW_OPTS })
    expect(second.articles[0].status).toBe('blocked')
    expect(second.articles[0].reason).toBe('copy-invalid')
    expect(second.articles[0].diagnostics.some(d => d.code === 'seo.slug-unsafe')).toBe(true)
    expect(fs.existsSync(path.join(articleDir, 'article.md'))).toBe(true)
  })
})

describe('auto-prepare：稳定性队列', () => {
  test('首次扫描不调用 tagger 也不 ready；第二次 hash 一致才 ready', async () => {
    const root = makeRoot()
    writeRaw(root, 'post-a', baseFrontmatter())

    const tagger = jest.fn(async () => {
      await Promise.resolve()
      return GOOD_TAGS
    })

    const first = await runAutoPrepare({
      root,
      tagger,
      taggerIdentity: 'fake-tagger@v1',
      previewOptions: PREVIEW_OPTS
    })
    expect(tagger).not.toHaveBeenCalled()
    const firstItem = first.articles[0]
    expect(firstItem.status).toBe('unstable')
    expect(firstItem.urlStatus).toBe('resolved')
    expect(firstItem.url).toBe('https://example.com/article/test-article')
    expect(first.boundary.providerConfigured).toBe(false)
    expect(first.boundary.taggerInjected).toBe(true)
    expect(first.boundary.remoteVerified).toBe(false)

    const second = await runAutoPrepare({
      root,
      cache: first.nextCache,
      tagger,
      taggerIdentity: 'fake-tagger@v1',
      previewOptions: PREVIEW_OPTS
    })
    expect(tagger).toHaveBeenCalledTimes(1)
    expect(second.articles[0].status).toBe('ready')
    expect(second.articles[0].tags).toEqual(GOOD_TAGS)
    expect(second.articles[0].tagsSource).toBe('tagger')
    expect(second.boundary.taggerCalls).toBe(1)
    expect(second.boundary.modelCalled).toBe(false)
    // prepared 副本带 tags，参与 copy contentHash。
    const prepared = second.preparedArticles[0]
    expect(prepared.frontmatter.tags).toEqual(GOOD_TAGS)
    expect(prepared.url).toBe('https://example.com/article/test-article')
    expect(prepared.copyContentHash || prepared.contentHash).toBeTruthy()
  })

  test('扫描只读：不改写 article.md，也不创建 .state 等默认文件', async () => {
    const root = makeRoot()
    const { articleDir } = writeRaw(
      root,
      'post-a',
      baseFrontmatter({ tags: ['营销'] })
    )
    const before = fs.readFileSync(path.join(articleDir, 'article.md'), 'utf8')
    const beforeEntries = fs.readdirSync(root).sort()

    await runAutoPrepare({ root, previewOptions: PREVIEW_OPTS })
    await runAutoPrepare({ root, previewOptions: PREVIEW_OPTS })

    const after = fs.readFileSync(path.join(articleDir, 'article.md'), 'utf8')
    expect(after).toBe(before)
    expect(fs.readdirSync(root).sort()).toEqual(beforeEntries)
  })

  test('内容变化重置稳定性，原地保存不等于直接 ready', async () => {
    const root = makeRoot()
    const { articleDir } = writeRaw(root, 'post-a', baseFrontmatter())
    const tagger = jest.fn(async () => {
      await Promise.resolve()
      return GOOD_TAGS
    })

    const first = await runAutoPrepare({
      root,
      tagger,
      taggerIdentity: 'id',
      previewOptions: PREVIEW_OPTS
    })
    expect(first.articles[0].status).toBe('unstable')

    // 原地保存修改正文
    const file = path.join(articleDir, 'article.md')
    fs.appendFileSync(file, '\n新增一段。\n', 'utf8')

    const second = await runAutoPrepare({
      root,
      cache: first.nextCache,
      tagger,
      taggerIdentity: 'id',
      previewOptions: PREVIEW_OPTS
    })
    expect(tagger).not.toHaveBeenCalled()
    expect(second.articles[0].status).toBe('unstable')
    expect(second.articles[0].reason).toContain('content-changed')

    const third = await runAutoPrepare({
      root,
      cache: second.nextCache,
      tagger,
      taggerIdentity: 'id',
      previewOptions: PREVIEW_OPTS
    })
    expect(tagger).toHaveBeenCalledTimes(1)
    expect(third.articles[0].status).toBe('ready')
  })

  test('assets 内容变化重置稳定性', async () => {
    const root = makeRoot()
    const { articleDir } = writeRaw(root, 'post-a', baseFrontmatter({ tags: ['营销'] }))
    const first = await runAutoPrepare({ root, previewOptions: PREVIEW_OPTS })
    expect(first.articles[0].status).toBe('unstable')

    fs.writeFileSync(path.join(articleDir, 'assets', 'cover.jpg'), 'new-bytes')

    const second = await runAutoPrepare({
      root,
      cache: first.nextCache,
      previewOptions: PREVIEW_OPTS
    })
    expect(second.articles[0].status).toBe('unstable')
    expect(second.articles[0].reason).toContain('assets-changed')
  })
})

describe('auto-prepare：缓存复用与变更复核', () => {
  test('同 id 同 hash 已准备成功不重复调用 AI', async () => {
    const root = makeRoot()
    writeRaw(root, 'post-a', baseFrontmatter())
    const tagger = jest.fn(async () => {
      await Promise.resolve()
      return GOOD_TAGS
    })

    const first = await runAutoPrepare({
      root,
      tagger,
      taggerIdentity: 'id@1',
      previewOptions: PREVIEW_OPTS
    })
    const second = await runAutoPrepare({
      root,
      cache: first.nextCache,
      tagger,
      taggerIdentity: 'id@1',
      previewOptions: PREVIEW_OPTS
    })
    expect(second.articles[0].status).toBe('ready')
    expect(tagger).toHaveBeenCalledTimes(1)

    const third = await runAutoPrepare({
      root,
      cache: second.nextCache,
      tagger,
      taggerIdentity: 'id@1',
      previewOptions: PREVIEW_OPTS
    })
    expect(third.articles[0].status).toBe('unchanged')
    expect(third.articles[0].reason).toBe('cache-hit')
    expect(tagger).toHaveBeenCalledTimes(1)
    expect(third.boundary.taggerCalls).toBe(0)
  })

  test('invalidateSources 只对指定来源强制重产出 READY，复用缓存 tags 且不再调用 AI', async () => {
    const root = makeRoot()
    writeRaw(root, 'post-a', baseFrontmatter())
    writeRaw(
      root,
      'post-b',
      baseFrontmatter({ id: 'article-002', slug: 'test-article-2' })
    )
    const tagger = jest.fn(async () => {
      await Promise.resolve()
      return GOOD_TAGS
    })

    const first = await runAutoPrepare({
      root,
      tagger,
      taggerIdentity: 'id@1',
      previewOptions: PREVIEW_OPTS
    })
    const second = await runAutoPrepare({
      root,
      cache: first.nextCache,
      tagger,
      taggerIdentity: 'id@1',
      previewOptions: PREVIEW_OPTS
    })
    expect(second.articles.every(item => item.status === 'ready')).toBe(true)
    expect(tagger).toHaveBeenCalledTimes(2)

    // 仅 article-001 被标记可重试：它重新产出 ready（而非 unchanged），复用缓存 tags；
    // article-002 保持 unchanged，缓存不被牵连。
    const third = await runAutoPrepare({
      root,
      cache: second.nextCache,
      tagger,
      taggerIdentity: 'id@1',
      previewOptions: PREVIEW_OPTS,
      invalidateSources: ['article-001']
    })
    const byId = Object.fromEntries(third.articles.map(item => [item.id, item]))
    expect(byId['article-001'].status).toBe('ready')
    expect(byId['article-002'].status).toBe('unchanged')
    expect(tagger).toHaveBeenCalledTimes(2)
    expect(third.boundary.taggerCalls).toBe(0)
    expect(third.nextCache.articles['article-002'].status).toBe('ready')
  })

  test('同 id 内容变更的已有成功项默认 changed-needs-review，不自动覆盖', async () => {
    const root = makeRoot()
    const { articleDir } = writeRaw(root, 'post-a', baseFrontmatter())
    const tagger = jest.fn(async () => {
      await Promise.resolve()
      return GOOD_TAGS
    })

    const first = await runAutoPrepare({
      root,
      tagger,
      taggerIdentity: 'id@1',
      previewOptions: PREVIEW_OPTS
    })
    const second = await runAutoPrepare({
      root,
      cache: first.nextCache,
      tagger,
      taggerIdentity: 'id@1',
      previewOptions: PREVIEW_OPTS
    })
    expect(second.articles[0].status).toBe('ready')

    fs.appendFileSync(
      path.join(articleDir, 'article.md'),
      '\n更新后的段落。\n',
      'utf8'
    )

    // 变更需先稳定一次，再命中 changed-needs-review
    const third = await runAutoPrepare({
      root,
      cache: second.nextCache,
      tagger,
      taggerIdentity: 'id@1',
      previewOptions: PREVIEW_OPTS
    })
    expect(third.articles[0].status).toBe('unstable')

    const fourth = await runAutoPrepare({
      root,
      cache: third.nextCache,
      tagger,
      taggerIdentity: 'id@1',
      previewOptions: PREVIEW_OPTS
    })
    expect(fourth.articles[0].status).toBe('changed-needs-review')
    expect(fourth.articles[0].reason).toContain('content-or-assets-changed')
    // 不重复调用 AI，也不覆盖缓存里的旧成功项
    expect(tagger).toHaveBeenCalledTimes(1)
    expect(fourth.nextCache.articles['article-001'].tags).toEqual(GOOD_TAGS)
  })

  test('tagger identity 变化触发重新准备（changed-needs-review）', async () => {
    const root = makeRoot()
    writeRaw(root, 'post-a', baseFrontmatter())
    const tagger = jest.fn(async () => {
      await Promise.resolve()
      return GOOD_TAGS
    })

    const first = await runAutoPrepare({
      root,
      tagger,
      taggerIdentity: 'id@1',
      previewOptions: PREVIEW_OPTS
    })
    const second = await runAutoPrepare({
      root,
      cache: first.nextCache,
      tagger,
      taggerIdentity: 'id@1',
      previewOptions: PREVIEW_OPTS
    })
    expect(second.articles[0].status).toBe('ready')

    const third = await runAutoPrepare({
      root,
      cache: second.nextCache,
      tagger,
      taggerIdentity: 'id@2',
      previewOptions: PREVIEW_OPTS
    })
    expect(third.articles[0].status).toBe('changed-needs-review')
    expect(third.articles[0].reason).toContain('tagger-identity-changed')
  })

  test('allowedTags 指纹变化触发重新准备', async () => {
    const root = makeRoot()
    writeRaw(root, 'post-a', baseFrontmatter())
    const tagger = jest.fn(async () => {
      await Promise.resolve()
      return GOOD_TAGS
    })

    const first = await runAutoPrepare({
      root,
      tagger,
      taggerIdentity: 'id@1',
      allowedTags: ['创业', '营销'],
      previewOptions: PREVIEW_OPTS
    })
    const second = await runAutoPrepare({
      root,
      cache: first.nextCache,
      tagger,
      taggerIdentity: 'id@1',
      allowedTags: ['创业', '营销'],
      previewOptions: PREVIEW_OPTS
    })
    expect(second.articles[0].status).toBe('ready')

    const third = await runAutoPrepare({
      root,
      cache: second.nextCache,
      tagger,
      taggerIdentity: 'id@1',
      allowedTags: ['创业', '营销', '技术'],
      previewOptions: PREVIEW_OPTS
    })
    expect(third.articles[0].status).toBe('changed-needs-review')
    expect(third.articles[0].reason).toContain('allowed-tags-changed')
  })
})

describe('auto-prepare：tags 规则', () => {
  test('手工非空 tags 原样保留、优先于 tagger', async () => {
    const root = makeRoot()
    writeRaw(root, 'post-a', baseFrontmatter({ tags: ['营销', '创业'] }))
    const tagger = jest.fn(async () => {
      await Promise.resolve()
      return GOOD_TAGS
    })

    const first = await runAutoPrepare({
      root,
      tagger,
      taggerIdentity: 'id',
      previewOptions: PREVIEW_OPTS
    })
    const second = await runAutoPrepare({
      root,
      cache: first.nextCache,
      tagger,
      taggerIdentity: 'id',
      previewOptions: PREVIEW_OPTS
    })
    expect(second.articles[0].status).toBe('ready')
    expect(second.articles[0].tags).toEqual(['营销', '创业'])
    expect(second.articles[0].tagsSource).toBe('article')
    expect(tagger).not.toHaveBeenCalled()
  })

  test('坏 AI 返回（markdown/URL/超长/重复/过多/非数组）保留未完成，零副作用', async () => {
    const badOutputs = [
      'not-an-array',
      ['**加粗**'],
      ['https://evil.example'],
      ['a'.repeat(31)],
      ['营销', '营销'],
      ['a', 'b', 'c', 'd', 'e', 'f'],
      [''],
      ['tag with\nnewline']
    ]

    for (const bad of badOutputs) {
      const root = makeRoot()
      writeRaw(root, 'post-a', baseFrontmatter())
      const tagger = jest.fn(async () => {
        await Promise.resolve()
        return bad
      })

      const first = await runAutoPrepare({
        root,
        tagger,
        taggerIdentity: 'id',
        previewOptions: PREVIEW_OPTS
      })
      const second = await runAutoPrepare({
        root,
        cache: first.nextCache,
        tagger,
        taggerIdentity: 'id',
        previewOptions: PREVIEW_OPTS
      })
      const item = second.articles[0]
      expect(item.status).toBe('pending-ai')
      expect(item.tags).toBeNull()
      expect(second.preparedArticles).toBeUndefined()
      // 缓存没有 ready 条目
      expect(second.nextCache.articles['article-001']).toBeUndefined()
    }
  })

  test('AI 抛错保留未完成，不吞成成功', async () => {
    const root = makeRoot()
    writeRaw(root, 'post-a', baseFrontmatter())
    const tagger = jest.fn(async () => {
      await Promise.resolve()
      throw new Error('boom')
    })

    const first = await runAutoPrepare({
      root,
      tagger,
      taggerIdentity: 'id',
      previewOptions: PREVIEW_OPTS
    })
    const second = await runAutoPrepare({
      root,
      cache: first.nextCache,
      tagger,
      taggerIdentity: 'id',
      previewOptions: PREVIEW_OPTS
    })
    const item = second.articles[0]
    expect(item.status).toBe('pending-ai')
    expect(item.reason).toBe('tagger-failed')
    expect(item.diagnostics.some(d => d.code === 'auto.tagger-failed')).toBe(
      true
    )
    expect(second.nextCache.articles['article-001']).toBeUndefined()
  })

  test('validateTags：allowedTags 限制，不新增 schema 选项', () => {
    const ok = validateTags(['创业'], { allowedTags: ['创业', '营销'] })
    expect(ok.ok).toBe(true)
    expect(ok.tags).toEqual(['创业'])

    const bad = validateTags(['新标签'], { allowedTags: ['创业', '营销'] })
    expect(bad.ok).toBe(false)
    expect(bad.diagnostics[0].code).toBe('tags.not-allowed')

    expect(validateTags('x').ok).toBe(false)
    expect(validateTags([]).ok).toBe(false)
    expect(validateTags(['ok', 'ok']).ok).toBe(false)
  })
})

describe('auto-prepare：失败隔离与路径安全', () => {
  test('重复 source ID 两篇都失败关闭，其余独立文章继续', async () => {
    const root = makeRoot()
    writeRaw(root, 'dup-1', baseFrontmatter({ id: 'same-id', slug: 's1' }))
    writeRaw(root, 'dup-2', baseFrontmatter({ id: 'same-id', slug: 's2' }))
    writeRaw(root, 'ok-a', baseFrontmatter({ id: 'ok-id', slug: 'ok-slug' }))

    const first = await runAutoPrepare({ root, previewOptions: PREVIEW_OPTS })
    // 首次扫描本就 unstable，这里关注重复 id 被阻断且独立文章继续。
    const dupItems = first.articles.filter(a => a.reason === 'duplicate-source-id')
    expect(dupItems).toHaveLength(2)
    const okItem = first.articles.find(a => a.id === 'ok-id')
    // 独立文章不受影响：首次只是 unstable，队列继续
    expect(okItem.status).toBe('unstable')
  })

  test('一级子目录 symlink/junction 被跳过且报错，真实目录仍处理', async () => {
    const root = makeRoot()
    writeRaw(root, 'real-a', baseFrontmatter({ id: 'real-id' }))
    const outside = makeRoot()
    writeRaw(outside, 'escape', baseFrontmatter({ id: 'escape-id' }))

    const linkPath = path.join(root, 'linked')
    let created = createSymlink(
      path.join(outside, 'escape'),
      linkPath,
      process.platform === 'win32' ? 'junction' : 'dir'
    )
    if (!created) {
      created = createSymlink(
        path.join(outside, 'escape'),
        linkPath,
        process.platform === 'win32' ? 'file' : 'dir'
      )
    }
    if (!created) {
      // 系统不允许创建 link 时，用函数级 mock 稳定模拟 junction：真实目录放在
      // root 下，但 realpath 解到外部目录，触发与 junction 相同的边界判定。
      fs.mkdirSync(linkPath, { recursive: true })
      const real = fs.realpathSync.native
      jest.spyOn(fs.realpathSync, 'native').mockImplementation(file =>
        path.resolve(String(file)) === path.resolve(linkPath)
          ? path.join(outside, 'escape')
          : real(file)
      )
    }

    const report = await runAutoPrepare({ root, previewOptions: PREVIEW_OPTS })
    expect(
      report.diagnostics.some(d => d.code === 'auto.dir-symlink-skipped')
    ).toBe(true)
    const ids = report.articles.map(a => a.id)
    expect(ids).toContain('real-id')
    expect(ids).not.toContain('escape-id')
  })

  test('article assets symlink/junction to outside is blocked before external read', () => {
    const root = makeRoot()
    const outside = makeRoot()
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'EXTERNAL_SECRET')
    const articleDir = path.join(root, 'linked-asset')
    fs.mkdirSync(path.join(articleDir, 'assets'), { recursive: true })
    fs.writeFileSync(
      path.join(articleDir, 'article.md'),
      `---\n${toYaml(baseFrontmatter({ tags: ['营销'] }))}\n---\n\n## 小节\n\n正文。\n`,
      'utf8'
    )
    const assetPath = path.join(articleDir, 'assets', 'cover.jpg')
    const linked = createSymlink(path.join(outside, 'secret.txt'), assetPath, 'file')
    if (!linked) {
      // 无法创建真实 symlink：mock 该资源 realpath 指向外部文件，防线仍须阻断。
      fs.writeFileSync(assetPath, 'local-bytes')
      const real = fs.realpathSync.native
      jest.spyOn(fs.realpathSync, 'native').mockImplementation(file =>
        path.resolve(String(file)) === path.resolve(assetPath)
          ? path.join(outside, 'secret.txt')
          : real(file)
      )
    }

    const openedFds = new Map()
    const originalOpen = fs.openSync
    jest.spyOn(fs, 'openSync').mockImplementation((file, ...args) => {
      const fd = originalOpen.call(fs, file, ...args)
      if (typeof file === 'string') openedFds.set(fd, path.resolve(file))
      return fd
    })
    const innerRead = fs.readFileSync
    const externalReads = []
    const outsideRoot = path.resolve(outside)
    jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      const resolved =
        typeof file === 'string'
          ? path.resolve(file)
          : typeof file === 'number'
            ? openedFds.get(file)
            : null
      if (resolved && resolved.startsWith(outsideRoot)) externalReads.push(resolved)
      return innerRead.call(fs, file, ...args)
    })

    const scan = scanArticle({ dirName: 'linked-asset', articleDir })
    expect(scan.kind).toBe('blocked')
    expect(scan.diagnostics.some(d => d.code.startsWith('auto.assets'))).toBe(
      true
    )
    expect(externalReads).toEqual([])
  })

  test('readBoundFile rejects lexical .. / absolute escapes and never reads outside', () => {
    const root = makeRoot()
    const outside = makeRoot()
    writeRaw(root, 'a', baseFrontmatter())
    fs.writeFileSync(path.join(outside, 'secret.txt'), 'EXTERNAL_SECRET')
    const { trust } = auto.scanRoot(root)
    const articleDir = path.join(root, 'a')
    const outsideFile = path.join(outside, 'secret.txt')

    const openedFds = new Map()
    const originalOpen = fs.openSync
    jest.spyOn(fs, 'openSync').mockImplementation((file, ...args) => {
      const fd = originalOpen.call(fs, file, ...args)
      if (typeof file === 'string') openedFds.set(fd, path.resolve(file))
      return fd
    })
    const innerRead = fs.readFileSync
    const externalReads = []
    const outsideRoot = path.resolve(outside)
    jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      const resolved =
        typeof file === 'string'
          ? path.resolve(file)
          : typeof file === 'number'
            ? openedFds.get(file)
            : null
      if (resolved && resolved.startsWith(outsideRoot)) externalReads.push(resolved)
      return innerRead.call(fs, file, ...args)
    })

    expect(() => auto.readBoundFile(outsideFile, trust, articleDir)).toThrow()
    expect(() =>
      auto.readBoundFile(
        path.join(articleDir, '..', '..', 'outside.txt'),
        trust,
        articleDir
      )
    ).toThrow()
    expect(() =>
      auto.readBoundFile(path.join(articleDir, 'assets', '..', '..', 'x'), trust, articleDir)
    ).toThrow()
    expect(externalReads).toEqual([])
  })

  test('坏 front matter 只 block 该目录，其他目录继续', async () => {
    const root = makeRoot()
    writeRaw(root, 'good-a', baseFrontmatter({ id: 'good-id' }))
    const badDir = path.join(root, 'bad-md')
    fs.mkdirSync(path.join(badDir, 'assets'), { recursive: true })
    fs.writeFileSync(path.join(badDir, 'article.md'), 'not frontmatter\n', 'utf8')

    const report = await runAutoPrepare({ root, previewOptions: PREVIEW_OPTS })
    const bad = report.articles.find(a => a.dir === 'bad-md')
    const good = report.articles.find(a => a.id === 'good-id')
    expect(bad.status).toBe('blocked')
    expect(good.status).toBe('unstable')
    expect(report.summary.blocked).toBe(1)
  })
})

describe('auto-prepare：URL 规则', () => {
  test('无法精确解析 URL 时 unresolved 且不 ready', async () => {
    const root = makeRoot()
    writeRaw(root, 'post-a', baseFrontmatter({ tags: ['营销'] }))

    // 缺少 siteUrl / postUrlPrefix
    const first = await runAutoPrepare({ root })
    const second = await runAutoPrepare({
      root,
      cache: first.nextCache
    })
    const item = second.articles[0]
    expect(item.status).toBe('blocked')
    expect(item.reason).toBe('url-unresolved')
    expect(item.urlStatus).toBe('unresolved')
    expect(item.url).toBeNull()
    expect(second.preparedArticles).toBeUndefined()
  })

  test('URL 与有效 hash 一致，未知占位符 unresolved', async () => {
    const root = makeRoot()
    writeRaw(root, 'post-a', baseFrontmatter({ slug: 'hello', tags: ['营销'] }))
    const first = await runAutoPrepare({
      root,
      previewOptions: { siteUrl: 'https://abc.dev', postUrlPrefix: '%unknown%' }
    })
    const second = await runAutoPrepare({
      root,
      cache: first.nextCache,
      previewOptions: { siteUrl: 'https://abc.dev', postUrlPrefix: '%unknown%' }
    })
    expect(second.articles[0].status).toBe('blocked')
    expect(second.articles[0].urlStatus).toBe('unresolved')
  })
})


async function twice(root, options = {}) {
  const args = { root, previewOptions: PREVIEW_OPTS, ...options }
  const first = await runAutoPrepare(args)
  return runAutoPrepare({ ...args, cache: first.nextCache })
}

describe('audit regressions', () => {
  test.each([
    { date: 'not-a-date' }, { status: 'nonsense' }, { cover: '../outside.jpg' },
    { tags: 'Manual' }, { title: [] }
  ])('local constraints block before tagger: %j', async fields => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter(fields))
    const tagger = jest.fn(() => GOOD_TAGS)
    const report = await twice(root, { tagger })
    expect(report.articles[0].status).toBe('blocked')
    expect(tagger).not.toHaveBeenCalled()
    expect(report.preparedArticles).toBeUndefined()
  })

  test('manual allowedTags, blocked assets ID, and independent failure isolation', async () => {
    const root = makeRoot()
    const bad = writeRaw(root, 'a', baseFrontmatter({ id: 'dup' }))
    fs.rmSync(path.join(bad.articleDir, 'assets'), { recursive: true })
    fs.writeFileSync(path.join(bad.articleDir, 'assets'), 'not directory')
    writeRaw(root, 'b', baseFrontmatter({ id: 'dup' }))
    writeRaw(root, 'c', baseFrontmatter({ id: 'manual', tags: ['Manual'] }))
    writeRaw(root, 'd', baseFrontmatter({ id: 'fail', title: 'Fail' }))
    writeRaw(root, 'e', baseFrontmatter({ id: 'ok' }))
    const tagger = jest.fn(({ title }) => {
      if (title === 'Fail') throw new Error('SECRET_CREDENTIAL')
      return ['Other']
    })
    const report = await twice(root, { tagger, allowedTags: ['Other'] })
    expect(report.articles.map(item => item.status)).toEqual([
      'blocked', 'blocked', 'blocked', 'blocked', 'blocked'
    ])
    expect(JSON.stringify(report)).not.toContain('SECRET_CREDENTIAL')
    expect(report.nextCache.articles.dup).toBeUndefined()
  })

  test('public serialization excludes body, internal cache and third party raw output', async () => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter(), `## Section

PRIVATE_BODY`)
    const report = await twice(root, { tagger: () => ['<SECRET_TOKEN>'] })
    const serialized = JSON.stringify(report)
    expect(serialized).not.toContain('PRIVATE_BODY')
    expect(serialized).not.toContain('SECRET_TOKEN')
    expect(serialized).not.toContain('preparedArticles')
    expect(serialized).not.toContain('nextCache')
    expect(report.articles[0].status).toBe('pending-ai')
  })

  test('unknown array fields including symbols rejected; overlong input never calls tagger', async () => {
    expect(validateTags(Object.assign(['ok'], { extra: 'secret' })).ok).toBe(false)
    const tags = ['ok']
    tags[Symbol('extra')] = true
    expect(validateTags(tags).ok).toBe(false)
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter(), 'x'.repeat(auto.MAX_AI_INPUT_LENGTH + 1))
    const tagger = jest.fn(() => GOOD_TAGS)
    const report = await twice(root, { tagger })
    expect(report.articles[0].reason).toBe('ai-input-too-long')
    expect(report.articles[0].diagnostics[0].code).toBe('auto.ai-input-too-long')
    expect(tagger).not.toHaveBeenCalled()
  })

  test.each(['body', 'media', 'root', 'dir', 'article', 'assets', 'EACCES'])(
    'await snapshot change fails closed: %s', async change => {
      const root = makeRoot()
      const { articleDir } = writeRaw(root, 'a', baseFrontmatter())
      const first = await runAutoPrepare({ root, previewOptions: PREVIEW_OPTS })
      const tagger = jest.fn(() => {
        if (change === 'body') fs.appendFileSync(path.join(articleDir, 'article.md'), 'changed')
        if (change === 'media') fs.appendFileSync(path.join(articleDir, 'assets/cover.jpg'), 'changed')
        if (change === 'root' || change === 'dir' || change === 'article' || change === 'assets') {
          const target = change === 'root' ? root : change === 'dir' ? articleDir : change === 'article'
            ? path.join(articleDir, 'article.md') : path.join(articleDir, 'assets')
          // Windows 的 lstat.ino 约 1.857e16，超过 Number.MAX_SAFE_INTEGER，
          // ino+1 会舍入成同一个 double（before===after）导致根本没触发身份变化；
          // birthtimeMs 是常规可表示数值，改动后 before!==after 可确定触发。
          const original = fs.lstatSync
          const before = Number(original(target).birthtimeMs)
          const after = before + 1000
          expect(before).not.toBe(after)
          jest.spyOn(fs, 'lstatSync').mockImplementation((file, ...args) => {
            const stat = original(file, ...args)
            if (path.resolve(file) === path.resolve(target)) {
              return new Proxy(stat, { get: (obj, key) => key === 'birthtimeMs' ? after : obj[key] })
            }
            return stat
          })
        }
        if (change === 'EACCES') {
          jest.spyOn(fs.realpathSync, 'native').mockImplementation(() => {
            throw Object.assign(new Error('PRIVATE_FAILURE'), { code: 'EACCES' })
          })
        }
        return GOOD_TAGS
      })
      const report = await runAutoPrepare({ root, cache: first.nextCache, tagger, previewOptions: PREVIEW_OPTS })
      expect(tagger).toHaveBeenCalledTimes(1)
      expect(report.articles[0].status).toBe('blocked')
      expect(report.articles[0].reason).toBe('snapshot-changed-or-unverifiable')
      expect(report.nextCache.articles['article-001']).toBeUndefined()
      expect(report.preparedArticles).toBeUndefined()
    }
  )

  test('root junction substitution after scanRoot never reads external body (deterministic)', () => {
    const root = makeRoot()
    const outside = makeRoot()
    const { articleDir } = writeRaw(root, 'a', baseFrontmatter())
    const outsideArticle = writeRaw(outside, 'a', baseFrontmatter({ id: 'outside' }), 'EXTERNAL_SECRET')
    const scanned = auto.scanRoot(root)
    const real = fs.realpathSync.native
    jest.spyOn(fs.realpathSync, 'native').mockImplementation(file =>
      path.resolve(file) === root ? outside : real(file))
    // spy 只记录「外部候选正文/资源」路径；Jest/expect 自身加载 .js 文件不计入。
    const externalDirs = [outsideArticle.articleDir, path.join(outsideArticle.articleDir, 'assets')]
    const externalCandidates = file => {
      const abs = path.resolve(String(file))
      return abs === outsideArticle.articleFile ||
        abs === path.join(outsideArticle.articleDir, 'assets', 'cover.jpg') ||
        externalDirs.some(d => path.resolve(d) === abs)
    }
    // readBoundFile 用 fd 读取；测试必须把数字 fd 映射回路径，否则漏记外部读取。
    const openedFds = new Map()
    const originalOpen = fs.openSync
    jest.spyOn(fs, 'openSync').mockImplementation((file, ...args) => {
      const fd = originalOpen.call(fs, file, ...args)
      if (typeof file === 'string') openedFds.set(fd, path.resolve(file))
      return fd
    })
    const inner = fs.readFileSync
    const externalReads = []
    jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      const resolved =
        typeof file === 'string'
          ? path.resolve(file)
          : typeof file === 'number'
            ? openedFds.get(file)
            : null
      if (resolved && externalCandidates(resolved)) externalReads.push(resolved)
      return inner.call(fs, file, ...args)
    })
    expect(() => scanArticle({ dirName: 'a', articleDir, trust: scanned.trust })).toThrow()
    expect(externalReads).toEqual([])
  })

  test('fd reads are tracked so numeric fs.readFileSync(fd) cannot hide external reads', () => {
    const root = makeRoot()
    const { articleDir } = writeRaw(root, 'a', baseFrontmatter())
    const openedFds = new Map()
    const originalOpen = fs.openSync
    jest.spyOn(fs, 'openSync').mockImplementation((file, ...args) => {
      const fd = originalOpen.call(fs, file, ...args)
      if (typeof file === 'string') openedFds.set(fd, path.resolve(file))
      return fd
    })
    const inner = fs.readFileSync
    const fdReads = []
    jest.spyOn(fs, 'readFileSync').mockImplementation((file, ...args) => {
      if (typeof file === 'number') fdReads.push(openedFds.get(file))
      return inner.call(fs, file, ...args)
    })
    const scan = scanArticle({ dirName: 'a', articleDir })
    expect(scan.kind).toBe('ok')
    const names = fdReads.filter(Boolean).map(file => path.basename(file))
    expect(names).toContain('article.md')
    expect(names).toContain('cover.jpg')
    expect(scan.articleSourceHash).toBe(
      require('crypto')
        .createHash('sha256')
        .update(fs.readFileSync(path.join(articleDir, 'article.md')))
        .digest('hex')
    )
  })

  test('cache hit also checks final snapshot; EACCES cannot return unchanged', async () => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter())
    const ready = await twice(root, { tagger: () => GOOD_TAGS })
    const scan = scanArticle({ dirName: 'a', articleDir: path.join(root, 'a') })
    jest.spyOn(fs.realpathSync, 'native').mockImplementation(() => { throw new Error('EACCES') })
    const result = await auto.prepareArticle({ scan, stable: true, cache: ready.nextCache,
      previewOptions: PREVIEW_OPTS })
    expect(result.status).toBe('blocked')
    expect(result.prepared).toBeNull()
    expect(result.cacheUpdate).toBeNull()
  })

  test('prepared satisfies sync/publish article contract and hash exactly; source untouched', async () => {
    const root = makeRoot()
    const { articleDir } = writeRaw(root, 'a', baseFrontmatter())
    const file = path.join(articleDir, 'article.md')
    const before = fs.readFileSync(file, 'utf8')
    const report = await twice(root, { tagger: () => GOOD_TAGS })
    const prepared = report.preparedArticles[0]
    const { contentHash } = require('../lib/article')
    expect(prepared.hash).toBe(contentHash(prepared.frontmatter, prepared.body))
    expect(prepared.contentHash).toBe(prepared.hash)
    expect(prepared.hash).not.toBe(contentHash(baseFrontmatter(), prepared.body))
    expect(prepared.file).toBe('article.md')
    expect(prepared.articleFile).toBe(file)
    expect(Array.isArray(prepared.diagnostics)).toBe(true)
    expect(prepared.frontmatter.tags).toEqual(GOOD_TAGS)
    expect(fs.readFileSync(file, 'utf8')).toBe(before)
    expect(JSON.stringify(report)).not.toContain(prepared.body)
  })

  test.each(['trailing-space', 'crlf'])(
    'tagger await raw byte change with same canonical hash blocks: %s',
    async change => {
      const root = makeRoot()
      const { articleDir } = writeRaw(root, 'a', baseFrontmatter())
      const file = path.join(articleDir, 'article.md')
      const first = await runAutoPrepare({ root, previewOptions: PREVIEW_OPTS })
      const pending = first.nextCache.pending['dir:a']
      expect(pending.contentHash).toBeTruthy()

      const tagger = jest.fn(async () => {
        await Promise.resolve()
        const text = fs.readFileSync(file, 'utf8')
        if (change === 'trailing-space') {
          fs.appendFileSync(file, '   ')
        } else {
          fs.writeFileSync(file, text.replace(/\n/g, '\r\n'))
        }
        return GOOD_TAGS
      })
      const second = await runAutoPrepare({
        root,
        cache: first.nextCache,
        tagger,
        taggerIdentity: 'id@1',
        previewOptions: PREVIEW_OPTS
      })
      const item = second.articles[0]
      expect(tagger).toHaveBeenCalledTimes(1)
      expect(item.status).toBe('blocked')
      expect(item.reason).toBe('snapshot-changed-or-unverifiable')
      expect(second.preparedArticles).toBeUndefined()
      expect(second.nextCache.articles['article-001']).toBeUndefined()
      // 规范化 hash 未变，证明原始字节快照与内容 hash 是两个独立证明。
      const rescan = scanArticle({ dirName: 'a', articleDir })
      expect(rescan.contentHash).toBe(pending.contentHash)
      expect(rescan.articleSourceHash).not.toBe(null)
    }
  )

  test('cache hit requires current URL resolved and equal to cached URL', async () => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter({ tags: ['营销'] }))
    const first = await runAutoPrepare({ root, previewOptions: PREVIEW_OPTS })
    const second = await runAutoPrepare({
      root,
      cache: first.nextCache,
      previewOptions: PREVIEW_OPTS
    })
    expect(second.articles[0].status).toBe('ready')
    expect(second.articles[0].url).toBe('https://example.com/article/test-article')

    const changed = await runAutoPrepare({
      root,
      cache: second.nextCache,
      previewOptions: { siteUrl: 'https://other.example', postUrlPrefix: 'article' }
    })
    expect(changed.articles[0].status).toBe('changed-needs-review')
    expect(changed.articles[0].reason).toBe('url-changed')
    expect(changed.articles[0].url).toBe(
      'https://other.example/article/test-article'
    )
    expect(changed.nextCache.articles['article-001'].url).toBe(
      'https://example.com/article/test-article'
    )

    const missing = await runAutoPrepare({ root, cache: second.nextCache })
    expect(missing.articles[0].status).toBe('changed-needs-review')
    expect(missing.articles[0].reason).toBe('url-changed')
    expect(missing.articles[0].urlStatus).toBe('unresolved')
  })

  test('final rescan catches newly created candidate slug conflicts and preserves old unrelated cache', async () => {
    const root = makeRoot()
    const a = writeRaw(root, 'a', baseFrontmatter({ id: 'a-id', slug: 'shared-slug' }))
    writeRaw(root, 'independent', baseFrontmatter({ id: 'independent-id', slug: 'alone-slug', tags: ['营销'] }))
    const first = await runAutoPrepare({ root, previewOptions: PREVIEW_OPTS })
    const tagger = jest.fn(async () => {
      await Promise.resolve()
      writeRaw(root, 'b', baseFrontmatter({ id: 'b-id', slug: 'shared-slug', tags: ['营销'] }))
      return GOOD_TAGS
    })
    const report = await runAutoPrepare({ root, cache: first.nextCache, tagger, taggerIdentity: 'id@1', previewOptions: PREVIEW_OPTS })
    expect(tagger).toHaveBeenCalledTimes(1)
    expect(report.articles.find(item => item.dir === 'a')).toMatchObject({ status: 'blocked', reason: 'duplicate-slug' })
    expect(report.articles.find(item => item.dir === 'b')).toMatchObject({ status: 'blocked', reason: 'duplicate-slug' })
    expect(report.articles.find(item => item.dir === 'b').conflictOnly).toBe(true)
    expect(report.articles.find(item => item.dir === 'independent').status).toBe('ready')
    expect(report.preparedArticles.map(item => item.id)).toEqual(['independent-id'])
    expect(report.nextCache.articles['a-id']).toBeUndefined()
    expect(report.nextCache.articles['b-id']).toBeUndefined()
    expect(fs.existsSync(path.join(a.articleDir, 'article.md'))).toBe(true)
  })

  test('历史 ready 缓存保留：新增同 slug 人工稿只冲突本轮，解除后旧稿 unchanged 且不重新调用 tagger', async () => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter({ id: 'history-id', slug: 'history-slug', tags: ['营销'] }))
    const first = await runAutoPrepare({ root, taggerIdentity: 'id@1', previewOptions: PREVIEW_OPTS })
    const second = await runAutoPrepare({ root, cache: first.nextCache, taggerIdentity: 'id@1', previewOptions: PREVIEW_OPTS })
    expect(second.articles[0].status).toBe('ready')
    const historyEntry = second.nextCache.articles['history-id']
    expect(historyEntry.status).toBe('ready')

    writeRaw(root, 'manual', baseFrontmatter({ id: 'manual-id', slug: 'history-slug', tags: ['营销'] }))
    const tagger = jest.fn()
    const conflict = await runAutoPrepare({
      root,
      cache: second.nextCache,
      tagger,
      taggerIdentity: 'id@1',
      previewOptions: PREVIEW_OPTS
    })
    expect(conflict.articles.find(item => item.dir === 'a')).toMatchObject({
      status: 'blocked',
      reason: 'duplicate-slug'
    })
    expect(conflict.articles.find(item => item.dir === 'manual')).toMatchObject({
      status: 'blocked',
      reason: 'duplicate-slug'
    })
    expect(conflict.nextCache.articles['history-id']).toEqual(historyEntry)
    expect(conflict.nextCache.articles['manual-id']).toBeUndefined()
    expect(conflict.preparedArticles).toBeUndefined()
    expect(tagger).not.toHaveBeenCalled()

    fs.rmSync(path.join(root, 'manual'), { recursive: true, force: true })
    const recovered = await runAutoPrepare({
      root,
      cache: conflict.nextCache,
      tagger,
      taggerIdentity: 'id@1',
      previewOptions: PREVIEW_OPTS
    })
    expect(recovered.articles.find(item => item.dir === 'a')).toMatchObject({
      status: 'unchanged'
    })
    expect(recovered.nextCache.articles['history-id']).toEqual(historyEntry)
    expect(tagger).not.toHaveBeenCalled()
  })

  test('await tagger 期间新建目录文章复用 prepared slug：A 失败关闭且无 prepared/cache，tagger 只调用入场稿', async () => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter({ id: 'a-id', slug: 'await-shared', tags: [] }))
    const first = await runAutoPrepare({ root, previewOptions: PREVIEW_OPTS })
    const tagger = jest.fn(async () => {
      await Promise.resolve()
      writeRaw(root, 'b', baseFrontmatter({ id: 'b-id', slug: 'await-shared', tags: ['营销'] }))
      return GOOD_TAGS
    })
    const report = await runAutoPrepare({
      root,
      cache: first.nextCache,
      tagger,
      taggerIdentity: 'id@1',
      previewOptions: PREVIEW_OPTS
    })
    expect(tagger).toHaveBeenCalledTimes(1)
    expect(report.articles.find(item => item.dir === 'a')).toMatchObject({
      status: 'blocked',
      reason: 'duplicate-slug'
    })
    expect(report.articles.find(item => item.dir === 'b')).toMatchObject({
      status: 'blocked',
      reason: 'duplicate-slug'
    })
    expect(report.articles.find(item => item.dir === 'b').conflictOnly).toBe(true)
    expect(report.preparedArticles).toBeUndefined()
    expect(report.nextCache.articles['a-id']).toBeUndefined()
    expect(report.nextCache.articles['b-id']).toBeUndefined()
  })

  test.each([
    ['old-prepared-slug', 'new-slug'],
    ['old-prepared-slug', 'old-prepared-slug'],
    ['', '']
  ])('await identity changes without conflict (%s → %s) cannot reuse the old cache', async (slug, nextSlug) => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter({ id: 'a-id', slug, tags: [] }))
    const first = await runAutoPrepare({ root, previewOptions: PREVIEW_OPTS })
    const tagger = jest.fn(async () => {
      await Promise.resolve()
      writeRaw(root, 'a', baseFrontmatter({ id: 'a-id2', slug: nextSlug, tags: [] }))
      return GOOD_TAGS
    })
    const report = await runAutoPrepare({ root, cache: first.nextCache, tagger, taggerIdentity: 'id@1', previewOptions: PREVIEW_OPTS })
    expect(tagger).toHaveBeenCalledTimes(1)
    expect(report.articles[0]).toMatchObject({ id: 'a-id', status: 'blocked', reason: 'snapshot-changed-or-unverifiable' })
    expect(report.summary.scanned).toBe(1)
    expect(report.preparedArticles).toBeUndefined()
    expect(report.nextCache.articles['a-id']).toBeUndefined()
    expect(report.nextCache.articles['a-id2']).toBeUndefined()
    const retry = await runAutoPrepare({ root, cache: report.nextCache, previewOptions: PREVIEW_OPTS })
    expect(['ready', 'unchanged']).not.toContain(retry.articles[0].status)
    expect(retry.preparedArticles).toBeUndefined()
    expect(retry.nextCache.articles['a-id']).toBeUndefined()
  })

  test('await tagger期间同目录 identity 变化并有新 B 占用旧 prepared slug：撤销旧 cache', async () => {
    const root = makeRoot()
    const a = writeRaw(root, 'a', baseFrontmatter({ id: 'a-id', slug: 'old-prepared-slug', tags: [] }))
    const first = await runAutoPrepare({ root, previewOptions: PREVIEW_OPTS })
    const tagger = jest.fn(async () => {
      await Promise.resolve()
      const file = path.join(a.articleDir, 'article.md')
      const text = fs.readFileSync(file, 'utf8')
      fs.writeFileSync(file, text.replace('id: "a-id"', 'id: "a-id2"').replace('slug: "old-prepared-slug"', 'slug: "new-slug"'))
      writeRaw(root, 'b', baseFrontmatter({ id: 'b-id', slug: 'old-prepared-slug', tags: ['营销'] }))
      return GOOD_TAGS
    })
    const report = await runAutoPrepare({ root, cache: first.nextCache, tagger, taggerIdentity: 'id@1', previewOptions: PREVIEW_OPTS })
    expect(tagger).toHaveBeenCalledTimes(1)
    expect(report.articles.find(item => item.dir === 'a')).toMatchObject({ status: 'blocked', reason: 'snapshot-changed-or-unverifiable' })
    expect(report.preparedArticles).toBeUndefined()
    expect(report.nextCache.articles['a-id']).toBeUndefined()
    expect(report.nextCache.articles['a-id2']).toBeUndefined()
    const conflict = report.articles.find(item => item.dir === 'b')
    expect(conflict).toMatchObject({ id: 'b-id', status: 'blocked', reason: 'duplicate-slug' })
    expect(conflict.conflictOnly).toBe(true)
    expect(conflict.slug).toBeNull()
    expect(report.summary.scanned).toBe(2)
    expect(report.summary.blocked).toBe(2)
    expect(report.nextCache.articles['b-id']).toBeUndefined()
    expect(JSON.stringify(report)).not.toContain('conflictOnly')
  })

  test('duplicate source id introduced while awaiting tagger fails closed both items', async () => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter({ id: 'shared', slug: 's1' }))
    const b = writeRaw(root, 'b', baseFrontmatter({ id: 'other', slug: 's2' }))
    const first = await runAutoPrepare({ root, previewOptions: PREVIEW_OPTS })
    const tagger = jest.fn(async () => {
      await Promise.resolve()
      const file = path.join(b.articleDir, 'article.md')
      const text = fs.readFileSync(file, 'utf8')
      fs.writeFileSync(file, text.replace('id: "other"', 'id: "shared"'))
      return GOOD_TAGS
    })
    const second = await runAutoPrepare({
      root,
      cache: first.nextCache,
      tagger,
      taggerIdentity: 'id@1',
      previewOptions: PREVIEW_OPTS
    })
    expect(tagger).toHaveBeenCalledTimes(1)
    for (const dirName of ['a', 'b']) {
      const item = second.articles.find(entry => entry.dir === dirName)
      expect(item.status).toBe('blocked')
      expect(item.reason).toBe('duplicate-source-id')
      expect(item.tags).toBeNull()
    }
    expect(second.preparedArticles).toBeUndefined()
    expect(second.nextCache.articles.shared).toBeUndefined()
  })

  test('blocked item generated by tagger does not expose AI tags publicly', async () => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter())
    const generated = ['生成标签甲']
    const first = await runAutoPrepare({
      root,
      tagger: () => generated,
      taggerIdentity: 'id@1',
      previewOptions: PREVIEW_OPTS
    })
    // 第二次故意不给 previewOptions：tagger 成功后 URL unresolved -> blocked。
    const second = await runAutoPrepare({
      root,
      cache: first.nextCache,
      tagger: () => generated,
      taggerIdentity: 'id@1'
    })
    const item = second.articles[0]
    expect(item.status).toBe('blocked')
    expect(item.reason).toBe('url-unresolved')
    expect(item.tags).toBeNull()
    expect(item.tagsSource).toBeNull()
    expect(JSON.stringify(second)).not.toContain(generated[0])
    expect(second.preparedArticles).toBeUndefined()
  })

  test('current snapshot reconstructs cached copy and detects jointly tampered summary/hash after JSON roundtrip', async () => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter({ slug: '', summary: '', tags: ['营销'] }))
    const ready = await twice(root, {})
    const valid = JSON.parse(JSON.stringify(ready.nextCache))
    const validHit = await runAutoPrepare({ root, cache: valid, previewOptions: PREVIEW_OPTS })
    expect(validHit.articles[0].status).toBe('unchanged')
    const tampered = JSON.parse(JSON.stringify(valid))
    tampered.articles['article-001'].prepared.frontmatter.summary = 'cache tamper'
    tampered.articles['article-001'].prepared.contentHash = '0'.repeat(64)
    tampered.articles['article-001'].prepared.hash = '0'.repeat(64)
    tampered.articles['article-001'].copyContentHash = '0'.repeat(64)
    const rejected = await runAutoPrepare({ root, cache: tampered, previewOptions: PREVIEW_OPTS })
    expect(rejected.articles[0].status).toBe('changed-needs-review')
    expect(rejected.articles[0].reason).toBe('cache-incomplete')
    expect(rejected.articles[0].tags).toBeNull()
    expect(rejected.preparedArticles).toBeUndefined()
  })

  test.each([
    '    private code',
    '\tprivate code\n\n    still code',
    '---', ' *** ', '___',
    '```js\nprivate\n```js\nstill private\n```',
    '~~~js\nprivate\n~~~~ other suffix\nstill private\n~~~~',
    '```js\nprivate\n``` suffix with spaces\nstill private\n```'
  ])('summary v4 excludes publisher structures: %p', structure => {
    expect(SUMMARY_ALGORITHM).toBe('text-excerpt-v4')
    expect(buildSummaryFromBody(structure)).toBeNull()
    expect(buildSummaryFromBody(`${structure}\n\n真实正文。`)).toBe('真实正文。')
    expect(buildSummaryFromBody('正文续行\n    保留非独立缩进。')).toBe('正文续行 保留非独立缩进。')
  })

  test.each(['top', 'internal'].flatMap(projection => [
    ['metadataSources', 'slug'], ['metadataSources', 'summary'],
    ['metadataAlgorithm', 'slug'], ['metadataAlgorithm', 'summary'],
    ['summaryHash', null]
  ].flatMap(([key, field]) => ['conflict', 'missing'].map(mode => ({ projection, key, field, mode })))))
  ('generated cache independently checks $projection $key $field $mode', async ({ projection, key, field, mode }) => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter({ slug: '', summary: '', tags: ['营销'] }))
    const ready = await twice(root)
    const cache = JSON.parse(JSON.stringify(ready.nextCache))
    const entry = cache.articles['article-001']
    const target = projection === 'top' ? entry : entry.prepared
    const holder = field ? target[key] : target
    const property = field || key
    if (mode === 'missing') delete holder[property]
    else holder[property] = 'conflicting-proof'
    const tagger = jest.fn()
    for (const retry of [false, true]) {
      const report = await runAutoPrepare({ root, cache, tagger, previewOptions: PREVIEW_OPTS,
        invalidateSources: retry ? ['article-001'] : null })
      expect(report.articles[0]).toMatchObject({ status: 'changed-needs-review', reason: 'metadata-changed' })
      expect(report.preparedArticles).toBeUndefined()
      expect(report.boundary.taggerCalls).toBe(0)
    }
    expect(tagger).not.toHaveBeenCalled()
  })

  test.each([false, true])('snapshot manual tags reject joint cache tag/hash tampering, retry=%p', async retry => {
    const root = makeRoot()
    const { articleDir } = writeRaw(root, 'a', baseFrontmatter({ tags: ['营销'] }))
    const file = path.join(articleDir, 'article.md')
    const original = fs.readFileSync(file)
    const ready = await twice(root)
    const cache = JSON.parse(JSON.stringify(ready.nextCache))
    const entry = cache.articles['article-001']
    const scan = scanArticle({ dirName: 'a', articleDir })
    const metadata = resolveMetadata({ frontmatter: scan.frontmatter, body: scan.body, hashText: auto.hashText })
    const tampered = auto.buildArticleCopy({ scan, metadata, tags: ['创业'] })
    entry.tags = ['创业']
    entry.prepared.tags = ['创业']
    entry.prepared.frontmatter.tags = ['创业']
    entry.copyContentHash = tampered.contentHash
    entry.prepared.hash = tampered.contentHash
    entry.prepared.contentHash = tampered.contentHash
    const tagger = jest.fn()
    const report = await runAutoPrepare({ root, cache, tagger, previewOptions: PREVIEW_OPTS,
      invalidateSources: retry ? ['article-001'] : null })
    expect(report.articles[0]).toMatchObject({ status: 'changed-needs-review', reason: 'cache-incomplete' })
    expect(report.preparedArticles).toBeUndefined()
    expect(tagger).not.toHaveBeenCalled()
    expect(fs.readFileSync(file)).toEqual(original)
  })

  test('historical manual cache without new metadata proofs survives JSON roundtrip and retry', async () => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter({ tags: ['营销'] }))
    const ready = await twice(root)
    const cache = JSON.parse(JSON.stringify(ready.nextCache))
    const entry = cache.articles['article-001']
    for (const projection of [entry, entry.prepared]) {
      delete projection.metadataSources
      delete projection.metadataAlgorithm
      delete projection.summaryHash
    }
    const tagger = jest.fn()
    const hit = await runAutoPrepare({ root, cache, tagger, previewOptions: PREVIEW_OPTS })
    expect(hit.articles[0]).toMatchObject({ status: 'unchanged', url: ready.articles[0].url })
    const retry = await runAutoPrepare({ root, cache, tagger, previewOptions: PREVIEW_OPTS, invalidateSources: ['article-001'] })
    expect(retry.articles[0].status).toBe('ready')
    expect(retry.preparedArticles[0].frontmatter).toEqual(ready.preparedArticles[0].frontmatter)
    expect(retry.preparedArticles[0].contentHash).toBe(entry.copyContentHash)
    expect(tagger).not.toHaveBeenCalled()
  })

  test.each(['top', 'internal'].flatMap(projection => ['metadataSources', 'metadataAlgorithm', 'summaryHash']
    .map(key => ({ projection, key }))))
  ('historical manual cache rejects present conflicting $projection $key', async ({ projection, key }) => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter({ tags: ['营销'] }))
    const ready = await twice(root)
    const cache = JSON.parse(JSON.stringify(ready.nextCache))
    const entry = cache.articles['article-001']
    const target = projection === 'top' ? entry : entry.prepared
    target[key] = key === 'summaryHash' ? 'conflicting-proof' : { slug: 'conflicting-proof', summary: 'manual' }
    const tagger = jest.fn()
    const report = await runAutoPrepare({ root, cache, tagger, previewOptions: PREVIEW_OPTS })
    expect(report.articles[0]).toMatchObject({ status: 'changed-needs-review', reason: 'metadata-changed' })
    expect(report.preparedArticles).toBeUndefined()
    expect(tagger).not.toHaveBeenCalled()
  })

  test('generated tags cache remains unchanged after JSON roundtrip without another tagger call', async () => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter({ slug: '', summary: '', tags: [] }))
    const tagger = jest.fn(() => Promise.resolve(GOOD_TAGS))
    const ready = await twice(root, { tagger, taggerIdentity: 'cached@1' })
    const report = await runAutoPrepare({ root, cache: JSON.parse(JSON.stringify(ready.nextCache)),
      tagger, taggerIdentity: 'cached@1', previewOptions: PREVIEW_OPTS })
    expect(report.articles[0]).toMatchObject({ status: 'unchanged', tags: GOOD_TAGS })
    expect(tagger).toHaveBeenCalledTimes(1)
  })

  test('generated summary cache with an earlier algorithm goes to review even when text matches', async () => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter({ summary: '', tags: ['营销'] }))
    const ready = await twice(root)
    const cache = JSON.parse(JSON.stringify(ready.nextCache))
    const entry = cache.articles['article-001']
    entry.metadataAlgorithm.summary = 'text-excerpt-v2'
    entry.prepared.metadataAlgorithm.summary = 'text-excerpt-v2'
    const tagger = jest.fn()
    const report = await runAutoPrepare({ root, cache, tagger, previewOptions: PREVIEW_OPTS })
    expect(report.articles[0]).toMatchObject({ status: 'changed-needs-review', reason: 'metadata-changed' })
    expect(report.preparedArticles).toBeUndefined()
    expect(tagger).not.toHaveBeenCalled()
  })

  test('retry rebuilds copy from current snapshot without another tagger call', async () => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter({ slug: '', summary: '', tags: [] }))
    const tagger = jest.fn(() => Promise.resolve(GOOD_TAGS))
    const ready = await twice(root, { tagger, taggerIdentity: 'cached@1' })
    const cache = JSON.parse(JSON.stringify(ready.nextCache))
    const first = ready.preparedArticles[0]
    const retried = await runAutoPrepare({ root, cache, tagger: jest.fn(), taggerIdentity: 'cached@1', previewOptions: PREVIEW_OPTS, invalidateSources: ['article-001'] })
    expect(retried.articles[0].status).toBe('ready')
    expect(retried.preparedArticles[0].frontmatter).toEqual(first.frontmatter)
    expect(retried.preparedArticles[0].contentHash).toBe(first.contentHash)
    expect(retried.nextCache.articles['article-001'].copyContentHash).toBe(first.contentHash)
    expect(tagger).toHaveBeenCalledTimes(1)
  })

  test('cache hit without structured cover does not return unchanged', async () => {
    const root = makeRoot()
    writeRaw(root, 'a', baseFrontmatter({ tags: ['营销'] }))
    const ready = await twice(root, {})
    expect(ready.articles[0].status).toBe('ready')
    const legacy = JSON.parse(JSON.stringify(ready.nextCache))
    delete legacy.articles['article-001'].prepared.cover

    const report = await runAutoPrepare({
      root,
      cache: legacy,
      previewOptions: PREVIEW_OPTS
    })
    expect(report.articles[0].status).toBe('changed-needs-review')
    expect(report.articles[0].reason).toBe('cache-incomplete')
    expect(report.preparedArticles).toBeUndefined()
  })

  test('prepared inherits structured cover and cannot bypass media blocking', async () => {
    const root = makeRoot()
    const { articleDir } = writeRaw(root, 'a', baseFrontmatter())
    const report = await twice(root, { tagger: () => GOOD_TAGS })
    const prepared = report.preparedArticles[0]
    const coverFile = path.join(articleDir, 'assets', 'cover.jpg')
    expect(prepared.cover).toEqual({
      path: 'assets/cover.jpg',
      absolutePath: coverFile,
      bytes: fs.statSync(coverFile).size
    })
    expect(prepared.hash).toBe(prepared.contentHash)
    expect(prepared.frontmatter.tags).toEqual(GOOD_TAGS)

    const parsed = parseMarkdown(prepared.body, {
      bodyStartLine: prepared.bodyStartLine
    })
    const content = await prepareContent({
      article: prepared,
      parsed,
      mediaResolver: null
    })
    expect(content.blocked).toBe(true)
    expect(content.media.blockerCodes).toContain('media.cover-upload-unsupported')
    expect(
      content.media.diagnostics.some(
        diagnostic => diagnostic.code === 'media.cover-upload-unsupported'
      )
    ).toBe(true)
  })
})
