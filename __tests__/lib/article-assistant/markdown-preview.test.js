const {
  isSafeHttpUrl,
  parseInline,
  parseMarkdownPreview
} = require('@/lib/article-assistant/markdown-preview')

describe('safe Markdown preview parser', () => {
  test('parses headings, lists, quotes, tables, code and links', () => {
    const blocks = parseMarkdownPreview(
      [
        '# 标题',
        '',
        '段落 **粗体** 和 *斜体* 与 `代码`。',
        '',
        '- 第一项',
        '- [x] 已完成',
        '',
        '1. 有序一',
        '2. 有序二',
        '',
        '> 引用段落',
        '',
        '| 列一 | 列二 |',
        '| --- | --- |',
        '| A | B |',
        '',
        '```js',
        'const x = 1',
        '```'
      ].join('\n')
    )

    expect(blocks.map(block => block.type)).toEqual([
      'heading',
      'paragraph',
      'list',
      'list',
      'blockquote',
      'table',
      'code'
    ])
    expect(blocks[0]).toMatchObject({ type: 'heading', level: 1 })
    expect(blocks[2]).toMatchObject({ type: 'list', ordered: false })
    expect(blocks[2].items[1].checked).toBe(true)
    expect(blocks[3]).toMatchObject({ type: 'list', ordered: true })
    expect(blocks[5].headers).toHaveLength(2)
    expect(blocks[5].rows[0]).toHaveLength(2)
    expect(blocks[6]).toMatchObject({ type: 'code', language: 'js' })
  })

  test('only allows http/https links and drops credentials', () => {
    expect(isSafeHttpUrl('https://example.com/a')).toBe('https://example.com/a')
    expect(isSafeHttpUrl('http://example.com/a')).toBe('http://example.com/a')
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(null)
    expect(isSafeHttpUrl('data:text/html,hi')).toBe(null)
    expect(isSafeHttpUrl('//example.com/a')).toBe(null)
    expect(isSafeHttpUrl('https://user:pass@example.com')).toBe(null)
    expect(isSafeHttpUrl('https://')).toBe(null)

    const segments = parseInline(
      '[ok](https://example.com) [bad](javascript:alert(1))'
    )
    expect(segments.some(segment => segment.type === 'link')).toBe(true)
    expect(segments.some(segment => segment.type === 'disabledLink')).toBe(true)
    const link = segments.find(segment => segment.type === 'link')
    expect(link.href).toBe('https://example.com/')
    expect(link.text).toBe('ok')
  })

  test('turns raw HTML into literal text and never into executable nodes', () => {
    const blocks = parseMarkdownPreview(
      '<script>alert("x")</script>\n\n段落里的 <img src=x onerror=alert(1)> 标签'
    )
    expect(blocks[0]).toEqual({
      type: 'rawHtml',
      text: '<script>alert("x")</script>'
    })
    expect(blocks[1].type).toBe('paragraph')
    expect(
      blocks[1].children.some(
        segment =>
          segment.type === 'text' &&
          segment.text.includes('<img src=x onerror=alert(1)>')
      )
    ).toBe(true)
    expect(JSON.stringify(blocks)).not.toContain('dangerouslySetInnerHTML')
  })

  test('represents images as placeholders without loading sources', () => {
    const blocks = parseMarkdownPreview(
      '![远程图](https://example.com/a.png)\n\n段落 ![本地图](assets/a.png)'
    )
    expect(blocks[0]).toEqual({
      type: 'image',
      alt: '远程图',
      title: null
    })
    const inlineImage = blocks[1].children.find(
      segment => segment.type === 'image'
    )
    expect(inlineImage).toMatchObject({ type: 'image', alt: '本地图' })
    expect(JSON.stringify(blocks)).not.toMatch(/src|https:\/\/example/)
  })

  test('preserves unsupported text instead of dropping it', () => {
    const blocks = parseMarkdownPreview(
      ['普通段落', '', '{{ template }}', '', '[^1]: footnote'].join('\n')
    )
    expect(blocks).toHaveLength(3)
    expect(blocks[0].children[0].text).toBe('普通段落')
    expect(blocks[1].children[0].text).toBe('{{ template }}')
    expect(blocks[2].children[0].text).toBe('[^1]: footnote')
  })

  test('handles empty and BOM-prefixed bodies', () => {
    expect(parseMarkdownPreview('')).toEqual([])
    expect(parseMarkdownPreview('\uFEFF# 标题')[0].type).toBe('heading')
  })
})
