import {
  buildFooterLinks,
  buildRailGroups,
  isActiveHref,
  sanitizeHref
} from './navData'

const locale = {
  NAV: { INDEX: 'Home', ARCHIVE: 'Archive', SEARCH: 'Search', NAVIGATOR: 'Navigation' },
  COMMON: { CATEGORY: 'Categories', TAGS: 'Tags', LATEST_POSTS: 'Latest' }
}

const config = {
  LINEAR_DOCS_NAV_CATEGORIES: true,
  LINEAR_DOCS_NAV_LATEST: 2,
  LINEAR_DOCS_NAV_TAGS: true,
  LINEAR_DOCS_NAV_TAGS_COUNT: 2
}

describe('linear-docs navData', () => {
  it('builds default first-level navigation from real routes only', () => {
    const groups = buildRailGroups({
      locale,
      customMenu: [],
      customNav: [],
      useCustomMenu: false,
      categoryOptions: [],
      tagOptions: [],
      latestPosts: [],
      config
    })
    const navGroup = groups.find(g => g.key === 'menu-default')
    expect(navGroup).toBeTruthy()
    const hrefs = navGroup.rows.map(r => r.href)
    expect(hrefs).toEqual(['/', '/archive', '/category', '/tag'])
  })

  it('turns a Notion menu with submenus into a labelled parent group', () => {
    const groups = buildRailGroups({
      locale,
      customMenu: [
        {
          id: 'm1',
          type: 'Menu',
          name: 'Guide',
          href: '/guide',
          show: true,
          subMenus: [
            { type: 'SubMenu', title: 'Install', href: '/guide/install', show: true },
            { type: 'SubMenu', title: 'Usage', href: '/guide/usage', show: true }
          ]
        }
      ],
      customNav: [],
      useCustomMenu: true,
      categoryOptions: [],
      tagOptions: [],
      latestPosts: [],
      config
    })
    const guide = groups.find(g => g.label === 'Guide')
    expect(guide).toBeTruthy()
    expect(guide.labelHref).toBe('/guide')
    expect(guide.rows.map(r => r.href)).toEqual([
      '/guide/install',
      '/guide/usage'
    ])
  })

  it('uses latest posts and taxonomy options, keeping only real hrefs', () => {
    const groups = buildRailGroups({
      locale,
      customMenu: [],
      customNav: [],
      useCustomMenu: false,
      categoryOptions: [{ name: 'Notes', count: 3 }],
      tagOptions: [
        { name: 'ts', count: 1 },
        { name: 'css', count: 5 },
        { name: 'react', count: 2 }
      ],
      latestPosts: [
        { id: 'a', title: 'First', slug: 'first' },
        { id: 'b', title: 'NoSlug' },
        { id: 'c', title: 'Third', href: '/third' }
      ],
      config
    })
    const latest = groups.find(g => g.key === 'latest')
    expect(latest.rows.map(r => r.href)).toEqual(['/first', '/third'])

    const cats = groups.find(g => g.key === 'categories')
    expect(cats.rows[0].href).toBe('/category/Notes')

    const tags = groups.find(g => g.key === 'tags')
    // most used first, capped at 2
    expect(tags.rows.map(r => r.href)).toEqual(['/tag/css', '/tag/react'])
  })

  it('builds footer links from existing routes', () => {
    const links = buildFooterLinks({ locale, config: {} })
    expect(links.map(l => l.href)).toEqual(['/', '/archive', '/category', '/tag'])
  })

  it('matches aria-current for nested real routes', () => {
    expect(isActiveHref('/', '/')).toBe(true)
    expect(isActiveHref('/', '/archive')).toBe(false)
    expect(isActiveHref('/category', '/category/Notes')).toBe(true)
    expect(isActiveHref('/tag/css', '/tag/css/')).toBe(true)
    expect(isActiveHref('/archive', '/archive?x=1')).toBe(true)
    expect(isActiveHref('/tag/css', '/tag/ts')).toBe(false)
  })

  describe('sanitizeHref — security boundary', () => {
    it('rejects dangerous schemes from auditor reproduction', () => {
      ;[
        'javascript:alert(1)',
        'JavaScript:alert(1)',
        ' javascript:alert(1)',
        'data:text/html,<script>alert(1)</script>',
        'data:,hello',
        'vbscript:msgbox(1)',
        'javascript:alert(1) ',
        'JaVaScRiPt:%61lert(1)'
      ].forEach(v => expect(sanitizeHref(v)).toBe(null))
    })

    it('rejects protocol-relative and malformed hrefs', () => {
      ;['//evil.com', '/\\evil.com', '\\\\evil.com', 'foo/bar', '', '   '].forEach(
        v => expect(sanitizeHref(v)).toBe(null)
      )
      expect(sanitizeHref(null)).toBe(null)
      expect(sanitizeHref(undefined)).toBe(null)
      expect(sanitizeHref(123)).toBe(null)
    })

    it('rejects leading/trailing whitespace instead of trimming-and-accepting', () => {
      ;[
        ' /guide',
        '/guide ',
        '\t/guide',
        '/guide\n',
        '/archive?x=1#y ',
        ' javascript:alert(1)',
        'javascript:alert(1) ',
        '\n/guide',
        '/guide\t?x=1'
      ].forEach(v => expect(sanitizeHref(v)).toBe(null))
      // Interior percent-encoded whitespace on a real segment still passes.
      expect(sanitizeHref('/foo%20bar')).toBe('/foo%20bar')
    })

    it('rejects path traversal including percent-encoded forms', () => {
      ;[
        '../evil',
        '../..',
        '/a/../b',
        '/%2e%2e/evil',
        '/a/%2E%2E/b',
        '/%2e%2e%2fevil',
        '/a/%252e%252e/b',
        '/a/.',
        '/a\\..\\b'
      ].forEach(v => expect(sanitizeHref(v)).toBe(null))
    })

    it('rejects arbitrarily deep nested percent-encoded traversal (1/2/3/8 layers)', () => {
      // Build a payload whose dots+slashes are percent-encoded `layers` deep.
      const nest = (layers, dot, slash) => {
        let dots = dot
        let slashes = slash
        for (let i = 1; i < layers; i++) {
          dots = dots.replace(/%/g, '%25')
          slashes = slashes.replace(/%/g, '%25')
        }
        return `/${slashes}${dots}${slashes}evil`
      }
      ;[1, 2, 3, 8, 12, 32, 64].forEach(layers => {
        // 1: %2e%2e/%2f ... 2: %252e%252e/%252f ...
        expect(sanitizeHref(nest(layers, '%2e%2e', '%2f'))).toBe(null)
      })
      // Deep nesting with an invalid `%` tail still fails closed.
      expect(sanitizeHref('/' + '%25'.repeat(200) + '2e')).toBe(null)
    })

    it('rejects mixed encoded dot/slash/backslash traversal combinations', () => {
      ;[
        '/a/%2e/..',
        '/a/%2e%2f..',
        '/a/..%2fb',
        '/a%2f..%2fb',
        '/%2e%2e%5cevil',
        '/a/%252e%252e%255cevil',
        '/a/%2e/b',
        '/%2e%5c..%5c',
        '/guide/%2e%2e%2f%2e%2e%2fevil'
      ].forEach(v => expect(sanitizeHref(v)).toBe(null))
    })

    it('preserves safe percent-encoded Unicode taxonomy paths', () => {
      ;[
        '/category/%E6%A0%87%E7%AD%BE',
        '/tag/%E5%89%8D%E7%AB%AF',
        '/guide/%E4%B8%AD%E6%96%87/%E7%AB%A0%E8%8A%82',
        '/category/%E6%A0%87%E7%AD%BE?sort=asc#top'
      ].forEach(v => expect(sanitizeHref(v)).toBe(v))
    })

    it('keeps ordinary traversal-free query/hash with dots unchanged', () => {
      expect(sanitizeHref('/archive?file=a.b&path=../x')).toBe(
        '/archive?file=a.b&path=../x'
      )
      expect(sanitizeHref('/search?q=a%2Fb')).toBe('/search?q=a%2Fb')
      expect(sanitizeHref('/archive?v=1.2.3#sec.one')).toBe(
        '/archive?v=1.2.3#sec.one'
      )
    })

    it('rejects control characters and zero-width obfuscation', () => {
      expect(sanitizeHref('/\u0000/x')).toBe(null)
      expect(sanitizeHref('/a/\u200b..')).toBe(null)
      expect(sanitizeHref('java\u0000script:alert(1)')).toBe(null)
    })

    it('rejects percent-encoded control / zero-width / bidi / format chars', () => {
      // Decoded-layer check: the source string carries no raw UNSAFE char, only
      // a UTF-8 `%XX` run, so this exercises the canonicalizePath re-check.
      ;[
        '/%E2%80%8B', // U+200B zero-width space (auditor repro)
        '/%E2%80%8C', // U+200C ZWNJ
        '/%E2%80%8D', // U+200D ZWJ
        '/%E2%80%8E', // U+200E LRM
        '/%E2%80%8F', // U+200F RLM
        '/%E2%80%AE', // U+202E right-to-left override (bidi)
        '/%E2%80%AD', // U+202D left-to-right override (bidi)
        '/%25E2%2580%258B', // double-encoded U+200B (only visible after 2 layers)
        '/%EF%BB%BF', // U+FEFF zero-width no-break space (BOM)
        '/%E2%81%A0', // U+2060 word joiner
        '/%00x', // C0 NUL
        '/%1F', // C0 unit separator
        '/%7F', // DEL
        '/%E2%80%8B%2e%2e/evil' // encoded ZWSP smuggled before traversal
      ].forEach(v => expect(sanitizeHref(v)).toBe(null))
    })

    it('fails closed when encoding depth exceeds the decode-pass bound', () => {
      // Bounded work, not unlimited-depth normalization: a payload whose
      // zero-width space never resolves within MAX_DECODE_PASSES (16) is
      // rejected by the existing fail-closed cap rather than normalized.
      const deep =
        '/' +
        '%25'.repeat(18) + 'E2' +
        '%25'.repeat(18) + '80' +
        '%25'.repeat(18) + '8B'
      expect(sanitizeHref(deep)).toBe(null)
    })

    it('rejects supplementary Unicode (emoji) before encoded structural chars', () => {
      // Root cause: a surrogate pair decoded from a 4-byte UTF-8 `%XX` run is
      // 2 UTF-16 units, so the decoded index must advance by 2 while the source
      // index skips the full 12-char run. Advancing by 1 desynced the walk and
      // let the *following* encoded structural char slip through unchecked.
      ;[
        '/%F0%9F%98%80%2fabc', // 😀 + `%2f` (auditor repro)
        '/%F0%9F%98%80%2e%2e/x', // 😀 + `%2e%2e` (auditor repro)
        '/%F0%9F%98%80%5cx', // 😀 + `%5c` backslash
        '/%F0%9F%98%80%3f', // 😀 + `%3f` question mark
        '/%F0%9F%98%80%23', // 😀 + `%23` hash
        '/%F0%9F%98%80%3a', // 😀 + `%3a` colon
        '/%F0%9F%98%80%40', // 😀 + `%40` at-sign
        '/%F0%9F%98%80%F0%9F%98%81%2f', // two emoji then `%2f`
        '/%F0%9F%9A%80%2f%2e%2e', // 🚀 + `%2f` + `%2e%2e`
        '/%F0%9F%98%80%252f', // 😀 + double-encoded `/`
        '/%F0%9F%98%80%252e%252e' // 😀 + double-encoded `..`
      ].forEach(v => expect(sanitizeHref(v)).toBe(null))
    })

    it('rejects multi-byte CJK before encoded structural chars', () => {
      ;[
        '/%E6%A0%87%E7%AD%BE%2f..', // 标签 + encoded `/`
        '/%E4%B8%AD%E6%96%87%2e%2e', // 中文 + encoded `..`
        '/%E4%B8%AD%E6%96%87%3f' // 中文 + encoded `?`
      ].forEach(v => expect(sanitizeHref(v)).toBe(null))
    })

    it('preserves safe emoji and Chinese paths with no structural suffix', () => {
      ;[
        '/%F0%9F%98%80', // 😀 only
        '/%F0%9F%98%80/abc', // 😀 + literal slash
        '/%F0%9F%98%80%F0%9F%98%81', // two emoji
        '/%F0%9F%98%80%20x', // 😀 + encoded space (non-structural)
        '/😀/abc/中文', // literal emoji + literal Chinese
        '/%E6%A0%87%E7%AD%BE?sort=asc#top' // encoded Chinese + query/hash
      ].forEach(v => expect(sanitizeHref(v)).toBe(v))
    })

    it('accepts valid same-origin paths, queries and hashes', () => {
      expect(sanitizeHref('/guide/install')).toBe('/guide/install')
      expect(sanitizeHref('/')).toBe('/')
      expect(sanitizeHref('/category/%E6%A0%87%E7%AD%BE')).toBe(
        '/category/%E6%A0%87%E7%AD%BE'
      )
      expect(sanitizeHref('/archive?x=1#y')).toBe('/archive?x=1#y')
      expect(sanitizeHref('/foo%20bar')).toBe('/foo%20bar')
    })

    it('accepts explicit http/https external links only', () => {
      expect(sanitizeHref('https://good.example/path')).toBe(
        'https://good.example/path'
      )
      expect(sanitizeHref('http://good.example')).toBe('http://good.example')
      // scheme-relative `//host` is NOT an explicit external link
      expect(sanitizeHref('//good.example/path')).toBe(null)
      // external rejected when allowExternal is off
      expect(
        sanitizeHref('https://good.example', { allowExternal: false })
      ).toBe(null)
    })

    it('drops unsafe custom menu hrefs but keeps real ones (keeps safe submenu)', () => {
      const groups = buildRailGroups({
        locale,
        customMenu: [
          { id: 'bad', name: 'Bad', href: 'javascript:alert(1)', show: true },
          {
            id: 'm1',
            name: 'Guide',
            href: '/guide',
            show: true,
            subMenus: [
              { title: 'Install', href: '/guide/install', show: true },
              { title: 'Evil', href: '../evil', show: true },
              { title: 'Js', href: 'javascript:alert(1)', show: true }
            ]
          }
        ],
        customNav: [],
        useCustomMenu: true,
        categoryOptions: [],
        tagOptions: [],
        latestPosts: [],
        config
      })
      const guide = groups.find(g => g.label === 'Guide')
      expect(guide.labelHref).toBe('/guide')
      expect(guide.rows.map(r => r.href)).toEqual(['/guide/install'])
      // the dangerous single must not appear anywhere
      const allHrefs = groups.flatMap(g => [
        g.labelHref,
        ...g.rows.map(r => r.href)
      ])
      expect(allHrefs.includes('javascript:alert(1)')).toBe(false)
    })

    it('validates latestPosts hrefs (not only toRow)', () => {
      const groups = buildRailGroups({
        locale,
        customMenu: [],
        customNav: [],
        useCustomMenu: false,
        categoryOptions: [],
        tagOptions: [],
        latestPosts: [
          { title: 'Js', href: 'javascript:alert(1)' },
          { title: 'Rel', href: '//evil.com' },
          { title: 'Trav', slug: '../evil' },
          { title: 'Enc', slug: '%2e%2e/evil' },
          { title: 'Good', slug: 'first' }
        ],
        config
      })
      const latest = groups.find(g => g.key === 'latest')
      expect(latest.rows.map(r => r.href)).toEqual(['/first'])
    })

    it('drops percent-encoded format chars through customMenu and latestPosts', () => {
      const groups = buildRailGroups({
        locale,
        customMenu: [
          {
            id: 'm1',
            name: 'Guide',
            href: '/guide',
            show: true,
            subMenus: [
              { title: 'Good', href: '/guide/install', show: true },
              { title: 'Zw', href: '/guide/%E2%80%8Bx', show: true },
              { title: 'Bidi', href: '/guide/%E2%80%AE', show: true },
              { title: 'Del', href: '/guide/%7F', show: true }
            ]
          }
        ],
        customNav: [],
        useCustomMenu: true,
        categoryOptions: [],
        tagOptions: [],
        latestPosts: [
          { title: 'Zw', href: '/post/%E2%80%8By' },
          { title: 'Bidi', slug: 'post/%E2%80%AE' },
          { title: 'Hi', href: '/%E4%B8%AD%E6%96%87/post' }
        ],
        config
      })
      const guide = groups.find(g => g.label === 'Guide')
      expect(guide.rows.map(r => r.href)).toEqual(['/guide/install'])
      const latest = groups.find(g => g.key === 'latest')
      // encoded ZWSP and bidi dropped; safe encoded Chinese kept verbatim
      expect(latest.rows.map(r => r.href)).toEqual(['/%E4%B8%AD%E6%96%87/post'])
    })

    it('drops traversal names from encoded taxonomy routes', () => {
      const groups = buildRailGroups({
        locale,
        customMenu: [],
        customNav: [],
        useCustomMenu: false,
        categoryOptions: [{ name: '..' }, { name: 'Notes', count: 1 }],
        tagOptions: [{ name: '..', count: 9 }, { name: 'ts', count: 1 }],
        latestPosts: [],
        config
      })
      const cats = groups.find(g => g.key === 'categories')
      expect(cats.rows.map(r => r.href)).toEqual(['/category/Notes'])
      const tags = groups.find(g => g.key === 'tags')
      expect(tags.rows.map(r => r.href)).toEqual(['/tag/ts'])
    })
  })
})
