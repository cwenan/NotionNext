'use strict'

const { loadArticle } = require('../lib/article')
const { buildPreview } = require('../lib/preview')
const {
  DEFAULT_PROPERTY_MAPPING,
  DEFAULT_VALUE_MAPPING,
  resolveMapping
} = require('../lib/mapping')
const { buildPropertyPayload } = require('../lib/payload')
const {
  makeArticle,
  cleanup,
  SCHEMA_ALLOWLIST
} = require('../test-utils/fixtures')

afterEach(cleanup)

function load(options = {}) {
  return loadArticle(makeArticle(options).dir)
}

const CONFIG_ENV_KEYS = [
  'NEXT_PUBLIC_NOTION_PROPERTY_TITLE',
  'NEXT_PUBLIC_NOTION_PROPERTY_SLUG',
  'NEXT_PUBLIC_NOTION_PROPERTY_SUMMARY',
  'NEXT_PUBLIC_NOTION_PROPERTY_CATEGORY',
  'NEXT_PUBLIC_NOTION_PROPERTY_TAGS',
  'NEXT_PUBLIC_NOTION_PROPERTY_DATE',
  'NEXT_PUBLIC_NOTION_PROPERTY_STATUS',
  'NEXT_PUBLIC_NOTION_PROPERTY_TYPE',
  'NEXT_PUBLIC_NOTION_PROPERTY_STATUS_PUBLISH',
  'NEXT_PUBLIC_NOTION_PROPERTY_TYPE_POST'
]

describe('属性映射默认值', () => {
  test('与 conf/notion.config.js 的 NOTION_PROPERTY_NAME 默认值一致', () => {
    const saved = {}
    for (const key of CONFIG_ENV_KEYS) {
      saved[key] = process.env[key]
      delete process.env[key]
    }
    let conf
    jest.isolateModules(() => {
      conf = require('../../../conf/notion.config.js')
    })
    for (const key of CONFIG_ENV_KEYS) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }

    const propertyNames = conf.NOTION_PROPERTY_NAME
    for (const [field, target] of Object.entries(DEFAULT_PROPERTY_MAPPING)) {
      expect(propertyNames[field]).toBe(target)
    }
    expect(propertyNames.status_publish).toBe(
      DEFAULT_VALUE_MAPPING.status_publish
    )
    expect(propertyNames.type_post).toBe(DEFAULT_VALUE_MAPPING.type_post)
    // status_draft 是本工具的显式扩展（项目配置只有 Published），文档中已标注未核验
    expect(DEFAULT_VALUE_MAPPING.status_draft).toBe('Draft')
  })

  test('显式覆盖与未知字段', () => {
    const resolved = resolveMapping({ summary: '摘要', status_publish: '发布' })
    expect(resolved.mapping.summary).toBe('摘要')
    expect(resolved.values.status_publish).toBe('发布')
    expect(() => resolveMapping({ nope: 'x' })).toThrow(/未知的 mapping/)
    expect(() => resolveMapping({ title: '' })).toThrow(/非空字符串/)
  })

  test('A3: 草稿值不能等于发布值（禁止绕过发布门）', () => {
    expect(() => resolveMapping({ status_draft: 'Published' })).toThrow(
      /status_draft/
    )
    expect(() => resolveMapping({ status_draft: 'published' })).toThrow(
      /status_draft/
    )
    expect(() =>
      resolveMapping({ status_draft: '草稿', status_publish: '草稿' })
    ).toThrow(/status_draft/)
  })

  test('A4: 目标属性名碰撞被拒绝', () => {
    expect(() => resolveMapping({ slug: 'summary' })).toThrow(
      /target-collision/
    )
    expect(() => resolveMapping({ title: 'summary' })).toThrow(
      /target-collision/
    )
  })
})

