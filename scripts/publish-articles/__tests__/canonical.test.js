'use strict'

const {
  PayloadError,
  hashBlockTree,
  readBlockTree
} = require('../lib/notion-adapter')

function text(content, annotations) {
  const item = { type: 'text', text: { content } }
  if (annotations) item.annotations = annotations
  return item
}

function paragraph(richText, extra = {}) {
  return {
    object: 'block',
    id: 'block-paragraph',
    has_children: false,
    type: 'paragraph',
    paragraph: { rich_text: richText, color: 'default', ...extra }
  }
}

function hashOf(blocks) {
  return hashBlockTree(blocks)
}

describe('canonical hash 对 SDK readback 语义的覆盖', () => {
  test('mention 等未知富文本类型 fail closed，不被静默丢弃', () => {
    const plain = [paragraph([text('hi')])]
    const withMention = [
      paragraph([
        text('hi'),
        {
          type: 'mention',
          mention: { type: 'page', page: { id: 'other-page' } }
        }
      ])
    ]
    // 旧实现会跳过 mention，导致与原文 hash 相同；现在必须拒绝。
    expect(() => hashOf(withMention)).toThrow(/rich_text/)
    try {
      hashOf(withMention)
    } catch (error) {
      expect(error).toBeInstanceOf(PayloadError)
      expect(error.code).toBe('adapter.unknown-rich-text-type')
    }
    expect(hashOf(plain)).toMatch(/^[a-f0-9]{64}$/)
  })

  test('equation expression 参与 hash，改动会改变 hash', () => {
    const before = [
      paragraph([{ type: 'equation', equation: { expression: 'a+b' } }])
    ]
    const after = [
      paragraph([{ type: 'equation', equation: { expression: 'a-b' } }])
    ]
    expect(hashOf(before)).not.toBe(hashOf(after))
  })

  test('C3b: equation 的 bold/color/underline 注解参与 hash，不被忽略', () => {
    const equation = annotations => [
      paragraph([
        {
          type: 'equation',
          equation: { expression: 'a+b' },
          ...(annotations ? { annotations } : {})
        }
      ])
    ]
    const base = hashOf(equation())
    expect(hashOf(equation({ bold: true }))).not.toBe(base)
    expect(hashOf(equation({ color: 'red' }))).not.toBe(base)
    expect(hashOf(equation({ underline: true }))).not.toBe(base)
    expect(hashOf(equation({ bold: true }))).not.toBe(
      hashOf(equation({ color: 'red' }))
    )
    // default/缺省注解不应产生差异。
    expect(hashOf(equation({ bold: false, color: 'default' }))).toBe(base)
  })

  test('rich text annotations/链接/颜色变化改变 hash', () => {
    const base = hashOf([paragraph([text('hi')])])
    expect(hashOf([paragraph([text('hi', { bold: true })])])).not.toBe(base)
    expect(hashOf([paragraph([text('hi', { color: 'red' })])])).not.toBe(base)
    expect(
      hashOf([
        paragraph([
          {
            type: 'text',
            text: { content: 'hi', link: { url: 'https://example.com' } }
          }
        ])
      ])
    ).not.toBe(base)
    expect(hashOf([paragraph([text('hi')], { color: 'red' })])).not.toBe(base)
  })

  test('heading is_toggleable 参与 hash', () => {
    const heading = isToggleable => [
      {
        object: 'block',
        id: 'heading',
        has_children: false,
        type: 'heading_2',
        heading_2: {
          rich_text: [text('title')],
          color: 'default',
          is_toggleable: isToggleable
        }
      }
    ]
    expect(hashOf(heading(false))).not.toBe(hashOf(heading(true)))
  })

  test('to_do checked、code language、table 单元格、image URL 变化改变 hash', () => {
    const todo = checked => [
      {
        object: 'block',
        id: 'todo',
        has_children: false,
        type: 'to_do',
        to_do: { rich_text: [text('task')], checked, color: 'default' }
      }
    ]
    expect(hashOf(todo(true))).not.toBe(hashOf(todo(false)))

    const code = language => [
      {
        object: 'block',
        id: 'code',
        has_children: false,
        type: 'code',
        code: { rich_text: [text('x')], language, caption: [] }
      }
    ]
    expect(hashOf(code('javascript'))).not.toBe(hashOf(code('python')))

    const table = cell => [
      {
        object: 'block',
        id: 'table',
        has_children: true,
        type: 'table',
        table: {
          table_width: 1,
          has_column_header: false,
          has_row_header: false,
          children: [
            {
              object: 'block',
              id: 'row',
              has_children: false,
              type: 'table_row',
              table_row: { cells: [[text(cell)]] }
            }
          ]
        }
      }
    ]
    expect(hashOf(table('a'))).not.toBe(hashOf(table('b')))

    const image = url => [
      {
        object: 'block',
        id: 'image',
        has_children: false,
        type: 'image',
        image: {
          type: 'external',
          external: { url },
          caption: []
        }
      }
    ]
    expect(hashOf(image('https://a.example/x.png'))).not.toBe(
      hashOf(image('https://b.example/x.png'))
    )
  })

  test('已 hydrate 的嵌套 children 参与 hash；声明有子块却没有子块时 fail closed', () => {
    const leaf = [paragraph([text('parent')])]
    const nested = [
      {
        object: 'block',
        id: 'parent',
        has_children: true,
        type: 'paragraph',
        paragraph: {
          rich_text: [text('parent')],
          color: 'default',
          children: [paragraph([text('child')])]
        }
      }
    ]
    expect(hashOf(nested)).not.toBe(hashOf(leaf))

    const unhydrated = [
      {
        object: 'block',
        id: 'parent',
        has_children: true,
        type: 'paragraph',
        paragraph: { rich_text: [text('parent')], color: 'default' }
      }
    ]
    expect(() => hashOf(unhydrated)).toThrow(/has_children=true/)
    try {
      hashOf(unhydrated)
    } catch (error) {
      expect(error.code).toBe('adapter.children-unhydrated')
    }
  })
})

