import fs from 'fs'
import { generateSitemapXml } from '@/lib/utils/sitemap.xml'
import { siteConfig } from '@/lib/config'

jest.mock('@/lib/config', () => ({
  siteConfig: jest.fn((key, defaultVal, extendConfig = {}) => {
    if (key === 'LINK' && extendConfig?.LINK) {
      return extendConfig.LINK
    }
    return defaultVal
  })
}))

describe('generateSitemapXml', () => {
  beforeEach(() => {
    siteConfig.mockClear()
  })

  it('does not generate invalid duplicated-domain URLs for external links', () => {
    const writeSpy = jest.spyOn(fs, 'writeFileSync').mockImplementation(() => {})

    generateSitemapXml({
      NOTION_CONFIG: {
        LINK: 'https://example.com/'
      },
      allPages: [
        {
          type: 'Post',
          status: 'Published',
          slug: '/hello-world',
          publishDay: '2026-02-20'
        },
        {
          type: 'Post',
          status: 'Published',
          slug: 'https://external.com/landing',
          publishDay: '2026-02-20'
        },
        {
          type: 'Post',
          status: 'Published',
          slug: 'https://example.com/internal/page',
          publishDay: 'invalid-date'
        }
      ]
    })

    expect(writeSpy).toHaveBeenCalledTimes(2)

    const xml = writeSpy.mock.calls[0][1]
    expect(xml).toContain('<loc>https://example.com/hello-world</loc>')
    expect(xml).toContain('<loc>https://example.com/internal/page</loc>')
    expect(xml).not.toContain('<loc>https://external.com/landing</loc>')
    expect(xml).not.toContain('https://example.com/https://external.com/landing')
    expect(xml).not.toContain('Invalid Date')
    expect(xml).not.toContain('<lastmod>undefined</lastmod>')
    expect(xml).not.toContain('1970-01-01')

    writeSpy.mockRestore()
  })

  it('uses the shared sitemap policy for dates and published status', () => {
    const writeSpy = jest.spyOn(fs, 'writeFileSync').mockImplementation(() => {})

    generateSitemapXml({
      NOTION_CONFIG: {
        LINK: 'https://example.com'
      },
      allPages: [
        {
          type: 'Post',
          status: 'Published',
          slug: 'edited',
          lastEditedDate: '2026-05-10T00:00:00.000Z',
          publishDate: new Date('2026-05-01T00:00:00.000Z').getTime()
        },
        {
          type: 'Post',
          status: 'Published',
          slug: 'published-date',
          lastEditedDate: null,
          publishDate: new Date('2026-05-02T00:00:00.000Z').getTime()
        },
        {
          type: 'Post',
          status: 'Published',
          slug: 'notion-date',
          lastEditedDate: null,
          publishDate: null,
          date: { start_date: '2026-05-03' }
        },
        {
          type: 'Post',
          status: 'Published',
          slug: 'no-date',
          lastEditedDate: null,
          publishDate: null,
          date: { start_date: '' }
        },
        { type: 'Post', status: 'Invisible', slug: 'hidden' },
        { type: 'Menu', status: 'Published', slug: 'menu' },
        { type: 'SubMenu', status: 'Published', slug: 'sub-menu' },
        { type: 'Post', status: 'Published', slug: '#' }
      ]
    })

    const xml = writeSpy.mock.calls[0][1]

    expect(xml).toContain(
      '<loc>https://example.com/edited</loc>\n    <lastmod>2026-05-10</lastmod>'
    )
    expect(xml).toContain(
      '<loc>https://example.com/published-date</loc>\n    <lastmod>2026-05-02</lastmod>'
    )
    expect(xml).toContain(
      '<loc>https://example.com/notion-date</loc>\n    <lastmod>2026-05-03</lastmod>'
    )
    expect(xml).toContain('<loc>https://example.com/no-date</loc>')
    expect(xml).not.toContain('https://example.com/hidden</loc>')
    expect(xml).not.toContain('https://example.com/menu</loc>')
    expect(xml).not.toContain('https://example.com/sub-menu</loc>')
    expect(xml).not.toContain('https://example.com/#</loc>')

    // 静态发现页与无有效日期的文章不再写构建当天
    expect(xml).toContain(
      '<loc>https://example.com</loc>\n    <changefreq>daily</changefreq>'
    )
    expect(xml).toContain(
      '<loc>https://example.com/no-date</loc>\n    <changefreq>daily</changefreq>'
    )
    expect(xml).not.toContain('1970-01-01')

    writeSpy.mockRestore()
  })

  it('escapes XML-sensitive characters in URLs', () => {
    const writeSpy = jest.spyOn(fs, 'writeFileSync').mockImplementation(() => {})

    generateSitemapXml({
      NOTION_CONFIG: {
        LINK: 'https://example.com'
      },
      allPages: [
        {
          type: 'Post',
          status: 'Published',
          slug: 'query?x=1&y=2',
          publishDate: new Date('2026-05-02T00:00:00.000Z').getTime()
        }
      ]
    })

    const xml = writeSpy.mock.calls[0][1]
    expect(xml).toContain(
      '<loc>https://example.com/query?x=1&amp;y=2</loc>'
    )

    writeSpy.mockRestore()
  })
})