describe('URL 预览', () => {
  test('显式 site url + 默认前缀 → resolved', () => {
    const preview = buildPreview(load(), {
      siteUrl: 'https://example.com/',
      postUrlPrefix: 'article'
    })
    expect(preview.status).toBe('resolved')
    expect(preview.url).toBe('https://example.com/article/test-article')
  })

  test('%category%/%slug% 精确复刻站点规则（末尾总会追加 slug）', () => {
    const preview = buildPreview(load(), {
      siteUrl: 'https://example.com',
      postUrlPrefix: '%category%/%slug%',
      categoryPrefixMap: { 营销: 'marketing' }
    })
    // getPageProperties.generateCustomizeSlug 会同时保留 %slug% 段与末尾追加的 slug
    expect(preview.url).toBe(
      'https://example.com/marketing/test-article/test-article'
    )
  })

  test('A7: %slug% 前缀与站点一致，产生 slug/slug 而非单 slug', () => {
    const preview = buildPreview(load(), {
      siteUrl: 'https://example.com',
      postUrlPrefix: '%slug%'
    })
    expect(preview.status).toBe('resolved')
    expect(preview.url).toBe('https://example.com/test-article/test-article')
  })

  test('A7: 显式空前缀是合法输入，直接使用 slug', () => {
    const preview = buildPreview(load(), {
      siteUrl: 'https://example.com',
      postUrlPrefix: ''
    })
    expect(preview.status).toBe('resolved')
    expect(preview.url).toBe('https://example.com/test-article')
  })

  test('A7: 未知占位符无法精确模拟 → unresolved，不输出假 URL', () => {
    const preview = buildPreview(load(), {
      siteUrl: 'https://example.com',
      postUrlPrefix: '%bogus%'
    })
    expect(preview.status).toBe('unresolved')
    expect(preview.url).toBeNull()
    expect(preview.unresolved.join('\n')).toContain('%bogus%')
  })

  test('A7: %category% 缺少分类 → unresolved', () => {
    const preview = buildPreview(
      load({ removeFields: ['category'] }),
      {
        siteUrl: 'https://example.com',
        postUrlPrefix: '%category%/%slug%'
      }
    )
    expect(preview.status).toBe('unresolved')
    expect(preview.url).toBeNull()
    expect(preview.unresolved.join('\n')).toContain('%category%')
  })

  test('B1: a//b 前缀保留空 pattern，与站点 a//b/<slug> 精确一致', () => {
    const preview = buildPreview(load(), {
      siteUrl: 'https://example.com',
      postUrlPrefix: 'a//b'
    })
    expect(preview.status).toBe('resolved')
    expect(preview.path).toBe('a//b/test-article')
    expect(preview.url).toBe('https://example.com/a//b/test-article')
  })

  test('%year%/%month%/%day% 与伪静态', () => {
    const preview = buildPreview(load(), {
      siteUrl: 'https://example.com',
      postUrlPrefix: 'article/%year%/%month%/%day%',
      pseudoStatic: true
    })
    expect(preview.url).toBe(
      'https://example.com/article/2026/11/29/test-article.html'
    )
  })

  test('缺少 site url / post prefix 时 unresolved，不猜默认值', () => {
    const noSite = buildPreview(load(), { postUrlPrefix: 'article' })
    expect(noSite.status).toBe('unresolved')
    expect(noSite.url).toBeNull()
    expect(noSite.unresolved.join('\n')).toContain('PUBLIC_SITE_URL')

    const noPrefix = buildPreview(load(), { siteUrl: 'https://example.com' })
    expect(noPrefix.status).toBe('unresolved')
    expect(noPrefix.url).toBeNull()
    expect(noPrefix.unresolved.join('\n')).toContain('POST_URL_PREFIX')
  })

  test('非法 site url 不猜主域名', () => {
    const preview = buildPreview(load(), {
      siteUrl: 'ftp://example.com',
      postUrlPrefix: 'article'
    })
    expect(preview.status).toBe('unresolved')
    expect(preview.url).toBeNull()
  })

  test('已登记 slug 优先，并提示不迁移旧 URL', () => {
    const preview = buildPreview(load(), {
      siteUrl: 'https://example.com',
      postUrlPrefix: 'article',
      registeredSlug: 'old-slug'
    })
    expect(preview.url).toBe('https://example.com/article/old-slug')
    expect(preview.notes.join('\n')).toContain('不擅自迁移旧 URL')
  })
})

