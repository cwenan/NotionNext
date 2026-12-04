import {
  buildOfflinePrefill,
  buildSlugFromTitle,
  buildSummaryFromBody,
  extractBodyTitle
} from '@/components/article-assistant/offline-prefill'

const { buildMetadataDraft } = require('@/lib/article-assistant/metadata-draft')

const FIXTURES = [
  '# 真实标题\n\n第一段摘要内容。\n\n第二段。',
  [
    '```md',
    '# 代码里的标题',
    '```',
    '',
    '# 正文标题',
    '',
    '一段带有 [链接](https://example.com) 与 `代码` 的摘要。'
  ].join('\n'),
  [
    '![封面](https://example.com/a.png)',
    '',
    '图片说明',
    '',
    '## 二级标题不算文章标题',
    '',
    '段落一。',
    '段落二。'
  ].join('\n'),
  '没有一级标题，只有一段正文。'
]

describe('offline deterministic prefill', () => {
  test('matches the server metadata draft title/summary extraction', () => {
    for (const body of FIXTURES) {
      const draft = buildMetadataDraft({ body, fields: {} })
      expect(extractBodyTitle(body).title).toBe(
        draft.fields.title.source === 'body-h1'
          ? draft.fields.title.value
          : null
      )
      expect(buildSummaryFromBody(body)).toBe(draft.fields.summary.value)
    }
  })

  test('only fills empty fields and records explicit sources', () => {
    const result = buildOfflinePrefill({
      body: '# New Article\n\nA short summary paragraph.',
      fields: {
        title: '',
        slug: '',
        summary: '用户已经写好的摘要',
        date: '',
        category: '',
        tags: [],
        cover: ''
      }
    })

    expect(result.fields.title).toBe('New Article')
    expect(result.fields.slug).toBe('new-article')
    expect(result.fields.summary).toBe('用户已经写好的摘要')
    expect(result.sources).toEqual({
      title: 'body',
      slug: 'rule'
    })
    expect(result.notes.join(' ')).toContain('不调用 AI')
  })

  test('never overwrites a manual title or slug', () => {
    const result = buildOfflinePrefill({
      body: '# From Body\n\nSummary.',
      fields: {
        title: '手填标题',
        slug: 'manual-slug',
        summary: '',
        date: '',
        category: '',
        tags: [],
        cover: ''
      }
    })
    expect(result.fields.title).toBe('手填标题')
    expect(result.fields.slug).toBe('manual-slug')
    expect(result.fields.summary).toBe('Summary.')
    expect(result.sources).toEqual({ summary: 'body' })
  })

  test('keeps an in-progress tag string when other fields are prefilled', () => {
    const result = buildOfflinePrefill({
      body: '# Title\n\nSummary.',
      fields: {
        title: '',
        slug: '',
        summary: '',
        date: '',
        category: '',
        tags: '写作, 工具',
        cover: ''
      }
    })
    expect(result.fields.tags).toBe('写作, 工具')
  })

  test('does not invent non-ASCII or missing slugs and dates', () => {
    expect(buildSlugFromTitle('中文标题')).toBe('')
    expect(buildSlugFromTitle('  Hello, World!  ')).toBe('hello-world')
    const result = buildOfflinePrefill({
      body: '# 中文标题\n\n摘要。',
      fields: {
        title: '',
        slug: '',
        summary: '',
        date: '',
        category: '',
        tags: [],
        cover: ''
      }
    })
    expect(result.fields.title).toBe('中文标题')
    expect(result.fields.slug).toBe('')
    expect(result.fields.date).toBe('')
    expect(result.fields.category).toBe('')
  })
})
