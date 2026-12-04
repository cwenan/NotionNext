'use strict'

const { formatText, splitLongParagraph, buildArticle } = require('../format')

describe('formatText', () => {
  it('keeps existing blank-line paragraphs', () => {
    const raw = '第一段内容。\n\n第二段内容。'
    const { body, stats } = formatText(raw)
    expect(body).toContain('第一段内容。\n\n第二段内容。')
    expect(stats.paragraphs).toBe(2)
  })

  it('splits a single pasted blob into paragraphs at sentence ends', () => {
    const raw =
      '营销的核心是理解用户。很多人把它当成投放。这是错的。真正的工作在前面。'
    const { body, stats } = formatText(raw)
    expect(stats.paragraphs).toBeGreaterThan(1)
    expect(body).toContain('\n\n')
    // 措辞不改，句子都还在
    expect(body.replace(/\s/g, '')).toBe(raw.replace(/\s/g, ''))
  })

  it('normalizes headings without rewriting text', () => {
    const raw = '第一章 营销的本质\n正文内容。\n二、方法论\n更多内容。'
    const { body, stats } = formatText(raw)
    expect(body).toContain('## 营销的本质')
    expect(body).toContain('## 方法论')
    expect(stats.headings).toBe(2)
  })

  it('keeps lists and quotes as markdown structures', () => {
    const raw = '- 第一点\n- 第二点\n> 一句引用'
    const { body, stats } = formatText(raw)
    expect(body).toContain('- 第一点')
    expect(body).toContain('- 第二点')
    expect(body).toContain('> 一句引用')
    expect(stats.lists).toBe(2)
    expect(stats.quotes).toBe(1)
  })

  it('does not format lines inside a code fence', () => {
    const raw = '```js\n# not a heading\n- not a list\n```'
    const { body } = formatText(raw)
    expect(body).toContain('# not a heading')
    expect(body).toContain('- not a list')
  })
})

describe('splitLongParagraph', () => {
  it('returns the original text when there is only one sentence', () => {
    expect(splitLongParagraph('只有一句话')).toEqual(['只有一句话'])
  })

  it('keeps a single sentence as one paragraph', () => {
    expect(splitLongParagraph('只有一句话')).toEqual(['只有一句话'])
  })

  it('groups roughly three sentences per paragraph', () => {
    const sentences = '第一句。第二句。第三句。第四句。第五句。第六句。第七句。'
    const parts = splitLongParagraph(sentences)
    expect(parts.length).toBe(3)
    expect(parts.join('')).toBe(sentences)
  })

  it('respects the character budget for very long sentences', () => {
    const sentences = Array.from({ length: 60 }, (_, i) => `这是第${i + 1}句话的正文内容。`).join('')
    const parts = splitLongParagraph(sentences)
    expect(parts.length).toBeGreaterThan(1)
    parts.forEach(part => expect(part.length).toBeLessThanOrEqual(320))
    expect(parts.join('')).toBe(sentences)
  })
})

describe('buildArticle', () => {
  it('writes a complete front matter with safe quoting', () => {
    const md = buildArticle(
      { slug: 'demo', title: "It's fine", category: '技术分享', tags: '开发,SEO', date: '2026-12-04' },
      '正文。\n'
    )
    expect(md).toContain("title: 'It''s fine'")
    expect(md).toContain("slug: 'demo'")
    expect(md).toContain("  - '开发'")
    expect(md).toContain("  - 'SEO'")
    expect(md).toContain("status: 'draft'")
    expect(md.endsWith('正文。\n')).toBe(true)
  })
})