describe('readBlockTree 对 SDK readback 完整性的防护', () => {
  function fakeClient(pages) {
    return {
      blocks: {
        children: {
          list({ block_id }) {
            return Promise.resolve(
              pages[block_id] || {
                results: [],
                has_more: false,
                next_cursor: null
              }
            )
          }
        }
      }
    }
  }

  test('has_children=true 但分页返回空：拒绝生成不完整 tree', async () => {
    const client = fakeClient({
      page: {
        results: [
          {
            object: 'block',
            id: 'parent',
            type: 'paragraph',
            has_children: true,
            paragraph: { rich_text: [text('parent')], color: 'default' }
          }
        ],
        has_more: false,
        next_cursor: null
      }
    })
    await expect(readBlockTree(client, 'page')).rejects.toMatchObject({
      code: 'adapter.children-unhydrated'
    })
  })

  test('readback 缺少 has_children 布尔值：fail closed', async () => {
    const client = fakeClient({
      page: {
        results: [
          {
            object: 'block',
            id: 'parent',
            type: 'paragraph',
            paragraph: { rich_text: [text('parent')], color: 'default' }
          }
        ],
        has_more: false,
        next_cursor: null
      }
    })
    await expect(readBlockTree(client, 'page')).rejects.toMatchObject({
      code: 'adapter.has-children-missing'
    })
  })

  test('has_children=false 却内联 children：结构矛盾，fail closed', async () => {
    const client = fakeClient({
      page: {
        results: [
          {
            object: 'block',
            id: 'parent',
            type: 'paragraph',
            has_children: false,
            paragraph: {
              rich_text: [text('parent')],
              color: 'default',
              children: [paragraph([text('child')])]
            }
          }
        ],
        has_more: false,
        next_cursor: null
      }
    })
    await expect(readBlockTree(client, 'page')).rejects.toMatchObject({
      code: 'adapter.children-declared-false'
    })
  })

  test('正常 hydrate 的嵌套子块被读取并影响 hash', async () => {
    const client = fakeClient({
      page: {
        results: [
          {
            object: 'block',
            id: 'parent',
            type: 'paragraph',
            has_children: true,
            paragraph: { rich_text: [text('parent')], color: 'default' }
          }
        ],
        has_more: false,
        next_cursor: null
      },
      parent: {
        results: [
          {
            object: 'block',
            id: 'child',
            type: 'paragraph',
            has_children: false,
            paragraph: { rich_text: [text('child')], color: 'default' }
          }
        ],
        has_more: false,
        next_cursor: null
      }
    })
    const tree = await readBlockTree(client, 'page')
    expect(tree[0].paragraph.children).toHaveLength(1)
    expect(hashOf(tree)).not.toBe(hashOf([paragraph([text('parent')])]))
  })
})