describe('属性 payload 草案与 schema allowlist 校验', () => {
  test('无 schema 时只输出未核验草案', () => {
    const article = load()
    const { mapping, values } = resolveMapping()
    const payload = buildPropertyPayload(article, { mapping, values })
    expect(payload.verified).toBe(false)
    expect(payload.diagnostics.map(item => item.code)).toContain(
      'payload.schema-unverified'
    )
    expect(payload.properties.title.value[0].text.content).toBe('测试文章标题')
    expect(payload.properties.status.value).toEqual({ name: 'Draft' })
    expect(payload.pageCover.mode).toBe('pending-upload')
  })

  test('通过 allowlist 时 verified=true 且无 error', () => {
    const article = load()
    const { mapping, values } = resolveMapping()
    const payload = buildPropertyPayload(article, {
      mapping,
      values,
      schema: SCHEMA_ALLOWLIST
    })
    expect(
      payload.diagnostics.filter(item => item.severity === 'error')
    ).toEqual([])
    expect(payload.verified).toBe(true)
    expect(payload.properties.tags.value).toEqual([
      { name: '创业' },
      { name: 'marketing' }
    ])
  })

  test('未知属性、类型不匹配、缺 options、未知选项全部 fail closed', () => {
    const article = load()
    const { values } = resolveMapping()

    const unknownProperty = buildPropertyPayload(article, {
      mapping: { ...resolveMapping().mapping, summary: 'summary_x' },
      values,
      schema: SCHEMA_ALLOWLIST
    })
    expect(unknownProperty.verified).toBe(false)
    expect(unknownProperty.diagnostics.map(item => item.code)).toContain(
      'schema.unknown-property'
    )

    const mismatchSchema = JSON.parse(JSON.stringify(SCHEMA_ALLOWLIST))
    mismatchSchema.properties.summary.type = 'select'
    const mismatch = buildPropertyPayload(article, {
      mapping: resolveMapping().mapping,
      values,
      schema: mismatchSchema
    })
    expect(mismatch.diagnostics.map(item => item.code)).toContain(
      'schema.type-mismatch'
    )

    const noOptionsSchema = JSON.parse(JSON.stringify(SCHEMA_ALLOWLIST))
    delete noOptionsSchema.properties.category.options
    const noOptions = buildPropertyPayload(article, {
      mapping: resolveMapping().mapping,
      values,
      schema: noOptionsSchema
    })
    expect(noOptions.diagnostics.map(item => item.code)).toContain(
      'schema.options-missing'
    )

    const unknownOptionSchema = JSON.parse(JSON.stringify(SCHEMA_ALLOWLIST))
    unknownOptionSchema.properties.category.options = ['技术']
    const unknownOption = buildPropertyPayload(article, {
      mapping: resolveMapping().mapping,
      values,
      schema: unknownOptionSchema
    })
    expect(unknownOption.verified).toBe(false)
    expect(unknownOption.diagnostics.map(item => item.code)).toContain(
      'schema.select-option-unknown'
    )
  })

  test('schema 未标记用户核验或缺 databaseId 时拒绝', () => {
    const article = load()
    const { mapping, values } = resolveMapping()
    const notVerified = JSON.parse(JSON.stringify(SCHEMA_ALLOWLIST))
    notVerified.verifiedBy = 'script'
    const result = buildPropertyPayload(article, {
      mapping,
      values,
      schema: notVerified
    })
    expect(result.verified).toBe(false)
    expect(result.diagnostics.map(item => item.code)).toContain(
      'schema.not-user-verified'
    )

    const noDatabase = JSON.parse(JSON.stringify(SCHEMA_ALLOWLIST))
    delete noDatabase.databaseId
    const result2 = buildPropertyPayload(article, {
      mapping,
      values,
      schema: noDatabase
    })
    expect(result2.diagnostics.map(item => item.code)).toContain(
      'schema.database-id-missing'
    )
  })

  test('本地说 published 不会生成 Published 属性', () => {
    const article = load({ frontmatter: { status: 'published' } })
    const { mapping, values } = resolveMapping()
    const payload = buildPropertyPayload(article, {
      mapping,
      values,
      schema: SCHEMA_ALLOWLIST
    })
    expect(payload.properties.status).toBeUndefined()
    expect(payload.notes.join('\n')).toContain('不执行 Published 发布')
  })

  test('A3: 直接传入相同 draft/publish 值时拒绝并跳过 status', () => {
    const article = load()
    const { mapping, values } = resolveMapping()
    const payload = buildPropertyPayload(article, {
      mapping,
      values: { ...values, status_draft: 'Published' },
      schema: SCHEMA_ALLOWLIST
    })
    expect(payload.verified).toBe(false)
    expect(payload.diagnostics.map(item => item.code)).toContain(
      'payload.status-draft-equals-publish'
    )
    expect(payload.properties.status).toBeUndefined()
  })

  test('A4: 直接传入碰撞映射时 fail closed', () => {
    const article = load()
    const { mapping, values } = resolveMapping()
    const payload = buildPropertyPayload(article, {
      mapping: { ...mapping, slug: 'summary' },
      values,
      schema: SCHEMA_ALLOWLIST
    })
    expect(payload.verified).toBe(false)
    expect(payload.diagnostics.map(item => item.code)).toContain(
      'payload.mapping-target-collision'
    )
  })
})
