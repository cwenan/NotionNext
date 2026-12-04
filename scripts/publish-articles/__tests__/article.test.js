'use strict'

const fs = require('fs')
const path = require('path')
const { loadArticle } = require('../lib/article')
const {
  makeArticle,
  makeTempDir,
  cleanup,
  createSymlink
} = require('../test-utils/fixtures')

afterEach(cleanup)

function codes(article, severity) {
  return article.diagnostics
    .filter(item => (severity ? item.severity === severity : true))
    .map(item => item.code)
}

describe('单篇文章目录校验', () => {
  test('合法文章：字段、封面、hash 与正文行号', () => {
    const { dir } = makeArticle()
    const article = loadArticle(dir)

    expect(article.frontmatter.id).toBe('article-20261129-001')
    expect(article.cover).toMatchObject({ path: 'assets/cover.jpg' })
    expect(article.diagnostics).toEqual([])
    expect(article.hash).toMatch(/^[a-f0-9]{64}$/)
    expect(article.bodyStartLine).toBeGreaterThan(1)
    expect(article.file).toBe('article.md')
  })

  test('hash 稳定且随正文变化', () => {
    const { dir } = makeArticle()
    const first = loadArticle(dir)
    const second = loadArticle(dir)
    expect(second.hash).toBe(first.hash)

    fs.appendFileSync(
      path.join(dir, 'article.md'),
      '\n追加一段正文。\n',
      'utf8'
    )
    const third = loadArticle(dir)
    expect(third.hash).not.toBe(first.hash)
  })

  test('缺字段/空字段报错，summary 缺省不阻断', () => {
    const { dir } = makeArticle({
      removeFields: ['id', 'title', 'status', 'summary']
    })
    const article = loadArticle(dir)
    expect(codes(article, 'error')).toEqual(
      expect.arrayContaining([
        'article.missing-field',
        'article.missing-field',
        'article.missing-field'
      ])
    )
    const missingFields = article.diagnostics
      .filter(item => item.code === 'article.missing-field')
      .map(item => item.message)
    expect(missingFields.join('\n')).not.toContain('summary')
  })

  test('未知状态报错，published 只警告不发布', () => {
    const unknown = loadArticle(
      makeArticle({ frontmatter: { status: 'review' } }).dir
    )
    expect(codes(unknown, 'error')).toContain('article.unknown-status')

    const published = loadArticle(
      makeArticle({ frontmatter: { status: 'published' } }).dir
    )
    expect(codes(published, 'error')).not.toContain('article.unknown-status')
    expect(codes(published, 'warning')).toContain('article.status-published')
  })

  test('tags 不是列表时报错', () => {
    const article = loadArticle(
      makeArticle({
        rawFrontmatter: [
          'id: "a"',
          'title: "t"',
          'slug: "s"',
          'summary: "x"',
          'category: "营销"',
          'tags: "创业"',
          'date: "2026-11-29"',
          'status: "draft"',
          'cover: "assets/cover.jpg"'
        ].join('\n')
      }).dir
    )
    expect(codes(article, 'error')).toContain('article.invalid-tags')
  })

  test('坏日期报错', () => {
    const article = loadArticle(
      makeArticle({ frontmatter: { date: '2026-13-01' } }).dir
    )
    expect(codes(article, 'error')).toContain('article.invalid-date')
  })

  test('封面：绝对路径/远程/越界/缺失分别 fail closed', () => {
    const absolute = loadArticle(
      makeArticle({ frontmatter: { cover: 'C:/tmp/cover.jpg' } }).dir
    )
    expect(codes(absolute, 'error')).toContain('article.cover-absolute')

    const remote = loadArticle(
      makeArticle({ frontmatter: { cover: 'https://example.com/c.jpg' } }).dir
    )
    expect(codes(remote, 'error')).toContain('article.cover-remote')
    expect(remote.cover).toBeNull()

    const outside = loadArticle(
      makeArticle({ frontmatter: { cover: '../escape.jpg' } }).dir
    )
    expect(codes(outside, 'error')).toContain('article.cover-outside')

    const missing = loadArticle(
      makeArticle({ frontmatter: { cover: 'assets/nope.jpg' } }).dir
    )
    expect(codes(missing, 'error')).toContain('article.cover-not-found')
  })

  test('封面 symlink 指向目录外时 realpath fail closed（无权限则跳过）', () => {
    const outsideDir = makeTempDir()
    const outsideFile = path.join(outsideDir, 'secret.jpg')
    fs.writeFileSync(outsideFile, 'secret-bytes')
    const { dir } = makeArticle({
      frontmatter: { cover: 'assets/link.jpg' },
      assets: {}
    })
    const linkPath = path.join(dir, 'assets', 'link.jpg')
    if (!createSymlink(outsideFile, linkPath, 'file')) {
      console.warn('symlink 不可用（权限不足），跳过 realpath 用例')
      return
    }
    const article = loadArticle(dir)
    expect(codes(article, 'error')).toContain('article.cover-realpath-outside')
    expect(article.cover).toBeNull()
  })

  test('B3: stat 成功但 realpath 抛 EACCES 时 fail closed（无需 symlink 权限）', () => {
    const { dir } = makeArticle()
    const realRealpath = fs.realpathSync
    const spy = jest.spyOn(fs, 'realpathSync').mockImplementation(target => {
      if (path.basename(String(target)) === 'cover.jpg') {
        throw Object.assign(new Error('EACCES: permission denied'), {
          code: 'EACCES'
        })
      }
      return realRealpath(target)
    })
    try {
      const article = loadArticle(dir)
      expect(codes(article, 'error')).toContain(
        'article.cover-realpath-unverifiable'
      )
      expect(article.cover).toBeNull()
    } finally {
      spy.mockRestore()
    }
  })

  test('缺少 article.md 报错', () => {
    const dir = makeTempDir()
    const article = loadArticle(dir)
    expect(codes(article, 'error')).toContain('article.file-missing')
    expect(article.frontmatter).toBeNull()
  })

  test('只读取传入目录，不扫描其他文章', () => {
    const target = makeArticle({
      frontmatter: { title: '目标文章', cover: 'assets/missing.png' }
    })
    makeArticle({
      frontmatter: { id: 'other-id', title: 'OTHER-ARTICLE-SHOULD-NOT-APPEAR' },
      body: '## 其他\n\n![broken](assets/missing.png)\n'
    })
    const article = loadArticle(target.dir)
    expect(article.diagnostics.map(item => item.file)).toEqual(
      expect.arrayContaining(['article.md'])
    )
    expect(JSON.stringify(article.diagnostics)).not.toContain(
      'OTHER-ARTICLE-SHOULD-NOT-APPEAR'
    )
  })

  test('front matter 语法错误带行号', () => {
    const article = loadArticle(
      makeArticle({
        rawFrontmatter: ['id: "a"', 'title: "t"', 'title: "dup"'].join('\n')
      }).dir
    )
    const diagnostic = article.diagnostics.find(
      item => item.code === 'frontmatter.duplicate-key'
    )
    expect(diagnostic).toBeTruthy()
    expect(diagnostic.line).toBe(4)
    expect(diagnostic.file).toBe('article.md')
  })
})
