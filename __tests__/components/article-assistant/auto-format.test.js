import { formatArticleText, splitLongParagraph } from '@/lib/article-auto-format'

describe('article auto format', () => {
  it('splits a pasted blob into paragraphs without changing wording', () => {
    const raw =
      '营销的核心是理解用户。很多人把它当成投放。这是错的。真正的工作在前面。'
    const { body, changed, stats } = formatArticleText(raw)
    expect(changed).toBe(true)
    expect(stats.paragraphs).toBeGreaterThan(1)
    expect(body.replace(/\s/g, '')).toBe(raw.replace(/\s/g, ''))
  })

  it('keeps already separated paragraphs as they are', () => {
    const raw = '第一段。\n\n第二段。'
    const { body, stats } = formatArticleText(raw)
    expect(body).toContain('第一段。\n\n第二段。')
    expect(stats.paragraphs).toBe(2)
  })

  it('recognizes headings, lists and quotes', () => {
    const raw = '第一章 营销的本质\n正文。\n- 要点一\n- 要点二\n> 一句引用'
    const { body, stats } = formatArticleText(raw)
    expect(body).toContain('## 营销的本质')
    expect(body).toContain('- 要点一')
    expect(body).toContain('> 一句引用')
    expect(stats.headings).toBe(1)
    expect(stats.lists).toBe(2)
    expect(stats.quotes).toBe(1)
  })

  it('does not touch code inside a fence', () => {
    const raw = '```js\n# not a heading\n- not a list\n```'
    const { body } = formatArticleText(raw)
    expect(body).toContain('# not a heading')
    expect(body).toContain('- not a list')
  })

  it('reports no change for already tidy text', () => {
    const raw = '## 标题\n\n一段正文。\n'
    const { changed } = formatArticleText(raw)
    expect(changed).toBe(false)
  })

  it('handles empty input', () => {
    const { body, changed } = formatArticleText('')
    expect(body).toBe('')
    expect(changed).toBe(false)
  })
})

describe('splitLongParagraph', () => {
  it('groups roughly three sentences per paragraph and loses nothing', () => {
    const text = '第一句。第二句。第三句。第四句。第五句。第六句。第七句。'
    const parts = splitLongParagraph(text)
    expect(parts.length).toBe(3)
    expect(parts.join('')).toBe(text)
  })

  it('leaves a single sentence intact', () => {
    expect(splitLongParagraph('只有一句话')).toEqual(['只有一句话'])
  })
})
