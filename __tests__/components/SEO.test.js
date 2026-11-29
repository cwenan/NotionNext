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
