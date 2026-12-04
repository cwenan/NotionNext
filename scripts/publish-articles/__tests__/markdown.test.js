'use strict'

const { parseMarkdown, summarizeBlocks } = require('../lib/markdown')

function text(block) {
  return block.rich_text.map(item => item.text.content).join('')
}

describe('Markdown → Notion block 草案', () => {
  test('标题层级与 h4 降级警告', () => {
    const result = parseMarkdown('# 总标题\n## 小节\n#### 更深\n')
    expect(result.blocks.map(block => block.type)).toEqual([
      'heading_1',
      'heading_2',
      'heading_3'
    ])
    expect(result.headings.map(heading => heading.level)).toEqual([1, 2, 4])
    expect(result.diagnostics.map(item => item.code)).toContain(
      'markdown.heading-downgraded'
    )
    expect(
      result.diagnostics.find(
        item => item.code === 'markdown.heading-downgraded'
      ).line
    ).toBe(3)
  })

  test('行内粗体/斜体/代码/删除线/链接保留语义', () => {
    const result = parseMarkdown(
      '这是 **粗体**、*斜体*、`代码`、~~删除~~ 和 [链接](https://example.com/a)。\n'
    )
    const paragraph = result.blocks[0]
    expect(paragraph.type).toBe('paragraph')
    const parts = paragraph.rich_text
    expect(
      parts.find(item => item.text.content === '粗体').annotations
    ).toEqual({
      bold: true
    })
    expect(
      parts.find(item => item.text.content === '斜体').annotations
    ).toEqual({
      italic: true
    })
    expect(
      parts.find(item => item.text.content === '代码').annotations
    ).toEqual({
      code: true
    })
    expect(
      parts.find(item => item.text.content === '删除').annotations
    ).toEqual({ strikethrough: true })
    expect(parts.find(item => item.text.content === '链接').href).toBe(
      'https://example.com/a'
    )
    expect(result.links).toEqual([
      { text: '链接', href: 'https://example.com/a', line: 1 }
    ])
  })

  test('无序/有序列表与一层嵌套', () => {
    const result = parseMarkdown(
      '- 一级\n  - 二级\n- 另一个\n\n1. 第一步\n2. 第二步\n'
    )
    const bullets = result.blocks.filter(
      block => block.type === 'bulleted_list_item'
    )
    expect(bullets).toHaveLength(2)
    expect(bullets[0].children).toHaveLength(1)
    expect(text(bullets[0].children[0])).toBe('二级')
    const ordered = result.blocks.filter(
      block => block.type === 'numbered_list_item'
    )
    expect(ordered).toHaveLength(2)
    expect(ordered[0].ordered).toBe(true)
  })

  test('任务列表转为 to_do，深层嵌套只警告一次', () => {
    const result = parseMarkdown('- [x] 已完成\n- [ ] 未完成\n    - 太深\n')
    const todos = result.blocks.filter(block => block.type === 'to_do')
    expect(todos).toHaveLength(2)
    expect(todos[0].checked).toBe(true)
    expect(todos[1].checked).toBe(false)
    expect(result.diagnostics.map(item => item.code)).toContain(
      'markdown.list-depth'
    )
  })

  test('引用、代码块、分隔线', () => {
    const body = [
      '> 引用第一行',
      '> 引用第二行',
      '',
      '```js',
      'const a = 1',
      '```',
      '',
      '---',
      ''
    ].join('\n')
    const result = parseMarkdown(body)
    const quote = result.blocks.find(block => block.type === 'quote')
    expect(text(quote)).toBe('引用第一行 引用第二行')
    const code = result.blocks.find(block => block.type === 'code')
    expect(code.language).toBe('js')
    expect(text(code)).toBe('const a = 1')
    expect(result.blocks.find(block => block.type === 'divider')).toBeTruthy()
  })

  test('代码块未闭合报错但不静默丢弃', () => {
    const result = parseMarkdown('```\nconst a = 1\n')
    expect(result.diagnostics.map(item => item.code)).toContain(
      'markdown.code-fence-unclosed'
    )
    expect(text(result.blocks.find(block => block.type === 'code'))).toContain(
      'const a = 1'
    )
  })

  test('A9: ~~~ 围栏是代码块，不会被当成删除线', () => {
    const result = parseMarkdown('~~~js\nconst a = 1\n~~~\n')
    const code = result.blocks.find(block => block.type === 'code')
    expect(code).toBeTruthy()
    expect(code.language).toBe('js')
    expect(text(code)).toBe('const a = 1')
    expect(result.blocks.some(block => block.type === 'paragraph')).toBe(false)
  })

  test('A9: 独立缩进代码解析为代码块并给出提示', () => {
    const result = parseMarkdown('    const a = 1\n    const b = 2\n')
    const code = result.blocks.find(block => block.type === 'code')
    expect(code).toBeTruthy()
    expect(text(code)).toBe('const a = 1\nconst b = 2')
    expect(result.diagnostics.map(item => item.code)).toContain(
      'markdown.indented-code'
    )
  })

  test('A9: 非独立缩进文本按段落处理且显式提示', () => {
    const result = parseMarkdown('段落首行\n    续行缩进\n')
    expect(result.blocks[0].type).toBe('paragraph')
    expect(result.diagnostics.map(item => item.code)).toContain(
      'markdown.indented-text'
    )
  })

  test('GFM 表格与单元格数量警告', () => {
    const body = [
      '| 列 A | 列 B |',
      '| --- | --- |',
      '| 1 | 2 |',
      '| 3 |',
      ''
    ].join('\n')
    const result = parseMarkdown(body)
    const table = result.blocks.find(block => block.type === 'table')
    expect(table.table_width).toBe(2)
    expect(table.rows).toHaveLength(3)
    expect(table.has_column_header).toBe(true)
    expect(result.diagnostics.map(item => item.code)).toContain(
      'markdown.table-cell-count'
    )
  })

  test('图片：独立图片+caption、远程图片、待上传清单', () => {
    const body = [
      '![本地图](assets/a.png)',
      '*本地图说明*',
      '',
      '![远程图](https://example.com/b.png)',
      '*远程图说明*',
      '',
      '段落内 ![内联](assets/c.png) 图片。',
      ''
    ].join('\n')
    const result = parseMarkdown(body)
    expect(result.images).toHaveLength(3)
    expect(result.images[0]).toMatchObject({
      src: 'assets/a.png',
      caption: '本地图说明',
      remote: false
    })
    expect(result.images[1].remote).toBe(true)
    expect(result.images[2]).toMatchObject({
      src: 'assets/c.png',
      caption: null
    })
    expect(result.images[0].line).toBe(1)
  })

  test('原始 HTML 不静默丢弃：报错且文本保留', () => {
    const result = parseMarkdown('<div class="x">内容</div>\n')
    expect(result.diagnostics.map(item => item.code)).toContain(
      'markdown.raw-html'
    )
    expect(text(result.blocks[0])).toContain('<div class="x">内容</div>')
  })

  test('脚注定义报错', () => {
    const result = parseMarkdown('[^1]: 脚注内容\n')
    expect(result.diagnostics.map(item => item.code)).toContain(
      'markdown.footnote'
    )
  })

  test('H3: 普通文本反斜杠逐字保真', () => {
    const cases = [
      [
        'Windows 路径 C:\\temp\\file 与 C:\\Users\\a',
        'Windows 路径 C:\\temp\\file 与 C:\\Users\\a'
      ],
      ['字面量 \\n 与 \\t、正则 \\d+', '字面量 \\n 与 \\t、正则 \\d+'],
      ['两个反斜杠 \\\\ 保持', '两个反斜杠 \\\\ 保持']
    ]
    for (const [source, expected] of cases) {
      const result = parseMarkdown(source + '\n')
      expect([source, text(result.blocks[0])]).toEqual([source, expected])
    }
  })

  test('H3: 明确可转义标点仍消费反斜杠（\\* 等不回归）', () => {
    const result = parseMarkdown('\\*不是斜体\\* 和 \\_不是下划线\\_\n')
    expect(text(result.blocks[0])).toBe('*不是斜体* 和 _不是下划线_')
    // 未转义的 * 仍按斜体语义解析。
    const italic = parseMarkdown('*是斜体*\n')
    expect(italic.blocks[0].rich_text[0].annotations).toEqual({ italic: true })
  })

  test('summarizeBlocks 统计与摘要', () => {
    const result = parseMarkdown('## 标题\n\n第一段。\n\n第二段。\n')
    const summary = summarizeBlocks(result.blocks)
    expect(summary.total).toBe(3)
    expect(summary.counts).toEqual({ heading_2: 1, paragraph: 2 })
    expect(summary.excerpt).toContain('第一段')
  })
})
