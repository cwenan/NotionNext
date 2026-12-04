import {
  buildArticle,
  emptyFields,
  isValidDate,
  normalizeFields,
  normalizeTags,
  parseArticle
} from '@/components/article-assistant/article-document'

const {
  parseFrontmatter
} = require('@/scripts/publish-articles/lib/frontmatter')

const SOURCE = [
  '---',
  'id: post-1',
  'status: draft',
  'title: "旧标题"',
  'slug: old-slug',
  'summary: "旧摘要"',
  'date: 2026-01-02',
  'tags:',
  '  - "写作"',
  '  - 工具',
  'cover: "https://example.com/a.png"',
  '---',
  '',
  '# 正文标题',
  '',
  '正文第一段。'
].join('\n')

describe('article front matter read/write helpers', () => {
  test('parses visible fields and keeps the body untouched', () => {
    const parsed = parseArticle(SOURCE)
    expect(parsed.ok).toBe(true)
    expect(parsed.mode).toBe('frontmatter')
    expect(parsed.fields).toMatchObject({
      title: '旧标题',
      slug: 'old-slug',
      summary: '旧摘要',
      date: '2026-01-02',
      category: '',
      cover: 'https://example.com/a.png',
      tags: ['写作', '工具']
    })
    expect(parsed.body).toBe('\n# 正文标题\n\n正文第一段。')
  })

  test('rebuilds fields while preserving unknown front matter lines', () => {
    const parsed = parseArticle(SOURCE)
    const built = buildArticle({
      parsed,
      fields: {
        ...parsed.fields,
        title: '新标题：带冒号',
        slug: 'new-slug',
        summary: '',
        tags: '写作, 新标签',
        category: '技术随笔'
      },
      body: '\n# 新标题\n\n新正文。'
    })

    expect(built.ok).toBe(true)
    expect(built.markdown).toContain('id: post-1')
    expect(built.markdown).toContain('status: draft')

    const reread = parseFrontmatter(built.markdown)
    expect(reread.data).toMatchObject({
      id: 'post-1',
      status: 'draft',
      title: '新标题：带冒号',
      slug: 'new-slug',
      date: '2026-01-02',
      category: '技术随笔',
      cover: 'https://example.com/a.png',
      tags: ['写作', '新标签']
    })
    expect(reread.data.summary).toBeUndefined()
    expect(reread.body).toBe('\n# 新标题\n\n新正文。')
  })

  test('creates front matter for a new plain-body article', () => {
    const parsed = parseArticle('# 纯正文\n\n段落。')
    expect(parsed.ok).toBe(true)
    expect(parsed.mode).toBe('body')

    const built = buildArticle({
      parsed,
      fields: {
        ...emptyFields(),
        title: '纯正文',
        slug: 'plain-body',
        tags: ['本地']
      },
      body: parsed.body
    })
    expect(built.ok).toBe(true)

    const reread = parseFrontmatter(built.markdown)
    expect(reread.data).toMatchObject({
      title: '纯正文',
      slug: 'plain-body',
      tags: ['本地']
    })
    expect(reread.body).toBe('# 纯正文\n\n段落。')
  })

  test('round-trips quotes, backslashes and colons through the strict parser', () => {
    const parsed = parseArticle('')
    const title = 'He said: "hi" \\ done'
    const built = buildArticle({
      parsed,
      fields: { ...emptyFields(), title },
      body: 'body'
    })
    expect(built.ok).toBe(true)
    const reread = parseFrontmatter(built.markdown)
    expect(reread.data.title).toBe(title)
  })

  test('returns an explicit error for front matter it cannot safely rewrite', () => {
    expect(
      parseArticle('---\ntitle: ok\nnested:\n  child: x\n---\nbody')
    ).toEqual(expect.objectContaining({ ok: false }))
    expect(parseArticle('---\ntitle: "unclosed\n---\nbody')).toEqual(
      expect.objectContaining({ ok: false })
    )
    expect(parseArticle('---\ntitle: ok\nbody')).toEqual(
      expect.objectContaining({ ok: false })
    )
  })

  test('normalizes tag input and validates dates', () => {
    expect(normalizeTags(' 写作, 工具，写作 ,, ')).toEqual(['写作', '工具'])
    expect(normalizeTags(['a', '', 'b'])).toEqual(['a', 'b'])
    expect(normalizeFields({ tags: 'a, b', title: ' x \t ' }).title).toBe('x')
    expect(isValidDate('')).toBe(true)
    expect(isValidDate('2026-02-28')).toBe(true)
    expect(isValidDate('2026-02-30')).toBe(false)
    expect(isValidDate('2026/02/28')).toBe(false)
  })

  test('reconciles one edited field while keeping CRLF, BOM, quote style and unknown lines verbatim', () => {
    const source =
      '\uFEFF' +
      [
        '---',
        'id: post-9',
        "title: '旧标题'",
        'status: draft',
        'slug: old-slug',
        'date: 2026-01-02',
        'tags:',
        '  - 写作',
        'cover: "https://example.com/a.png"',
        '---',
        '',
        '# 正文标题',
        '',
        '正文第一段。'
      ].join('\r\n')

    const parsed = parseArticle(source)
    expect(parsed.ok).toBe(true)
    expect(parsed.hasBom).toBe(true)

    const built = buildArticle({
      parsed,
      fields: { ...parsed.fields, slug: 'new-slug' },
      // 正文未改：与 parsed.body 完全一致（LF 视图）
      body: parsed.body
    })
    expect(built.ok).toBe(true)

    const expected = source.replace('slug: old-slug', 'slug: new-slug')
    expect(built.markdown).toBe(expected)

    const reread = parseFrontmatter(built.markdown)
    expect(reread.data).toMatchObject({
      id: 'post-9',
      title: '旧标题',
      status: 'draft',
      slug: 'new-slug',
      date: '2026-01-02',
      tags: ['写作'],
      cover: 'https://example.com/a.png'
    })
    // parser 按 LF 拆分；CRLF 保真已由上面的整串逐字相等断言覆盖。
    expect(reread.body).toBe('\n# 正文标题\n\n正文第一段。')
  })

  test('keeps mixed CRLF/LF when an untouched body is written back', () => {
    const source =
      '\uFEFF---\r\ntitle: 旧标题\nslug: old-slug\r\ndate: 2026-01-02\n---\r\n' +
      '\n# 正文\r\n\r\n正文行。'
    const parsed = parseArticle(source)
    expect(parsed.ok).toBe(true)

    const built = buildArticle({
      parsed,
      fields: { ...parsed.fields, title: '新标题' },
      body: parsed.body
    })
    expect(built.ok).toBe(true)
    // 只替换 title 那一行；其余 front matter、BOM 与正文换行逐字保留
    expect(built.markdown).toBe(
      source.replace('title: 旧标题', 'title: 新标题')
    )
  })

  test('preserves original body characters and newlines when adding front matter to plain body', () => {
    const source = '\uFEFF# 纯正文\r\n\r\n段落。'
    const parsed = parseArticle(source)
    expect(parsed.ok).toBe(true)
    expect(parsed.mode).toBe('body')

    const built = buildArticle({
      parsed,
      fields: { ...emptyFields(), title: '纯正文', slug: 'plain-body' },
      body: parsed.body
    })
    expect(built.ok).toBe(true)
    expect(built.markdown.startsWith('\uFEFF---\r\n')).toBe(true)
    // 新增 frontmatter 时原正文逐字保留（含 CRLF），不依赖 parser 的 LF 拆分。
    expect(built.markdown).toContain('---\r\n# 纯正文\r\n\r\n段落。')
    expect(
      built.markdown.slice(built.markdown.indexOf('---\r\n# 纯正文'))
    ).toBe('---\r\n# 纯正文\r\n\r\n段落。')

    const reread = parseFrontmatter(built.markdown)
    expect(reread.data).toMatchObject({ title: '纯正文', slug: 'plain-body' })
    expect(reread.body).toBe('# 纯正文\n\n段落。')
  })

  test('fails closed instead of normalizing when original line structure is missing', () => {
    expect(
      buildArticle({
        parsed: { ok: true, mode: 'frontmatter', fields: emptyFields() },
        fields: emptyFields(),
        body: 'body'
      })
    ).toEqual(expect.objectContaining({ ok: false }))
  })
})
