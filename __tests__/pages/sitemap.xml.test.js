import BLOG from '@/blog.config'
import { fetchGlobalAllData } from '@/lib/db/SiteDataApi'
import { getServerSideProps } from '@/pages/sitemap.xml'
import { getServerSideSitemap } from 'next-sitemap'

jest.mock('@/blog.config', () => ({
  __esModule: true,
  default: {
    NOTION_PAGE_ID: 'site-zh,site-en',
    NOTION_PROPERTY_NAME: { status_publish: 'Published' }
  }
}))

jest.mock('@/lib/db/SiteDataApi', () => ({
  fetchGlobalAllData: jest.fn()
}))

jest.mock('@/lib/utils/pageId', () => ({
  extractLangId: id => id,
  extractLangPrefix: id => (id === 'site-en' ? 'en' : '')
}))

jest.mock('next-sitemap', () => ({
  getServerSideSitemap: jest.fn(() => ({ props: {} }))
}))

describe('/sitemap.xml', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    BLOG.NOTION_PAGE_ID = 'site-zh,site-en'
    fetchGlobalAllData.mockImplementation(({ pageId }) =>
      Promise.resolve({
        NOTION_CONFIG: { LINK: 'https://example.com/' },
        siteInfo: { link: 'https://example.com/' },
        allPages: [
          {
            type: 'Post',
            status: 'Published',
            slug: 'post/hello',
            lastEditedDate: '2026-03-10T00:00:00.000Z'
          },
          {
            type: 'Page',
            status: 'Published',
            slug: 'about',
            publishDate: new Date('2026-03-01T00:00:00.000Z').getTime()
          },
          {
            type: 'Post',
            status: 'Published',
            slug: 'query?x=1&y=2',
            date: { start_date: '2026-03-02' }
          },
          { type: 'Post', status: 'Invisible', slug: 'hidden' },
          { type: 'Menu', status: 'Published', slug: 'menu' },
          { type: 'SubMenu', status: 'Published', slug: 'sub-menu' },
          { type: 'Post', status: 'Published', slug: 'https://external.com/x' },
          { type: 'Post', status: 'Published', slug: '#' }
        ]
      })
    )
  })

  it('returns only discovery pages and published in-site posts for every locale', async () => {
    const ctx = { res: { setHeader: jest.fn() } }

    await getServerSideProps(ctx)

    expect(fetchGlobalAllData).toHaveBeenCalledTimes(2)
    expect(ctx.res.setHeader).toHaveBeenCalledWith(
      'Cache-Control',
      'public, max-age=3600, stale-while-revalidate=59'
    )
    expect(getServerSideSitemap).toHaveBeenCalledTimes(1)

    const fields = getServerSideSitemap.mock.calls[0][1]
    const locs = fields.map(field => field.loc)

    expect(locs).toEqual([
      'https://example.com',
      'https://example.com/archive',
      'https://example.com/category',
      'https://example.com/tag',
      'https://example.com/tools',
      'https://example.com/post/hello',
      'https://example.com/about',
      'https://example.com/query?x=1&amp;y=2',
      'https://example.com/en',
      'https://example.com/en/archive',
      'https://example.com/en/category',
      'https://example.com/en/tag',
      'https://example.com/en/tools',
      'https://example.com/en/post/hello',
      'https://example.com/en/about',
      'https://example.com/en/query?x=1&amp;y=2'
    ])

    expect(locs.some(loc => loc.includes('search'))).toBe(false)
    expect(locs.some(loc => loc.includes('rss'))).toBe(false)
    expect(locs.some(loc => loc.includes('hidden'))).toBe(false)
    expect(locs.some(loc => loc.includes('menu'))).toBe(false)
    expect(locs.some(loc => loc.includes('external.com'))).toBe(false)

    expect(fields[0]).toEqual({
      loc: 'https://example.com',
      changefreq: 'daily',
      priority: '0.7'
    })
    expect(fields[4]).toMatchObject({
      loc: 'https://example.com/post/hello',
      lastmod: '2026-03-10'
    })
    expect(fields[5]).toMatchObject({
      loc: 'https://example.com/about',
      lastmod: '2026-03-01'
    })
    expect(fields[6]).toMatchObject({
      loc: 'https://example.com/query?x=1&amp;y=2',
      lastmod: '2026-03-02'
    })
  })

  it('merges equivalent URLs across sites and keeps the latest lastmod', async () => {
    BLOG.NOTION_PAGE_ID = 'site-a,site-b'
    fetchGlobalAllData.mockImplementation(({ pageId }) =>
      Promise.resolve(
        pageId === 'site-a'
          ? {
              NOTION_CONFIG: { LINK: 'https://example.com/' },
              siteInfo: { link: 'https://example.com/' },
              allPages: [
                {
                  type: 'Post',
                  status: 'Published',
                  slug: 'post/shared',
                  lastEditedDate: '2026-01-01T00:00:00.000Z'
                },
                {
                  type: 'Post',
                  status: 'Published',
                  slug: 'only-a',
                  lastEditedDate: '2026-01-02T00:00:00.000Z'
                }
              ]
            }
          : {
              NOTION_CONFIG: { LINK: 'HTTPS://EXAMPLE.COM:443/' },
              siteInfo: { link: 'HTTPS://EXAMPLE.COM:443/' },
              allPages: [
                {
                  type: 'Post',
                  status: 'Published',
                  slug: 'post/shared',
                  lastEditedDate: '2026-02-01T00:00:00.000Z'
                },
                {
                  type: 'Post',
                  status: 'Published',
                  slug: 'only-b',
                  lastEditedDate: '2026-02-02T00:00:00.000Z'
                }
              ]
            }
      )
    )

    const ctx = { res: { setHeader: jest.fn() } }
    await getServerSideProps(ctx)

    const fields = getServerSideSitemap.mock.calls[0][1]
    expect(fields.map(field => field.loc)).toEqual([
      'https://example.com',
      'https://example.com/archive',
      'https://example.com/category',
      'https://example.com/tag',
      'https://example.com/tools',
      'HTTPS://EXAMPLE.COM:443/post/shared',
      'https://example.com/only-a',
      'HTTPS://EXAMPLE.COM:443/only-b'
    ])
    expect(fields[5]).toMatchObject({
      loc: 'HTTPS://EXAMPLE.COM:443/post/shared',
      lastmod: '2026-02-01'
    })
  })
})
