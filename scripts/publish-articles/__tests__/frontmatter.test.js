'use strict'

const { parseFrontmatter, FrontmatterError } = require('../lib/frontmatter')

function parseError(source) {
  try {
    parseFrontmatter(source)
  } catch (error) {
    return error
  }
  return null
}

function expectError(source, code, line) {
  const error = parseError(source)
  expect(error).toBeInstanceOf(FrontmatterError)
  expect(error.code).toBe(code)
  if (line !== undefined) expect(error.line).toBe(line)
}

describe('严格最小 YAML front matter', () => {
  test('解析引号字符串、日期、块状列表、空列表、空值与注释', () => {
    const source = [
      '---',
      'id: "article-1"',
      "title: 'It''s fine'",
      'tags:',
      '  - "创业"',
      '  - plain',
      'empty: []',
      'nothing:',
      'date: 2026-11-29',
      '# 注释行',
      '---',
      '',
      '## 正文',
      '',
      '正文内容'
    ].join('\n')

    const parsed = parseFrontmatter(source)
    expect(parsed.data).toEqual({
      id: 'article-1',
      title: "It's fine",
      tags: ['创业', 'plain'],
      empty: [],
      nothing: null,
      date: '2026-11-29'
    })
    expect(parsed.bodyStartLine).toBe(12)
    expect(parsed.body.startsWith('\n## 正文')).toBe(true)
  })

  test('缺少开头 --- 报错并在第 1 行', () => {
    expectError('title: x\n---\n', 'frontmatter.missing', 1)
  })

  test('缺少结束 --- 报错', () => {
    expectError('---\ntitle: x\n', 'frontmatter.unclosed', 1)
  })

  test('重复 key 报错并给出真实行号', () => {
    expectError(
      ['---', 'title: a', 'title: b', '---'].join('\n'),
      'frontmatter.duplicate-key',
      3
    )
  })

  test('嵌套 mapping 明确报错', () => {
    expectError(
      ['---', 'meta:', '  nested: x', '---'].join('\n'),
      'frontmatter.unsupported-nesting',
      3
    )
  })

  test('flow 集合（列表/对象）明确报错', () => {
    expectError(
      ['---', 'tags: [a, b]', '---'].join('\n'),
      'frontmatter.flow-collection',
      2
    )
    expectError(
      ['---', 'meta: {a: b}', '---'].join('\n'),
      'frontmatter.flow-collection',
      2
    )
  })

  test('anchor/alias/tag/块标量明确报错', () => {
    expectError(
      ['---', 'title: &anchor x', '---'].join('\n'),
      'frontmatter.unsupported-scalar',
      2
    )
    expectError(
      ['---', 'title: *alias', '---'].join('\n'),
      'frontmatter.unsupported-scalar',
      2
    )
    expectError(
      ['---', 'title: |', '  multi', '---'].join('\n'),
      'frontmatter.unsupported-scalar',
      2
    )
  })

  test('接受 ... 作为结束标记', () => {
    const parsed = parseFrontmatter(
      ['---', 'title: a', '...', 'body'].join('\n')
    )
    expect(parsed.data.title).toBe('a')
    expect(parsed.bodyStartLine).toBe(4)
  })

  test('tab、行内注释、未闭合引号、无法解析的行都报错', () => {
    expectError(['---', '\ttitle: a', '---'].join('\n'), 'frontmatter.tab', 2)
    expectError(
      ['---', 'title: a # 注释', '---'].join('\n'),
      'frontmatter.inline-comment',
      2
    )
    expectError(
      ['---', 'title: "unterminated', '---'].join('\n'),
      'frontmatter.unterminated-string',
      2
    )
    expectError(
      ['---', 'just text', '---'].join('\n'),
      'frontmatter.invalid-line',
      2
    )
  })

  test('A8: 引号字符串闭合后有多余内容必须带行号报错', () => {
    expectError(
      ['---', 'title: "a" "b"', '---'].join('\n'),
      'frontmatter.invalid-quoted-string',
      2
    )
    expectError(
      ["---", "title: 'a' 'b'", '---'].join('\n'),
      'frontmatter.invalid-quoted-string',
      2
    )
    // 合法转义与单引号转义仍然可用
    const parsed = parseFrontmatter(
      ['---', 'a: "x \\" y"', "b: 'It''s'", '---'].join('\n')
    )
    expect(parsed.data.a).toBe('x " y')
    expect(parsed.data.b).toBe("It's")
  })

  test('列表项必须挂在空值 key 下，且不能为空', () => {
    expectError(
      ['---', '  - orphan', '---'].join('\n'),
      'frontmatter.invalid-list',
      2
    )
    expectError(
      ['---', 'tags:', '  - ', '---'].join('\n'),
      'frontmatter.empty-list-item',
      3
    )
  })
})
