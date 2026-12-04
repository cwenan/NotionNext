const {
  FAILURE_CODE,
  FAILURE_TEXT,
  NOTION_MAX_CHILDREN,
  NOTION_MAX_RICH_TEXT,
  TRANSPORT_KIND,
  createNotionWriter,
  writeArticleToNotion
} = require('@/lib/article-assistant/notion-write')

/**
 * 全部离线：只注入 fake client，不 require @notionhq/client、不读 env、
 * 不发网络。fake client 计数 pages.create 调用次数。
 */

const DATABASE_ID = 'db-fixture-0001'
const PAGE_ID = 'page-fixture-123'
const PAGE_URL = 'https://www.notion.so/page-fixture-123'
const TOKEN_LEAK = 'secret-token-DO-NOT-LEAK'
const BODY_LEAK = '正文里的机密段落-DO-NOT-LEAK'

const MAPPING = {
  title: 'title',
  slug: 'slug',
  summary: 'summary',
  category: 'category',
  tags: 'tags',
  date: 'date',
  status: '状态',
  type: '类型'
}

function schemaFixture(overrides = {}) {
  return {
    properties: Object.assign(
      {
        title: { type: 'title' },
        slug: { type: 'rich_text' },
        summary: { type: 'rich_text' },
        category: { type: 'select', options: ['技术', '营销'] },
        tags: { type: 'multi_select', options: ['创业', '生活'] },
        date: { type: 'date' },
        状态: { type: 'select', options: ['Draft', 'Published'] },
        类型: { type: 'select', options: ['Post'] }
      },
      overrides
    )
  }
}

function fieldsFixture(overrides = {}) {
  return Object.assign(
    {
      title: 'fixture 标题',
      slug: 'fixture-slug',
      summary: 'fixture 摘要',
      category: '技术',
      tags: ['创业'],
      date: '2026-01-02',
      status: 'Draft',
      type: 'Post'
    },
    overrides
  )
}

function createClient(responder) {
  const create = jest.fn(() =>
    typeof responder === 'function' ? responder() : Promise.resolve(responder)
  )
  return { client: { pages: { create } }, create }
}

function authorizedInput(extra = {}) {
  return Object.assign(
    {
      authorized: true,
      client: createClient(null).client,
      databaseId: DATABASE_ID,
      mapping: { ...MAPPING },
      schema: schemaFixture(),
      fields: fieldsFixture(),
      body: '# fixture 标题\n\n第一段正文。\n'
    },
    extra
  )
}

