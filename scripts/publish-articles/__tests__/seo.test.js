'use strict'

const fs = require('fs')
const path = require('path')
const { loadArticle } = require('../lib/article')
const { parseMarkdown } = require('../lib/markdown')
const { runSeoChecks } = require('../lib/seo')
const {
  makeArticle,
  makeTempDir,
  cleanup,
  createSymlink
} = require('../test-utils/fixtures')

afterEach(cleanup)

function analyze(options = {}) {
  const { dir } = makeArticle(options)
  const article = loadArticle(dir)
  const parsed = parseMarkdown(article.body, {
    bodyStartLine: article.bodyStartLine
  })
  const diagnostics = runSeoChecks(article, parsed, {
    slugIndex: options.slugIndex
  })
  return { article, parsed, diagnostics }
}

function codes(diagnostics, severity) {
  return diagnostics
    .filter(item => (severity ? item.severity === severity : true))
    .map(item => item.code)
}

describe('离线 SEO 诊断', () => {
  test('summary 缺失是 warning，不硬阻断草稿', () => {
    const { diagnostics } = analyze({ removeFields: ['summary'] })
    expect(codes(diagnostics, 'warning')).toContain('seo.summary-missing')
    expect(codes(diagnostics, 'error')).not.toContain('seo.summary-missing')
  })

  test('slug 危险字符为 error，纯大写为 warning', () => {
    const unsafe = analyze({ frontmatter: { slug: 'Bad Slug!' } })
    expect(codes(unsafe.diagnostics, 'error')).toContain('seo.slug-unsafe')

    const uppercase = analyze({ frontmatter: { slug: 'Test-Article' } })
    expect(codes(uppercase.diagnostics, 'warning')).toContain(
      'seo.slug-uppercase'
    )
    expect(codes(uppercase.diagnostics, 'error')).not.toContain(
      'seo.slug-unsafe'
    )
  })

  test('slug 重复只对照显式提供的索引，不扫描仓库', () => {
    const duplicated = analyze({
      slugIndex: { 'test-article': ['other-source-id'] }
    })
    expect(codes(duplicated.diagnostics, 'error')).toContain(
      'seo.slug-duplicate'
    )

    const sameId = analyze({
      slugIndex: { 'test-article': ['article-20261129-001'] }
    })
    expect(codes(sameId.diagnostics, 'error')).not.toContain(
      'seo.slug-duplicate'
    )
  })

  test('图片 alt/文件/越界/远程分别诊断', () => {
    const noAlt = analyze({ body: '![](assets/chart.png)\n*说明*\n' })
    expect(codes(noAlt.diagnostics, 'warning')).toContain(
      'seo.image-alt-missing'
    )

    const missing = analyze({ body: '![ok](assets/nope.png)\n*说明*\n' })
    expect(codes(missing.diagnostics, 'error')).toContain(
      'seo.image-file-missing'
    )

    const outside = analyze({ body: '![ok](../escape.png)\n*说明*\n' })
    expect(codes(outside.diagnostics, 'error')).toContain(
      'seo.image-path-outside'
    )

    const remote = analyze({
      body: '![ok](https://example.com/a.png)\n*说明*\n'
    })
    expect(codes(remote.diagnostics, 'warning')).toContain('seo.image-remote')
    expect(codes(remote.diagnostics, 'error')).not.toContain(
      'seo.image-file-missing'
    )
  })

  test('图片 caption 缺失给 warning', () => {
    const result = analyze({
      body: '![图](assets/chart.png)\n\n*说明*\n'
    })
    expect(codes(result.diagnostics, 'warning')).toContain(
      'seo.image-caption-missing'
    )
  })

  test('B3: stat 成功但 realpath 抛 EACCES 时图片边界 fail closed（无需 symlink 权限）', () => {
    const { dir } = makeArticle({
      body: '![图](assets/chart.png)\n\n*说明*\n'
    })
    const article = loadArticle(dir)
    const realRealpath = fs.realpathSync
    const spy = jest.spyOn(fs, 'realpathSync').mockImplementation(target => {
      if (path.basename(String(target)) === 'chart.png') {
        throw Object.assign(new Error('EACCES: permission denied'), {
          code: 'EACCES'
        })
      }
      return realRealpath(target)
    })
    try {
      const parsed = parseMarkdown(article.body, {
        bodyStartLine: article.bodyStartLine
      })
      const diagnostics = runSeoChecks(article, parsed)
      expect(codes(diagnostics, 'error')).toContain(
        'seo.image-realpath-unverifiable'
      )
    } finally {
      spy.mockRestore()
    }
  })

  test('图片 symlink 指向目录外时 realpath fail closed（无权限则跳过）', () => {
    const outsideDir = makeTempDir()
    const outsideFile = path.join(outsideDir, 'outside.png')
    fs.writeFileSync(outsideFile, 'outside-bytes')
    const { dir } = makeArticle({
      body: '![外链](assets/link.png)\n*说明*\n',
      assets: {}
    })
    const linkPath = path.join(dir, 'assets', 'link.png')
    if (!createSymlink(outsideFile, linkPath, 'file')) {
      console.warn('symlink 不可用（权限不足），跳过 realpath 用例')
      return
    }
    const article = loadArticle(dir)
    const parsed = parseMarkdown(article.body, {
      bodyStartLine: article.bodyStartLine
    })
    const diagnostics = runSeoChecks(article, parsed)
    expect(codes(diagnostics, 'error')).toContain('seo.image-realpath-outside')
  })

  test('站内链接：已知/未知/相对文件/锚点', () => {
    const body = [
      '[已知](/known)',
      '[未知](/unknown)',
      '[相对](./missing.md)',
      '[锚点](#section)',
      ''
    ].join('\n')
    const result = analyze({ body, slugIndex: { known: ['other-id'] } })
    const linkCodes = result.diagnostics.map(item => item.code)
    expect(linkCodes).not.toContain('seo.link-unverified')
    expect(linkCodes).toContain('seo.link-target-unknown')
    expect(linkCodes).toContain('seo.link-file-missing')
    const unknownLine = result.diagnostics.find(
      item => item.code === 'seo.link-target-unknown'
    ).line
    expect(typeof unknownLine).toBe('number')
  })

  test('没有 slug 索引时站内链接只标 info unresolved', () => {
    const result = analyze({ body: '[链接](/somewhere)\n' })
    expect(codes(result.diagnostics, 'info')).toContain('seo.link-unverified')
  })

  test('正文 H1 与 heading 跳级', () => {
    const oneH1 = analyze({ body: '# 正文标题\n## 小节\n' })
    expect(codes(oneH1.diagnostics, 'warning')).toContain('seo.body-h1')

    const twoH1 = analyze({ body: '# 一\n## 小节\n# 二\n' })
    expect(codes(twoH1.diagnostics, 'error')).toContain('seo.multiple-h1')

    const skip = analyze({ body: '## 小节\n#### 跳级\n' })
    expect(codes(skip.diagnostics, 'warning')).toContain(
      'seo.heading-level-skip'
    )
  })

  test('每条诊断都带 severity/code/相对路径/行号，且不做关键词密度打分', () => {
    const result = analyze({
      removeFields: ['summary'],
      frontmatter: { slug: 'Bad Slug!' },
      body: '# 标题\n\n![](assets/nope.png)\n\n[坏链接](./nope.md)\n'
    })
    expect(result.diagnostics.length).toBeGreaterThan(0)
    for (const item of result.diagnostics) {
      expect(['error', 'warning', 'info']).toContain(item.severity)
      expect(typeof item.code).toBe('string')
      expect(item.file).toBe('article.md')
      if (item.line !== null) expect(typeof item.line).toBe('number')
      expect(item.code).not.toMatch(/density|keyword/i)
    }
  })
})
