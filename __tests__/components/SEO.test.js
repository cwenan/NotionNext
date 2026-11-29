import {
  generateStructuredData,
  getRobotsContent,
  getSEOMeta
} from '@/components/SEO'

describe('SEO structured data', () => {
  const siteInfo = {
    title: 'Example Blog',
    description: 'Example description',
    icon: '/logo.png'
  }

  it('generates BlogPosting data for published articles', () => {
    const data = generateStructuredData(
      {
        type: 'Post',
        title: 'Structured data in NotionNext',
        description: 'A test article',
        publishTime: '2026-07-01T00:00:00.000Z',
        modifiedTime: '2026-07-02T00:00:00.000Z',
        tags: ['notion', 'seo'],
        category: 'Engineering'
      },
      siteInfo,
      'https://example.com/article/structured-data',
      'https://example.com/cover.png',
      'Example Author',
      'https://example.com'
    )

    expect(data).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      headline: 'Structured data in NotionNext',
      url: 'https://example.com/article/structured-data',
      datePublished: '2026-07-01T00:00:00.000Z',
      dateModified: '2026-07-02T00:00:00.000Z',
      keywords: 'notion, seo',
      articleSection: 'Engineering',
      mainEntityOfPage: {
        '@type': 'WebPage',
        '@id': 'https://example.com/article/structured-data'
      }
    })
    expect(data.publisher.logo.url).toBe('https://example.com/logo.png')
  })

  it('generates WebSite data for non-article pages', () => {
    const data = generateStructuredData(
      { type: 'Page' },
      siteInfo,
      'https://example.com/about',
      'https://example.com/cover.png',
      'Example Author',
      'https://example.com'
    )

    expect(data).toMatchObject({
      '@context': 'https://schema.org',
      '@type': 'WebSite',
      name: 'Example Blog',
      url: 'https://example.com'
    })
  })

  it('omits articleSection when the post has no category', () => {
    const data = generateStructuredData(
      {
        type: 'Post',
        title: 'No category',
        publishTime: '2026-07-01T00:00:00.000Z',
        category: ''
      },
      siteInfo,
      'https://example.com/article/no-category',
      '',
      'Example Author',
      'https://example.com'
    )

    expect(data).not.toHaveProperty('articleSection')
  })

  it('keeps headline as the original post title while the page title keeps the site name', () => {
    const meta = getSEOMeta(
      {
        post: {
          title: 'Original post title',
          type: 'Post',
          summary: 'Summary',
          slug: 'post/original'
        },
        siteInfo
      },
      { route: '/[prefix]/[slug]' },
      {}
    )

    expect(meta.title).toBe('Original post title | Example Blog')
    expect(meta.headline).toBe('Original post title')

    const data = generateStructuredData(
      meta,
      siteInfo,
      'https://example.com/post/original',
      'https://example.com/cover.png',
      'Example Author',
      'https://example.com'
    )

    expect(data.headline).toBe('Original post title')
  })

  it('supports older callers that only provide meta.title', () => {
    const data = generateStructuredData(
      { type: 'Post', title: 'Legacy title' },
      siteInfo,
      'https://example.com/legacy',
      '',
      'Example Author',
      'https://example.com'
    )

    expect(data.headline).toBe('Legacy title')
  })

  it('builds self metadata for a paginated Chinese category and tag', () => {
    const siteInfo = {
      title: 'Example Blog',
      description: 'Example description'
    }
    const categoryMeta = getSEOMeta(
      { category: '前端工程', page: '2', siteInfo },
      { route: '/category/[category]/page/[page]', query: {} },
      { COMMON: { CATEGORY: '分类', TAGS: '标签' }, NAV: {} }
    )
    expect(categoryMeta.slug).toBe('category/前端工程/page/2')
    expect(categoryMeta.title).toBe('前端工程 | 分类 | Page 2 | Example Blog')

    const tagMeta = getSEOMeta(
      { tag: '搜索优化', page: '3', siteInfo },
      { route: '/tag/[tag]/page/[page]', query: {} },
      { COMMON: { CATEGORY: '分类', TAGS: '标签' }, NAV: {} }
    )
    expect(tagMeta.slug).toBe('tag/搜索优化/page/3')
    expect(tagMeta.title).toBe('搜索优化 | 标签 | Page 3 | Example Blog')
  })

  it('canonicalizes taxonomy page one to its root and rejects invalid page markers', () => {
    const siteInfo = { title: 'Example Blog', description: 'Description' }
    const rootMeta = getSEOMeta(
      { category: '中文分类', page: '1', siteInfo },
      { route: '/category/[category]/page/[page]', query: {} },
      { COMMON: { CATEGORY: '分类' }, NAV: {} }
    )
    expect(rootMeta.slug).toBe('category/中文分类')
    expect(rootMeta.title).not.toContain('Page 1')

    const invalidMeta = getSEOMeta(
      { tag: '中文标签', page: undefined, siteInfo },
      { route: '/tag/[tag]/page/[page]', query: {} },
      undefined
    )
    expect(invalidMeta.slug).toBe('tag/中文标签')
    expect(invalidMeta.title).not.toMatch(/undefined|NaN|page\/(?:undefined|NaN)/i)
  })

  it('marks search and 404 routes as noindex,follow and keeps other routes indexable', () => {
    const noindexRoutes = [
      '/search',
      '/search/[keyword]',
      '/search/[keyword]/page/[page]',
      '/404',
      '/tools'
    ]
    noindexRoutes.forEach(route => {
      expect(getRobotsContent(route)).toBe('noindex, follow')
    })

    const indexableRoutes = [
      '/',
      '/archive',
      '/[prefix]/[slug]',
      '/tag/[tag]',
      '/tag/[tag]/page/[page]',
      '/category/[category]',
      '/category/[category]/page/[page]'
    ]
    indexableRoutes.forEach(route => {
      const content = getRobotsContent(route)
      expect(content).toContain('index')
      expect(content).not.toContain('noindex')
    })
  })
})
