const crypto = require('crypto')
const {
  FIELD_SOURCE,
  buildMetadataDraft,
  extractBodyTitle
} = require('@/lib/article-assistant/metadata-draft')
const {
  buildSlugFromId,
  buildSummaryFromBody
} = require('@/scripts/publish-articles/lib/auto-metadata')
const {
  buildPreview
} = require('@/scripts/publish-articles/lib/preview')

function hashText(value) {
  return crypto
    .createHash('sha256')
    .update(String(value))
    .digest('hex')
}

function pendingFields(result) {
  return result.pending.map(item => item.field)
}

describe('article assistant metadata draft', () => {
  test('keeps the body unchanged and never mutates the input fields', () => {
    const body = [
      '# 正文标题',
      '',
      '第一段正文。',
      '',
      '```js',
      '# 代码里的假标题',
      '```',
      ''
    ].join('\r\n')
    const fields = {
      id: 'page-id',
      tags: ['a'],
      category: 'tech',
      date: '2026-01-02',
      cover: 'assets/cover.png'
    }
    const snapshot = JSON.parse(JSON.stringify(fields))

    const result = buildMetadataDraft({ body, fields })

    expect(result.body).toBe(body)
    expect(result.body).toContain('# 正文标题')
    expect(result.body).toContain('# 代码里的假标题')
    expect(fields).toEqual(snapshot)
    expect(result.fields.title).toEqual({
      value: '正文标题',
      source: FIELD_SOURCE.BODY_H1
    })
  })

  test('prefers manual values and records their source', () => {
    const body = '# 正文标题\n\n正文摘要候选。'
    const fields = {
      id: 'page-id',
      title: '手填标题',
      slug: 'manual-slug',
      summary: '手填摘要',
      category: 'tech',
      tags: ['a', 'b'],
      date: '2026-01-02',
      cover: 'assets/cover.png'
    }

    const result = buildMetadataDraft(
      { body, fields },
      {
        siteUrl: 'https://example.com',
        postUrlPrefix: 'article/%category%'
      }
    )

    expect(result.fields.title).toEqual({
      value: '手填标题',
      source: FIELD_SOURCE.MANUAL
    })
    expect(result.fields.slug).toEqual({
      value: 'manual-slug',
      source: FIELD_SOURCE.MANUAL
    })
    expect(result.fields.summary).toEqual({
      value: '手填摘要',
      source: FIELD_SOURCE.MANUAL
    })
    expect(result.fields.category).toEqual({
      value: 'tech',
      source: FIELD_SOURCE.MANUAL
    })
    expect(result.fields.tags).toEqual({
      value: ['a', 'b'],
      source: FIELD_SOURCE.MANUAL
    })
    expect(result.fields.tags.value).not.toBe(fields.tags)
    expect(result.fields.date).toEqual({
      value: '2026-01-02',
      source: FIELD_SOURCE.MANUAL
    })
    expect(result.fields.cover).toEqual({
      value: 'assets/cover.png',
      source: FIELD_SOURCE.MANUAL
    })
    expect(result.pending).toEqual([])
    expect(result.url.status).toBe('resolved')
    expect(result.url.url).toBe(
      'https://example.com/article/tech/manual-slug'
    )
  })

  test('generates slug and summary deterministically from a stable id and body', () => {
    const body = '第一段正文。\n\n第二段正文。'
    const fields = { id: 'stable-id', title: 'Hello World' }

    const first = buildMetadataDraft({ body, fields })
    const second = buildMetadataDraft({ body, fields })

    expect(first).toEqual(second)
    expect(first.fields.slug).toEqual({
      value: buildSlugFromId('stable-id', hashText, 'Hello World'),
      source: FIELD_SOURCE.GENERATED
    })
    expect(first.fields.slug.value).toMatch(/^hello-world-[a-f0-9]{8}$/)
    expect(first.fields.summary).toEqual({
      value: buildSummaryFromBody(body),
      source: FIELD_SOURCE.GENERATED
    })
    expect(first.summaryHash).toBe(hashText(first.fields.summary.value))
    expect(first.algorithm).toEqual({
      slug: 'id-title-v1',
      summary: 'text-excerpt-v4'
    })
    expect(first.fields.summary.value).toBe('第一段正文。')
  })

  test('falls back to the publisher post-digest slug when title is unavailable', () => {
    const result = buildMetadataDraft({
      body: '',
      fields: { id: 'page-id' }
    })

    expect(result.fields.title.source).toBe(FIELD_SOURCE.MISSING)
    expect(result.fields.slug.value).toBe(
      buildSlugFromId('page-id', hashText, '')
    )
    expect(result.fields.slug.value).toMatch(/^post-[a-f0-9]{8}$/)
    expect(result.fields.summary.source).toBe(FIELD_SOURCE.MISSING)
  })

  test('does not generate a slug without a stable string id', () => {
    const body = '# 正文标题\n\n第一段正文。'

    const missing = buildMetadataDraft({
      body,
      fields: { title: '手填标题' }
    })
    expect(missing.fields.id).toEqual({
      value: null,
      source: FIELD_SOURCE.MISSING
    })
    expect(missing.fields.slug).toEqual({
      value: null,
      source: FIELD_SOURCE.MISSING
    })
    expect(pendingFields(missing)).toContain('slug')
    expect(missing.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'metadata.id-missing' }),
        expect.objectContaining({ code: 'metadata.slug-unavailable' })
      ])
    )

    const whitespace = buildMetadataDraft({
      body,
      fields: { id: '   ', title: '手填标题' }
    })
    expect(whitespace.fields.id.source).toBe(FIELD_SOURCE.MISSING)
    expect(whitespace.fields.slug.value).toBeNull()

    const wrongType = buildMetadataDraft({
      body,
      fields: { id: 123, title: '手填标题' }
    })
    expect(wrongType.fields.id).toEqual({
      value: 123,
      source: FIELD_SOURCE.INVALID
    })
    expect(wrongType.fields.slug.value).toBeNull()
    expect(wrongType.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'metadata.id-invalid' })
      ])
    )
  })

  test('extracts only explicit H1 headings outside code fences', () => {
    expect(
      extractBodyTitle('```\n# 假标题\n```\n\n# 真标题')
    ).toEqual({ title: '真标题', count: 1 })
    expect(extractBodyTitle('~~~\n# 假标题\n~~~')).toEqual({
      title: null,
      count: 0
    })
    expect(extractBodyTitle('## 二级标题\n\n#无空格')).toEqual({
      title: null,
      count: 0
    })
    expect(extractBodyTitle('    # 缩进代码\n\n> # 引用标题')).toEqual({
      title: null,
      count: 0
    })
    expect(extractBodyTitle('# 一\n\n# 二')).toEqual({
      title: '一',
      count: 2
    })

    const onlyFenced = buildMetadataDraft({
      body: '```\n# 假标题\n```',
      fields: { id: 'page-id' }
    })
    expect(onlyFenced.fields.title).toEqual({
      value: null,
      source: FIELD_SOURCE.MISSING
    })
    expect(pendingFields(onlyFenced)).toContain('title')
  })

  test('ignores invalid fence lookalikes instead of swallowing the real H1', () => {
    // Tab 缩进是 4 列缩进代码，不是围栏：后面的 H1 必须照常识别。
    expect(extractBodyTitle('\t```js\n# 真标题')).toEqual({
      title: '真标题',
      count: 1
    })
    expect(extractBodyTitle('\t~~~\n# 真标题')).toEqual({
      title: '真标题',
      count: 1
    })
    // 反引号围栏的 info 含反引号不是合法开围栏，同样不能吞 H1。
    expect(extractBodyTitle('```js`x\n# 真标题')).toEqual({
      title: '真标题',
      count: 1
    })
    // 合法边界仍要忽略内部标题：1-3 空格缩进的反引号围栏、波浪线围栏
    // （其 info 允许反引号）都照常生效。
    expect(
      extractBodyTitle('  ```\n# 假标题\n  ```\n\n# 真标题')
    ).toEqual({ title: '真标题', count: 1 })
    expect(
      extractBodyTitle('~~~ info`tick\n# 假标题\n~~~\n\n# 真标题')
    ).toEqual({ title: '真标题', count: 1 })

    const tabbedFence = buildMetadataDraft({
      body: '\t```js\n# 真标题\n\n第一段正文。',
      fields: { id: 'page-id' }
    })
    expect(tabbedFence.fields.title).toEqual({
      value: '真标题',
      source: FIELD_SOURCE.BODY_H1
    })

    const infoBacktickFence = buildMetadataDraft({
      body: '```js`x\n# 真标题\n\n第一段正文。',
      fields: { id: 'page-id' }
    })
    expect(infoBacktickFence.fields.title).toEqual({
      value: '真标题',
      source: FIELD_SOURCE.BODY_H1
    })
  })

  test('takes the first H1 and flags multiple H1 headings', () => {
    const result = buildMetadataDraft({
      body: '# 第一个标题\n\n# 第二个标题\n\n正文。',
      fields: { id: 'page-id' }
    })

    expect(result.fields.title).toEqual({
      value: '第一个标题',
      source: FIELD_SOURCE.BODY_H1
    })
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: 'metadata.multiple-h1',
          severity: 'warning'
        })
      ])
    )
  })

  test('lists missing tags/category/date/cover as pending without inventing values', () => {
    const result = buildMetadataDraft({
      body: '# 正文标题\n\n第一段正文。',
      fields: { id: 'page-id' }
    })

    expect(result.fields.tags).toEqual({
      value: [],
      source: FIELD_SOURCE.MISSING
    })
    expect(result.fields.category).toEqual({
      value: null,
      source: FIELD_SOURCE.MISSING
    })
    expect(result.fields.date).toEqual({
      value: null,
      source: FIELD_SOURCE.MISSING
    })
    expect(result.fields.cover).toEqual({
      value: null,
      source: FIELD_SOURCE.MISSING
    })
    expect(pendingFields(result)).toEqual([
      'tags',
      'category',
      'date',
      'cover'
    ])
    expect(result.pending).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'tags', reason: 'missing' }),
        expect.objectContaining({ field: 'category', reason: 'missing' }),
        expect.objectContaining({ field: 'date', reason: 'missing' }),
        expect.objectContaining({ field: 'cover', reason: 'missing' })
      ])
    )
  })

  test('handles malformed fields without throwing or claiming they are valid', () => {
    const fields = {
      id: 123,
      title: 456,
      slug: 789,
      summary: { text: 'nope' },
      tags: 'a,b',
      category: 1,
      date: '2026-13-40',
      cover: 9
    }

    const result = buildMetadataDraft({
      body: '# 正文标题\n\n第一段正文。',
      fields
    })

    expect(result.fields.id).toEqual({
      value: 123,
      source: FIELD_SOURCE.INVALID
    })
    expect(result.fields.title).toEqual({
      value: 456,
      source: FIELD_SOURCE.INVALID
    })
    expect(result.fields.slug).toEqual({
      value: 789,
      source: FIELD_SOURCE.INVALID
    })
    expect(result.fields.summary).toEqual({
      value: { text: 'nope' },
      source: FIELD_SOURCE.INVALID
    })
    expect(result.fields.tags).toEqual({
      value: 'a,b',
      source: FIELD_SOURCE.INVALID
    })
    expect(result.fields.category).toEqual({
      value: 1,
      source: FIELD_SOURCE.INVALID
    })
    expect(result.fields.date).toEqual({
      value: '2026-13-40',
      source: FIELD_SOURCE.INVALID
    })
    expect(result.fields.cover).toEqual({
      value: 9,
      source: FIELD_SOURCE.INVALID
    })
    expect(pendingFields(result)).toEqual([
      'title',
      'slug',
      'summary',
      'tags',
      'category',
      'date',
      'cover'
    ])
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'metadata.id-invalid' }),
        expect.objectContaining({ code: 'metadata.title-invalid' }),
        expect.objectContaining({ code: 'metadata.slug-invalid' }),
        expect.objectContaining({ code: 'metadata.summary-invalid' })
      ])
    )
    expect(result.url.status).toBe('unresolved')
  })

  test('treats blank manual values as missing and falls back only where allowed', () => {
    const result = buildMetadataDraft({
      body: '# 正文标题\n\n第一段正文。',
      fields: {
        id: 'page-id',
        title: '   ',
        slug: '   ',
        summary: '   '
      }
    })

    expect(result.fields.title).toEqual({
      value: '正文标题',
      source: FIELD_SOURCE.BODY_H1
    })
    expect(result.fields.slug.source).toBe(FIELD_SOURCE.GENERATED)
    expect(result.fields.summary.source).toBe(FIELD_SOURCE.GENERATED)
  })

  test('returns an unresolved planned URL when site rules are not provided', () => {
    const result = buildMetadataDraft({
      body: '# 正文标题\n\n第一段正文。',
      fields: {
        id: 'page-id',
        category: 'tech',
        date: '2026-01-02',
        tags: ['a'],
        cover: 'assets/cover.png'
      }
    })

    expect(result.url).toMatchObject({
      status: 'unresolved',
      planned: true,
      verified: false,
      url: null
    })
    expect(result.url.unresolved.join('\n')).toContain('PUBLIC_SITE_URL')
    expect(result.url.unresolved.join('\n')).toContain('POST_URL_PREFIX')
    expect(result.url.notes.join('\n')).toContain('计划 URL')
    expect(result.url.notes.join('\n')).toContain('未发布')
  })

  test('reuses buildPreview URL rules and never claims the URL is verified', () => {
    const body = '# 正文标题\n\n第一段正文。'
    const fields = {
      id: 'page-id',
      slug: 'my-post',
      category: 'tech',
      date: '2026-01-02'
    }
    const options = {
      siteUrl: 'https://example.com/blog',
      postUrlPrefix: 'article/%category%/%year%/%month%/%day%',
      categoryPrefixMap: { tech: 'technology' },
      pseudoStatic: true
    }

    const result = buildMetadataDraft({ body, fields }, options)
    const expected = buildPreview(
      {
        frontmatter: {
          slug: 'my-post',
          category: 'tech',
          date: '2026-01-02'
        }
      },
      options
    )

    expect(result.url.status).toBe(expected.status)
    expect(result.url.url).toBe(expected.url)
    expect(result.url.path).toBe(expected.path)
    expect(result.url.url).toBe(
      'https://example.com/blog/article/technology/2026/01/02/my-post.html'
    )
    expect(result.url.verified).toBe(false)
    expect(result.url.planned).toBe(true)
    expect(result.url.notes.join('\n')).toContain('未回读验证')
  })

  test('keeps the planned URL unresolved when required placeholder inputs are missing', () => {
    const result = buildMetadataDraft(
      {
        body: '# 正文标题\n\n第一段正文。',
        fields: { id: 'page-id', slug: 'my-post' }
      },
      {
        siteUrl: 'https://example.com',
        postUrlPrefix: 'article/%category%/%year%'
      }
    )

    expect(result.url.status).toBe('unresolved')
    expect(result.url.url).toBeNull()
    expect(result.url.unresolved.join('\n')).toContain('%category%')
    expect(result.url.unresolved.join('\n')).toContain('%year%')
    expect(result.url.verified).toBe(false)
  })

  test('does not fabricate a URL when the draft has no slug', () => {
    const result = buildMetadataDraft(
      {
        body: '# 正文标题\n\n第一段正文。',
        fields: { title: '手填标题' }
      },
      {
        siteUrl: 'https://example.com',
        postUrlPrefix: 'article'
      }
    )

    expect(result.url.status).toBe('unresolved')
    expect(result.url.url).toBeNull()
    expect(result.url.path).toBeNull()
    expect(result.url.unresolved.join('\n')).toContain('缺少 slug')
  })

  test('uses the registered slug for the URL without rewriting the draft slug', () => {
    const result = buildMetadataDraft(
      {
        body: '# 正文标题\n\n第一段正文。',
        fields: {
          id: 'page-id',
          title: '手填标题',
          slug: 'new-slug',
          summary: '手填摘要',
          category: 'tech',
          tags: ['a'],
          date: '2026-01-02',
          cover: 'assets/cover.png'
        }
      },
      {
        siteUrl: 'https://example.com',
        postUrlPrefix: 'article',
        registeredSlug: 'old-slug'
      }
    )

    expect(result.fields.slug.value).toBe('new-slug')
    expect(result.url.url).toBe('https://example.com/article/old-slug')
    expect(result.url.notes.join('\n')).toContain('已登记')
  })

  test('uses a registered slug for the URL even when the draft slug is missing', () => {
    const result = buildMetadataDraft(
      {
        body: '',
        fields: { category: 'tech', date: '2026-01-02' }
      },
      {
        siteUrl: 'https://example.com',
        postUrlPrefix: 'article',
        registeredSlug: 'old-slug'
      }
    )

    expect(result.fields.slug.value).toBeNull()
    expect(result.url.status).toBe('resolved')
    expect(result.url.url).toBe('https://example.com/article/old-slug')
    expect(result.url.verified).toBe(false)
    expect(result.url.notes.join('\n')).toContain('已登记')
  })

  test('treats a whitespace-only registered slug as missing without breaking the draft slug', () => {
    const blankRegistration = buildMetadataDraft(
      { body: '', fields: {} },
      {
        siteUrl: 'https://example.com',
        postUrlPrefix: 'article',
        registeredSlug: '   '
      }
    )

    expect(blankRegistration.url.status).toBe('unresolved')
    expect(blankRegistration.url.url).toBeNull()
    expect(blankRegistration.url.path).toBeNull()
    expect(blankRegistration.url.unresolved.join('\n')).toContain('缺少 slug')
    expect(blankRegistration.url.notes.join('\n')).not.toContain('已登记')

    const whitespaceRegistration = buildMetadataDraft(
      { body: '', fields: {} },
      {
        siteUrl: 'https://example.com',
        postUrlPrefix: 'article',
        registeredSlug: '\t\n '
      }
    )
    expect(whitespaceRegistration.url.status).toBe('unresolved')
    expect(whitespaceRegistration.url.url).toBeNull()
    expect(whitespaceRegistration.url.path).toBeNull()

    // 空白登记值不覆盖有效草稿 slug：仍按草稿 slug 推算，也不冒充已登记。
    const withDraftSlug = buildMetadataDraft(
      { body: '', fields: { slug: 'draft-slug' } },
      {
        siteUrl: 'https://example.com',
        postUrlPrefix: 'article',
        registeredSlug: '   '
      }
    )
    expect(withDraftSlug.fields.slug.value).toBe('draft-slug')
    expect(withDraftSlug.url.status).toBe('resolved')
    expect(withDraftSlug.url.url).toBe(
      'https://example.com/article/draft-slug'
    )
    expect(withDraftSlug.url.path).toBe('article/draft-slug')
    expect(withDraftSlug.url.notes.join('\n')).not.toContain('已登记')
  })

  test('reports schema, submit and remote boundaries honestly', () => {
    const result = buildMetadataDraft({
      body: '# 正文标题\n\n第一段正文。',
      fields: {
        id: 'page-id',
        title: '手填标题',
        slug: 'manual-slug',
        summary: '手填摘要',
        category: 'tech',
        tags: ['a'],
        date: '2026-01-02',
        cover: 'assets/cover.png'
      }
    })

    expect(result.readiness).toEqual({
      schemaVerified: false,
      readyToSubmit: false,
      remoteState: 'unknown'
    })
    expect(result.notes.join('\n')).toContain('未校验 Notion schema')
    expect(result.notes.join('\n')).toContain('未写入远端')
  })

  test('handles null input and null options without crashing', () => {
    const result = buildMetadataDraft(null, null)

    expect(result.body).toBeUndefined()
    expect(result.fields.title.source).toBe(FIELD_SOURCE.MISSING)
    expect(result.url.status).toBe('unresolved')
    expect(result.url.verified).toBe(false)
  })

  test('handles a non-string body without crashing', () => {
    const result = buildMetadataDraft({
      body: undefined,
      fields: { id: 'page-id' }
    })

    expect(result.body).toBeUndefined()
    expect(result.fields.title.source).toBe(FIELD_SOURCE.MISSING)
    expect(result.fields.summary.source).toBe(FIELD_SOURCE.MISSING)
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'metadata.body-invalid' })
      ])
    )
  })
})
