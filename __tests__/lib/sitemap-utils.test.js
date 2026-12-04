import {
  buildLocaleSitemapFields,
  buildSitemapLoc,
  buildSitemapPostEntry,
  createSiteUrl,
  dedupeSitemapFields,
  escapeSitemapFields,
  escapeSitemapXml,
  isSitemapEligiblePage,
  normalizeSitemapBaseUrl,
  normalizeSitemapLocale,
  normalizeSiteUrl,
  resolveSitemapLastmod,
  toSitemapDateString,
  toSitemapDateStringStrict
} from '@/lib/sitemap-utils'

describe('sitemap-utils', () => {
  describe('normalizeSitemapBaseUrl', () => {
    it('trims and removes trailing slashes', () => {
      expect(normalizeSitemapBaseUrl(' https://example.com/// ')).toBe(
        'https://example.com'
      )
    })

    it('returns empty string for non-string values', () => {
      expect(normalizeSitemapBaseUrl(null)).toBe('')
      expect(normalizeSitemapBaseUrl(undefined)).toBe('')
    })
  })

  describe('normalizeSiteUrl', () => {
    it('shares the same base URL normalization for non-sitemap callers', () => {
      expect(normalizeSiteUrl(' https://example.com/// ')).toBe(
        'https://example.com'
      )
    })
  })

  describe('normalizeSitemapLocale', () => {
    it('normalizes locale prefix with leading slash', () => {
      expect(normalizeSitemapLocale('zh')).toBe('/zh')
      expect(normalizeSitemapLocale('/en')).toBe('/en')
    })

    it('returns empty string for empty values', () => {
      expect(normalizeSitemapLocale('')).toBe('')
      expect(normalizeSitemapLocale(null)).toBe('')
    })
  })

  describe('buildSitemapLoc', () => {
    const baseUrl = 'https://example.com'

    it('builds locale home URL when slug is empty', () => {
      expect(
        buildSitemapLoc({
          baseUrl,
          locale: 'zh'
        })
      ).toBe('https://example.com/zh')
    })

    it('builds URL for relative slug', () => {
      expect(
        buildSitemapLoc({
          baseUrl,
          locale: 'zh',
          slug: '/post/hello'
        })
      ).toBe('https://example.com/zh/post/hello')
    })

    it('returns null for external absolute URL', () => {
      expect(
        buildSitemapLoc({
          baseUrl,
          slug: 'https://external.com/page'
        })
      ).toBeNull()
    })

    it('keeps absolute URL when it points to the same host', () => {
      expect(
        buildSitemapLoc({
          baseUrl,
          slug: 'https://example.com/path/to/page'
        })
      ).toBe('https://example.com/path/to/page')
    })

    it('returns null for invalid absolute URL', () => {
      expect(
        buildSitemapLoc({
          baseUrl,
          slug: 'https://'
        })
      ).toBeNull()
    })
  })

  describe('createSiteUrl', () => {
    const baseUrl = 'https://example.com'

    it('builds a site URL with exactly one slash', () => {
      expect(createSiteUrl(`${baseUrl}/`, '/post/hello')).toBe(
        'https://example.com/post/hello'
      )
    })

    it('returns the normalized site URL when slug is empty', () => {
      expect(createSiteUrl(`${baseUrl}/`, '')).toBe('https://example.com')
    })

    it('returns null for anchor-only slugs', () => {
      expect(createSiteUrl(baseUrl, '#')).toBeNull()
    })

    it('keeps same-host absolute URLs', () => {
      expect(createSiteUrl(baseUrl, 'https://example.com/about')).toBe(
        'https://example.com/about'
      )
    })

    it('drops cross-host absolute URLs', () => {
      expect(createSiteUrl(baseUrl, 'https://external.com/about')).toBeNull()
    })
  })

  describe('toSitemapDateString', () => {
    it('formats valid date to YYYY-MM-DD', () => {
      expect(toSitemapDateString('2026-02-21T12:34:56.000Z')).toBe(
        '2026-02-21'
      )
    })

    it('falls back when date is invalid', () => {
      expect(toSitemapDateString('not-a-date', '2026-01-01')).toBe(
        '2026-01-01'
      )
    })
  })

  describe('toSitemapDateStringStrict', () => {
    it('returns null instead of 1970 or today for missing and invalid values', () => {
      expect(toSitemapDateStringStrict(null)).toBeNull()
      expect(toSitemapDateStringStrict(undefined)).toBeNull()
      expect(toSitemapDateStringStrict('')).toBeNull()
      expect(toSitemapDateStringStrict('not-a-date')).toBeNull()
      expect(toSitemapDateStringStrict(Number.NaN)).toBeNull()
      expect(toSitemapDateStringStrict(0)).toBeNull()
      expect(toSitemapDateStringStrict(new Date('invalid'))).toBeNull()
    })

    it('formats Date objects, ISO strings and timestamps', () => {
      expect(toSitemapDateStringStrict(new Date('2026-02-21T00:00:00.000Z'))).toBe(
        '2026-02-21'
      )
      expect(toSitemapDateStringStrict('2026-02-22T01:02:03.000Z')).toBe(
        '2026-02-22'
      )
      expect(
        toSitemapDateStringStrict(
          new Date('2026-02-23T00:00:00.000Z').getTime()
        )
      ).toBe('2026-02-23')
    })
  })

  describe('resolveSitemapLastmod', () => {
    it('prefers a valid lastEditedDate over publishDate and date.start_date', () => {
      expect(
        resolveSitemapLastmod({
          lastEditedDate: '2026-03-10T00:00:00.000Z',
          publishDate: new Date('2026-03-01T00:00:00.000Z').getTime(),
          date: { start_date: '2026-02-01' }
        })
      ).toBe('2026-03-10')
    })

    it('falls back to publishDate when lastEditedDate is missing or invalid', () => {
      expect(
        resolveSitemapLastmod({
          lastEditedDate: null,
          publishDate: new Date('2026-03-01T00:00:00.000Z').getTime()
        })
      ).toBe('2026-03-01')
      expect(
        resolveSitemapLastmod({
          lastEditedDate: 'invalid',
          publishDate: new Date('2026-03-02T00:00:00.000Z').getTime()
        })
      ).toBe('2026-03-02')
    })

    it('falls back to date.start_date and omits lastmod when nothing is valid', () => {
      expect(
        resolveSitemapLastmod({
          lastEditedDate: null,
          publishDate: null,
          date: { start_date: '2026-04-05' }
        })
      ).toBe('2026-04-05')
      expect(
        resolveSitemapLastmod({
          lastEditedDate: null,
          publishDate: null,
          date: { start_date: '' }
        })
      ).toBeUndefined()
      expect(resolveSitemapLastmod({})).toBeUndefined()
    })
  })

  describe('isSitemapEligiblePage', () => {
    it('accepts only published Post/Page with an in-site slug', () => {
      expect(
        isSitemapEligiblePage({ type: 'Post', status: 'Published', slug: 'a' })
      ).toBe(true)
      expect(
        isSitemapEligiblePage({ type: 'Page', status: 'Published', slug: 'about' })
      ).toBe(true)
      expect(
        isSitemapEligiblePage({ type: 'Post', status: 'Invisible', slug: 'a' })
      ).toBe(false)
      expect(
        isSitemapEligiblePage({ type: 'Menu', status: 'Published', slug: 'a' })
      ).toBe(false)
      expect(
        isSitemapEligiblePage({ type: 'SubMenu', status: 'Published', slug: 'a' })
      ).toBe(false)
      expect(
        isSitemapEligiblePage({ type: 'Post', status: 'Published', slug: '#' })
      ).toBe(false)
      expect(
        isSitemapEligiblePage({ type: 'Post', status: 'Published', slug: '#anchor' })
      ).toBe(false)
      expect(
        isSitemapEligiblePage({ type: 'Post', status: 'Published', slug: '   ' })
      ).toBe(false)
      expect(
        isSitemapEligiblePage({ type: 'Post', status: 'Published' })
      ).toBe(false)
    })
  })

  describe('buildSitemapPostEntry', () => {
    const baseUrl = 'https://example.com'

    it('omits lastmod when no valid date exists', () => {
      const entry = buildSitemapPostEntry({
        baseUrl,
        post: {
          type: 'Post',
          status: 'Published',
          slug: 'no-date',
          lastEditedDate: null,
          publishDate: NaN
        }
      })

      expect(entry).toEqual({
        loc: 'https://example.com/no-date',
        changefreq: 'daily'
      })
      expect(entry).not.toHaveProperty('lastmod')
    })

    it('drops external, anchor, draft and menu entries', () => {
      const posts = [
        { type: 'Post', status: 'Published', slug: 'https://external.com/a' },
        { type: 'Post', status: 'Published', slug: '#' },
        { type: 'Post', status: 'Invisible', slug: 'hidden' },
        { type: 'Menu', status: 'Published', slug: 'menu' }
      ]

      posts.forEach(post => {
        expect(buildSitemapPostEntry({ baseUrl, post })).toBeNull()
      })
    })
  })

  describe('buildLocaleSitemapFields', () => {
    it('contains the static discovery pages (including /tools) plus published posts', () => {
      const fields = buildLocaleSitemapFields({
        baseUrl: 'https://example.com/blog/',
        locale: 'zh',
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
          { type: 'Post', status: 'Invisible', slug: 'draft' },
          { type: 'Menu', status: 'Published', slug: 'menu' },
          { type: 'Post', status: 'Published', slug: 'https://external.com/x' }
        ]
      })

      expect(fields.map(field => field.loc)).toEqual([
        'https://example.com/blog/zh',
        'https://example.com/blog/zh/archive',
        'https://example.com/blog/zh/category',
        'https://example.com/blog/zh/tag',
        'https://example.com/blog/zh/tools',
        'https://example.com/blog/zh/post/hello',
        'https://example.com/blog/zh/about'
      ])
      expect(fields.some(field => field.loc.includes('search'))).toBe(false)
      expect(fields.some(field => field.loc.includes('rss'))).toBe(false)
      expect(fields[0]).not.toHaveProperty('lastmod')
      expect(fields[5].lastmod).toBe('2026-03-10')
      expect(fields[6].lastmod).toBe('2026-03-01')
    })
  })

  describe('dedupeSitemapFields', () => {
    it('keeps one entry per loc and prefers the newer lastmod', () => {
      const fields = dedupeSitemapFields([
        { loc: 'https://example.com/a', lastmod: '2026-01-01' },
        { loc: 'https://example.com/a', lastmod: '2026-02-01' },
        { loc: 'https://example.com/b' },
        { loc: 'https://example.com/b' }
      ])

      expect(fields).toEqual([
        { loc: 'https://example.com/a', lastmod: '2026-02-01' },
        { loc: 'https://example.com/b' }
      ])
    })

    it('merges URLs that differ only in host case or default port', () => {
      const fields = dedupeSitemapFields([
        { loc: 'https://example.com/a', lastmod: '2026-01-01' },
        { loc: 'https://EXAMPLE.com:443/a', lastmod: '2026-02-01' },
        { loc: 'HTTPS://Example.COM/a' }
      ])

      expect(fields).toEqual([
        { loc: 'https://EXAMPLE.com:443/a', lastmod: '2026-02-01' }
      ])
    })

    it('keeps www and apex hosts as separate entries', () => {
      const fields = dedupeSitemapFields([
        { loc: 'https://www.example.com/a' },
        { loc: 'https://example.com/a' }
      ])

      expect(fields.map(field => field.loc)).toEqual([
        'https://www.example.com/a',
        'https://example.com/a'
      ])
    })

    it('does not let a missing lastmod replace an existing date', () => {
      const fields = dedupeSitemapFields([
        { loc: 'https://example.com/c', lastmod: '2026-01-01' },
        { loc: 'https://example.com/c' },
        { loc: 'https://example.com/d' },
        { loc: 'https://example.com/d', lastmod: '2026-02-01' }
      ])

      expect(fields).toEqual([
        { loc: 'https://example.com/c', lastmod: '2026-01-01' },
        { loc: 'https://example.com/d', lastmod: '2026-02-01' }
      ])
    })

    it('treats a trailing slash as the same route without rewriting loc', () => {
      const fields = dedupeSitemapFields([
        { loc: 'https://example.com/a/', lastmod: '2026-01-01' },
        { loc: 'https://example.com/a', lastmod: '2026-02-01' }
      ])

      expect(fields).toEqual([
        { loc: 'https://example.com/a', lastmod: '2026-02-01' }
      ])
    })
  })

  describe('escapeSitemapXml', () => {
    it('escapes characters that would make the sitemap invalid XML', () => {
      expect(escapeSitemapXml('https://example.com/a?x=1&y=2')).toBe(
        'https://example.com/a?x=1&amp;y=2'
      )
      expect(escapeSitemapXml('<loc>"\'&')).toBe(
        '&lt;loc&gt;&quot;&apos;&amp;'
      )
    })

    it('escapes loc and keeps optional lastmod', () => {
      expect(
        escapeSitemapFields([
          { loc: 'https://example.com/a?x=1&y=2', lastmod: '2026-01-01' }
        ])
      ).toEqual([
        {
          loc: 'https://example.com/a?x=1&amp;y=2',
          lastmod: '2026-01-01'
        }
      ])
    })
  })
})