describe('article assistant notion write (injected client)', () => {
  test('never calls the client without explicit authorization or required config', async () => {
    const { client, create } = createClient({
      object: 'page',
      id: PAGE_ID,
      url: PAGE_URL
    })

    const invalidInputs = [
      ['unauthorized', authorizedInput({ client, authorized: false })],
      [
        'authorized truthy string',
        authorizedInput({ client, authorized: 'yes' })
      ],
      ['missing client', authorizedInput({ client: undefined })],
      ['invalid client', authorizedInput({ client: { pages: {} } })],
      ['empty databaseId', authorizedInput({ client, databaseId: '  ' })],
      ['missing mapping', authorizedInput({ client, mapping: null })],
      [
        'unknown mapping key',
        authorizedInput({ client, mapping: { ...MAPPING, cover: 'cover' } })
      ],
      [
        'duplicate mapping target',
        authorizedInput({ client, mapping: { ...MAPPING, slug: 'title' } })
      ],
      ['missing schema', authorizedInput({ client, schema: null })],
      [
        'schema type mismatch',
        authorizedInput({
          client,
          schema: schemaFixture({ slug: { type: 'title' } })
        })
      ],
      [
        'select options missing',
        authorizedInput({
          client,
          schema: schemaFixture({ category: { type: 'select' } })
        })
      ],
      [
        'option not in schema',
        authorizedInput({
          client,
          schema: schemaFixture({
            category: { type: 'select', options: ['营销'] }
          })
        })
      ],
      [
        'invalid date',
        authorizedInput({
          client,
          fields: fieldsFixture({ date: 'not-a-date' })
        })
      ],
      [
        'missing title',
        authorizedInput({ client, fields: fieldsFixture({ title: '  ' }) })
      ],
      ['missing fields', authorizedInput({ client, fields: null })],
      ['body is not a string', authorizedInput({ client, body: 42 })]
    ]

    for (const [label, input] of invalidInputs) {
      const result = await writeArticleToNotion(input)
      expect([label, result.ok]).toEqual([label, false])
      expect([label, result.status]).toEqual([label, 'failed'])
      expect([label, result.notionWritten]).toEqual([label, false])
      expect([label, typeof result.code]).toEqual([label, 'string'])
    }

    expect(create).not.toHaveBeenCalled()
  })

  test('writes once with only the confirmed fields and converted body', async () => {
    const { client, create } = createClient({
      object: 'page',
      id: PAGE_ID,
      url: PAGE_URL
    })

    const result = await writeArticleToNotion(
      authorizedInput({
        client,
        body: '# fixture 标题\n\n第一段正文。\n'
      })
    )

    expect(create).toHaveBeenCalledTimes(1)
    const payload = create.mock.calls[0][0]
    expect(payload.parent).toEqual({
      type: 'database_id',
      database_id: DATABASE_ID
    })
    expect(payload.properties).toEqual({
      title: {
        title: [{ type: 'text', text: { content: 'fixture 标题' } }]
      },
      slug: {
        rich_text: [{ type: 'text', text: { content: 'fixture-slug' } }]
      },
      summary: {
        rich_text: [{ type: 'text', text: { content: 'fixture 摘要' } }]
      },
      category: { select: { name: '技术' } },
      tags: { multi_select: [{ name: '创业' }] },
      date: { date: { start: '2026-01-02' } },
      状态: { select: { name: 'Draft' } },
      类型: { select: { name: 'Post' } }
    })
    expect(payload.children.map(block => block.type)).toEqual([
      'heading_1',
      'paragraph'
    ])
    expect(payload.children[0].heading_1.rich_text[0].text.content).toBe(
      'fixture 标题'
    )
    expect(payload.children[1].paragraph.rich_text[0].text.content).toBe(
      '第一段正文。'
    )
    expect(payload.cover).toBeUndefined()

    expect(result.ok).toBe(true)
    expect(result.status).toBe('written')
    expect(result.code).toBe(FAILURE_CODE.ok)
    expect(result.message).toBe(FAILURE_TEXT.written)
    expect(result.notionWritten).toBe(true)
    expect(result.remoteVerified).toBe(false)
    expect(result.transport).toBe(TRANSPORT_KIND)
    expect(result.pageId).toBe(PAGE_ID)
    expect(result.pageUrl).toBe(PAGE_URL)
  })

  test('does not add unconfirmed defaults such as status or type', async () => {
    const { client, create } = createClient({
      object: 'page',
      id: PAGE_ID,
      url: PAGE_URL
    })

    const result = await writeArticleToNotion(
      authorizedInput({
        client,
        fields: { title: '只有标题' },
        body: '正文。'
      })
    )

    expect(result.ok).toBe(true)
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][0].properties).toEqual({
      title: {
        title: [{ type: 'text', text: { content: '只有标题' } }]
      }
    })
  })

  test('rejects body content that would not be converted, before writing', async () => {
    const { client, create } = createClient({
      object: 'page',
      id: PAGE_ID,
      url: PAGE_URL
    })

    const result = await writeArticleToNotion(
      authorizedInput({ client, body: '<div>原始 HTML</div>' })
    )

    expect(create).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    expect(result.status).toBe('failed')
    expect(result.code).toBe(FAILURE_CODE.content_rejected)
    expect(result.message).toBe(FAILURE_TEXT.content_rejected)
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: 'error',
          code: 'markdown.raw-html'
        })
      ])
    )
  })

  test('rejects body images instead of silently dropping them', async () => {
    const { client, create } = createClient({
      object: 'page',
      id: PAGE_ID,
      url: PAGE_URL
    })

    const result = await writeArticleToNotion(
      authorizedInput({
        client,
        body: '第一段。\n\n![图片](https://example.com/a.png)\n'
      })
    )

    expect(create).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    expect(result.code).toBe(FAILURE_CODE.media_unsupported)
    expect(result.message).toBe(FAILURE_TEXT.media_unsupported)
  })

  test('rejects content that cannot be converted into Notion blocks', async () => {
    const { client, create } = createClient({
      object: 'page',
      id: PAGE_ID,
      url: PAGE_URL
    })

    // 表头 2 列、数据行 3 列：markdown 解析只警告，toNotionBlock 会拒绝。
    const body = '| a | b |\n| --- | --- |\n| 1 | 2 | 3 |\n'
    const result = await writeArticleToNotion(authorizedInput({ client, body }))

    expect(create).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    expect(result.code).toBe(FAILURE_CODE.conversion_failed)
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'payload.table-row-width' })
      ])
    )
  })

  test('rejects payloads that would need more than one create request', async () => {
    const { client, create } = createClient({
      object: 'page',
      id: PAGE_ID,
      url: PAGE_URL
    })

    const body = Array.from(
      { length: NOTION_MAX_CHILDREN + 1 },
      (_, index) => `段落 ${index + 1}`
    ).join('\n\n')
    const result = await writeArticleToNotion(authorizedInput({ client, body }))

    expect(create).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    expect(result.status).toBe('failed')
    expect(result.code).toBe(FAILURE_CODE.slice_limit)
    expect(result.limit).toEqual({
      maxChildren: NOTION_MAX_CHILDREN,
      actualChildren: NOTION_MAX_CHILDREN + 1,
      reason: expect.any(String)
    })
  })

  test('accepts the exact single-request block boundary', async () => {
    const { client, create } = createClient({
      object: 'page',
      id: PAGE_ID,
      url: PAGE_URL
    })

    const body = Array.from(
      { length: NOTION_MAX_CHILDREN },
      (_, index) => `段落 ${index + 1}`
    ).join('\n\n')
    const result = await writeArticleToNotion(authorizedInput({ client, body }))

    expect(result.ok).toBe(true)
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][0].children).toHaveLength(NOTION_MAX_CHILDREN)
  })

  test('returns unknown and never retries when create throws', async () => {
    const failure = new Error(`ETIMEDOUT token=${TOKEN_LEAK} body=${BODY_LEAK}`)
    failure.code = 'ETIMEDOUT'
    const { client, create } = createClient(() => Promise.reject(failure))

    const result = await writeArticleToNotion(authorizedInput({ client }))

    expect(create).toHaveBeenCalledTimes(1)
    expect(result.ok).toBe(false)
    expect(result.status).toBe('unknown')
    expect(result.code).toBe(FAILURE_CODE.unknown)
    expect(result.message).toBe(FAILURE_TEXT.unknown)
    expect(result.notionWritten).toBe(false)
    expect(result.pageId).toBeNull()
    expect(result.pageUrl).toBeNull()

    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain(TOKEN_LEAK)
    expect(serialized).not.toContain(BODY_LEAK)
    expect(serialized).not.toContain('token=')
  })

  test('returns unknown on a local timeout without retrying', async () => {
    const { client, create } = createClient(
      () =>
        new Promise(resolve => {
          setTimeout(() => resolve({ object: 'page', id: PAGE_ID }), 50)
        })
    )

    const result = await writeArticleToNotion(
      authorizedInput({ client, timeoutMs: 10 })
    )

    expect(create).toHaveBeenCalledTimes(1)
    expect(result.ok).toBe(false)
    expect(result.status).toBe('unknown')
    expect(result.code).toBe(FAILURE_CODE.unknown)
    expect(result.notionWritten).toBe(false)

    // 迟到的响应不会翻转已返回的结果，也不会重试。
    await new Promise(resolve => setTimeout(resolve, 70))
    expect(create).toHaveBeenCalledTimes(1)
  })

  test('returns unknown when the response cannot confirm page creation', async () => {
    const responses = [
      null,
      {},
      { object: 'page' },
      { id: '   ', object: 'page' },
      { id: PAGE_ID, object: 'block' }
    ]

    for (const response of responses) {
      const { client, create } = createClient(response)
      const result = await writeArticleToNotion(authorizedInput({ client }))
      expect(create).toHaveBeenCalledTimes(1)
      expect(result.ok).toBe(false)
      expect(result.status).toBe('unknown')
      expect(result.code).toBe(FAILURE_CODE.unknown)
      expect(result.notionWritten).toBe(false)
    }
  })

  test('keeps success when the confirmed response has no page URL', async () => {
    const { client, create } = createClient({ object: 'page', id: PAGE_ID })
    const result = await writeArticleToNotion(authorizedInput({ client }))

    expect(create).toHaveBeenCalledTimes(1)
    expect(result.ok).toBe(true)
    expect(result.status).toBe('written')
    expect(result.pageId).toBe(PAGE_ID)
    expect(result.pageUrl).toBeNull()
  })

  test('factory injects the client and remains fail closed without one', async () => {
    const { client, create } = createClient({
      object: 'page',
      id: PAGE_ID,
      url: PAGE_URL
    })
    const writer = createNotionWriter({ client })
    expect(writer.transport).toBe(TRANSPORT_KIND)
    expect(writer.hasClient).toBe(true)

    const result = await writer.write(
      authorizedInput({ client: undefined, body: '正文。' })
    )
    expect(result.ok).toBe(true)
    expect(create).toHaveBeenCalledTimes(1)

    const emptyWriter = createNotionWriter()
    expect(emptyWriter.hasClient).toBe(false)
    const blocked = await emptyWriter.write(
      authorizedInput({ client: undefined })
    )
    expect(blocked.ok).toBe(false)
    expect(blocked.status).toBe('failed')
    expect(blocked.code).toBe(FAILURE_CODE.missing_client)
  })

  test('preserves dynamic property names such as __proto__ end to end (H2)', async () => {
    for (const name of ['__proto__', 'constructor', 'prototype']) {
      const { client, create } = createClient({
        object: 'page',
        id: PAGE_ID,
        url: PAGE_URL
      })
      // 用 JSON.parse 构造带 __proto__ 自有键的 schema，避免对象字面量陷阱。
      const schema = JSON.parse(
        `{"properties":{${JSON.stringify(name)}:{"type":"title"}}}`
      )
      expect(
        Object.prototype.hasOwnProperty.call(schema.properties, name)
      ).toBe(true)

      const result = await writeArticleToNotion(
        authorizedInput({
          client,
          mapping: { title: name },
          schema,
          fields: { title: `值-${name}` },
          body: '正文。'
        })
      )

      expect([name, result.ok]).toEqual([name, true])
      expect(create).toHaveBeenCalledTimes(1)
      const properties = create.mock.calls[0][0].properties
      // 用 getOwnPropertyDescriptor 读取，与原型链无关。
      const descriptor = Object.getOwnPropertyDescriptor(properties, name)
      expect([name, Boolean(descriptor)]).toEqual([name, true])
      expect([name, descriptor.value.title[0].text.content]).toEqual([
        name,
        `值-${name}`
      ])
      // 动态键不能改写对象原型，行为稳定。
      expect(Object.getPrototypeOf(properties)).toBe(Object.prototype)
    }
  })

  test('rejects fields with non-empty values that have no mapping (H1)', async () => {
    const { client, create } = createClient({ object: 'page', id: PAGE_ID })
    const result = await writeArticleToNotion(
      authorizedInput({
        client,
        mapping: { title: 'title' },
        fields: { title: '标题', summary: '有值但无映射的摘要' }
      })
    )

    expect(create).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    expect(result.status).toBe('failed')
    expect(result.code).toBe(FAILURE_CODE.unmapped_field)
    expect(result.message).toBe(FAILURE_TEXT.unmapped_field)
    expect(result.unmappedFields).toEqual(['summary'])
  })

  test('writes normally when unmapped fields are blank (H1)', async () => {
    const { client, create } = createClient({
      object: 'page',
      id: PAGE_ID,
      url: PAGE_URL
    })
    const result = await writeArticleToNotion(
      authorizedInput({
        client,
        mapping: { title: 'title' },
        fields: { title: '标题', summary: '   ' },
        body: '正文。'
      })
    )

    expect(result.ok).toBe(true)
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][0].properties).toEqual({
      title: { title: [{ type: 'text', text: { content: '标题' } }] }
    })
  })

  test('rejects body text over the rich-text limit before writing (M1)', async () => {
    for (const length of [NOTION_MAX_RICH_TEXT + 1, 5000]) {
      const { client, create } = createClient({ object: 'page', id: PAGE_ID })
      const result = await writeArticleToNotion(
        authorizedInput({ client, body: 'a'.repeat(length) + '\n' })
      )

      expect(create).not.toHaveBeenCalled()
      expect(result.ok).toBe(false)
      expect(result.status).toBe('failed')
      expect(result.code).toBe(FAILURE_CODE.rich_text_too_long)
      expect(result.message).toBe(FAILURE_TEXT.rich_text_too_long)
      expect(result.limit).toEqual({
        maxChars: NOTION_MAX_RICH_TEXT,
        actualChars: length
      })
    }
  })

  test('accepts body text at exactly the rich-text limit (M1)', async () => {
    const { client, create } = createClient({
      object: 'page',
      id: PAGE_ID,
      url: PAGE_URL
    })
    const content = 'a'.repeat(NOTION_MAX_RICH_TEXT)
    const result = await writeArticleToNotion(
      authorizedInput({ client, body: content + '\n' })
    )

    expect(result.ok).toBe(true)
    expect(create).toHaveBeenCalledTimes(1)
    expect(
      create.mock.calls[0][0].children[0].paragraph.rich_text[0].text.content
    ).toBe(content)
  })

  test('rejects a field value over the rich-text limit before writing (M1)', async () => {
    const { client, create } = createClient({ object: 'page', id: PAGE_ID })
    const result = await writeArticleToNotion(
      authorizedInput({
        client,
        fields: fieldsFixture({
          summary: 'b'.repeat(NOTION_MAX_RICH_TEXT + 1)
        })
      })
    )

    expect(create).not.toHaveBeenCalled()
    expect(result.ok).toBe(false)
    expect(result.code).toBe(FAILURE_CODE.rich_text_too_long)
    expect(result.limit).toEqual({
      maxChars: NOTION_MAX_RICH_TEXT,
      actualChars: NOTION_MAX_RICH_TEXT + 1
    })
  })

  test('accepts a field value at exactly the rich-text limit (M1)', async () => {
    const { client, create } = createClient({
      object: 'page',
      id: PAGE_ID,
      url: PAGE_URL
    })
    const content = 'b'.repeat(NOTION_MAX_RICH_TEXT)
    const result = await writeArticleToNotion(
      authorizedInput({
        client,
        fields: fieldsFixture({ summary: content }),
        body: '正文。'
      })
    )

    expect(result.ok).toBe(true)
    expect(create).toHaveBeenCalledTimes(1)
    expect(
      create.mock.calls[0][0].properties.summary.rich_text[0].text.content
    ).toBe(content)
  })
})
