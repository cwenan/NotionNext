/**
 * Build the grouped left-rail navigation from real NotionNext site data.
 *
 * Nothing here invents a route or a label. Every href is either:
 *  - a fixed, existing NotionNext route already declared in
 *    conf/layout-map.config.js (/, /archive, /category, /tag, /search), or
 *  - a real entry produced by the data layer: `customMenu`/`customNav` items
 *    (Notion Menu/Page rows), `categoryOptions`, `latestPosts`, `tagOptions`.
 *
 * A "group" renders a parent label row plus an indented child list (the tree
 * treatment). Groups:
 *  - Navigation : default first-level routes + Notion pages (Pages), or the
 *                 custom menu's single-level items when CUSTOM_MENU is on.
 *  - <menu name>: one group per Notion Menu that has SubMenu children.
 *  - Latest     : newest real posts.
 *  - Categories : real categoryOptions.
 *  - Tags       : real tagOptions (most used first).
 */

/**
 * Fixed dummy origin used to resolve/validate every href. It is never emitted;
 * only the origin/path of the parsed URL is inspected.
 */
const DUMMY_BASE = 'https://notionnext.invalid'

// Control chars (C0 + DEL) plus bidi/zero-width formatting chars are never
// legal in an href we emit; strip against obfuscated schemes/traversal.
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/

const SAFE_EXTERNAL_PROTOCOLS = new Set(['http:', 'https:'])

// Upper bound on the href length we are willing to canonicalize. Notion hrefs
// are short; anything past this is treated as hostile and dropped before doing
// any work, which also caps the decode loop below.
const MAX_HREF_LENGTH = 2048

// Characters whose percent-decoded form changes URL *structure* (dot segments,
// separators). If decoding a `%XX` turns into one of these, the encoding is
// ambiguous — a second decode pass (or the router) would see a real separator —
// so we fail closed. Ordinary encoded bytes (space, UTF-8 CJK taxonomy slugs,
// `+`, …) are *not* structural and pass through unchanged.
const STRUCTURAL = /[./\\?#:@%]/

// Hard caps so a hostile payload cannot burn CPU: max nesting layers we will
// decode, and the input length cap above. Both fail closed when exceeded.
const MAX_DECODE_PASSES = 16

/**
 * Inspect a path for encoded structure, layer by layer, refusing to guess.
 *
 * We never fully decode and then reason about the result — that loses the
 * distinction between a literal `/` and an encoded `%2f`. Each pass decodes one
 * layer, then re-walks it: wherever a `%XX` (or UTF-8 `%XX%YY…` run) was
 * expanded, we look at what it expanded to. If that expansion introduced a
 * structural byte (`. / \ ? # : @`), the layer is ambiguous and rejected. A `%`
 * expansion (i.e. `%25`) is the one case we *continue* decoding rather than
 * accept, because it is only representing another layer. Expansions to plain
 * text (CJK, space, `+`) advance to the next layer. A pass that changes nothing
 * means only literal characters remain and we are done.
 *
 * Bounded by MAX_DECODE_PASSES: a payload still decoding after the cap is
 * rejected. Invalid `%` sequences (decodeURIComponent throws) are rejected.
 *
 * @returns {string|null} the plain (no-encoding-left) path, or null when the
 *   encoding is ambiguous / too deep / malformed.
 */
const canonicalizePath = raw => {
  let current = raw
  for (let pass = 0; pass < MAX_HREF_LENGTH && pass < MAX_DECODE_PASSES; pass++) {
    // Decode exactly one layer. Invalid sequences throw and fail closed.
    let decoded
    try {
      decoded = decodeURIComponent(current)
    } catch {
      return null
    }
    if (decoded === current) return current // no `%XX` left: fully plain

    // Re-run the same UNSAFE_CHARS policy on the *decoded* layer. The
    // source-string check in sanitizeHref only sees the literal `%XX` text;
    // a percent-encoded control/zero-width/bidi/format char (e.g. `/%E2%80%8B`
    // for U+200B) only becomes visible once decoded, and would otherwise be
    // emitted verbatim. Legitimate encoded Unicode (CJK etc.) passes this.
    if (UNSAFE_CHARS.test(decoded)) return null

    // Attribute each decoded character back to the `%XX` run that produced it,
    // so we only judge bytes that actually came from percent encoding — literal
    // slashes/dots in the source are legitimate and must not be flagged.
    let di = 0 // index into decoded (UTF-16 units)
    let ci = 0 // index into current (source)
    let nextLayer = ''
    while (di < decoded.length) {
      if (current[ci] === '%') {
        // One decoded *code point* came from a run of `%XX` units in source.
        // Map by code point, not UTF-16 unit: a surrogate pair (emoji, etc.)
        // is 2 UTF-16 units in `decoded` but 4 UTF-8 bytes → 12 source chars,
        // so advancing `di` by 1 would desync it from `ci` and let the next
        // encoded structural char (e.g. `%2f`) slip through as a "literal".
        const cp = decoded.codePointAt(di)
        const utf16Len = cp > 0xffff ? 2 : 1
        // 1/2/3/4 UTF-8 bytes → 3/6/9/12 source chars (`%XX` each).
        const runLen = cp > 0xffff ? 12 : cp > 0x7ff ? 9 : cp > 0x7f ? 6 : 3
        const produced = String.fromCodePoint(cp)
        if (produced === '%') {
          // `%25` → `%`: just another layer; keep it as `%` for the next pass.
          nextLayer += '%'
        } else if (STRUCTURAL.test(produced)) {
          return null // encoded separator/dot: ambiguous, fail closed
        } else {
          nextLayer += produced
        }
        di += utf16Len
        ci += runLen
      } else {
        // Literal source char carried through unchanged.
        nextLayer += decoded[di]
        di += 1
        ci += 1
      }
    }
    current = nextLayer
  }
  // Still decodable after the cap: encoding depth beyond what we trust.
  return null
}

/**
 * True when a path attempts to escape upward via `.`/`..` segments, including
 * arbitrarily nested percent-encoded, mixed, and backslash-separated forms.
 */
const hasTraversal = raw => {
  if (!raw) return false
  const canonical = canonicalizePath(raw)
  if (canonical === null) return true // ambiguous -> treat as traversal/unsafe
  const normalized = canonical.replace(/\\/g, '/')
  return normalized.split('/').some(seg => seg === '..' || seg === '.')
}

/**
 * Normalise and validate any user/data-provided href or slug into a value that
 * is safe to render.
 *
 * Accepts only:
 *  - same-origin absolute-path links (`/foo/bar?x=1#y`) that contain no
 *    traversal, backslashes or control characters, or
 *  - explicit `http://` / `https://` absolute URLs (external links are
 *    explicit; scheme-relative `//host` is rejected).
 *
 * Rejects everything else (javascript:, data:, vbscript:, `//host`, bare
 * `host/path`, malformed input, traversal). Returns null when unsafe so callers
 * drop the link entirely instead of falling back to the raw value.
 *
 * @param {string} input
 * @param {{ allowExternal?: boolean }} [opts]
 * @returns {string|null}
 */
export const sanitizeHref = (input, { allowExternal = true } = {}) => {
  if (typeof input !== 'string') return null
  if (!input) return null
  // Reject leading/trailing whitespace instead of silently trimming it: accepting
  // a trimmed value would emit a different href than the one we validated as-
  // written, and a whitespace-padded scheme is a classic obfuscation trick.
  if (input !== input.trim()) return null
  if (UNSAFE_CHARS.test(input)) return null
  // Cap work before any parsing/decoding is attempted.
  if (input.length > MAX_HREF_LENGTH) return null

  const value = input
  if (!value) return null
  // Backslashes are treated as `/` by browsers: reject before parsing.
  if (value.includes('\\')) return null
  // Scheme-relative (`//host`) and smashed schemes (`/\host`) never pass.
  if (value.startsWith('//') || value.startsWith('/\\')) return null

  let url
  try {
    url = new URL(value, DUMMY_BASE)
  } catch {
    return null
  }

  // Explicit external http(s) URL.
  if (url.origin !== DUMMY_BASE) {
    if (!allowExternal) return null
    if (!SAFE_EXTERNAL_PROTOCOLS.has(url.protocol)) return null
    // Only http(s) with a real host; reject anything with embedded creds.
    if (!url.hostname) return null
    if (url.username || url.password) return null
    return value
  }

  // Same-origin: must be an absolute path (never a bare relative string).
  if (url.protocol !== 'https:') return null
  if (!value.startsWith('/')) return null
  // Inspect the path only (never the query/hash, where `.`/`..` and `%` are
  // ordinary text) for traversal, after canonicalising every encoding layer.
  const rawPath = value.split(/[?#]/)[0]
  const canonicalPath = canonicalizePath(rawPath)
  if (canonicalPath === null) return null // ambiguous / too-deeply encoded
  if (canonicalPath.startsWith('//')) return null // encoded `/%2fhost` -> `//host`
  if (hasTraversal(rawPath)) return null

  // Emit original value so query/hash/percent-encoding survive verbatim.
  return value
}

/**
 * Normalise one customMenu / customNav node into a row shape.
 * Returns null when the node has no usable href or name, or when the href is
 * not a safe same-origin path / explicit external URL.
 */
const toRow = (item, icon = 'article') => {
  if (!item) return null
  const rawHref = item.href || (item.slug ? `/${item.slug}` : null) || item.to || null
  const name = item.name || item.title || item.label || ''
  if (!rawHref || !name || item.show === false) return null
  const href = sanitizeHref(rawHref)
  if (!href) return null
  return {
    key: `${icon}-${href}`,
    name,
    href,
    target: item.target,
    icon
  }
}

const buildDefaultMenu = locale => {
  const NAV = locale?.NAV || {}
  const COMMON = locale?.COMMON || {}
  return [
    { key: 'route-home', name: NAV.INDEX || 'Home', href: '/', icon: 'home' },
    {
      key: 'route-archive',
      name: NAV.ARCHIVE || 'Archive',
      href: '/archive',
      icon: 'archive'
    },
    {
      key: 'route-category',
      name: COMMON.CATEGORY || 'Categories',
      href: '/category',
      icon: 'category'
    },
    {
      key: 'route-tag',
      name: COMMON.TAGS || 'Tags',
      href: '/tag',
      icon: 'tag'
    }
  ]
}

/**
 * @returns {Array<{key:string, label:string|null, labelHref:string|null, rows:Array}>}
 */
export const buildRailGroups = ({
  locale,
  customMenu,
  customNav,
  useCustomMenu,
  categoryOptions,
  tagOptions,
  latestPosts,
  config
}) => {
  const groups = []
  const NAV = locale?.NAV || {}
  const COMMON = locale?.COMMON || {}

  // ---- primary navigation ----
  const useMenus =
    useCustomMenu && Array.isArray(customMenu) && customMenu.length > 0

  if (useMenus) {
    const singles = []
    customMenu.forEach(menu => {
      const childRows = Array.isArray(menu.subMenus)
        ? menu.subMenus.map(sub => toRow(sub, 'article')).filter(Boolean)
        : []
      const parentRow = toRow(menu, 'article')
      if (childRows.length > 0) {
        groups.push({
          key: `menu-${menu.name || menu.id || childRows[0].key}`,
          label: menu.name || menu.title || 'Menu',
          labelHref: parentRow?.href || null,
          labelTarget: parentRow?.target,
          rows: childRows
        })
      } else if (parentRow) {
        singles.push(parentRow)
      }
    })
    if (singles.length > 0) {
      groups.unshift({
        key: 'menu-single',
        label: NAV.NAVIGATOR || 'Navigation',
        labelHref: null,
        rows: singles
      })
    }
    if (groups.length === 0) {
      groups.push({
        key: 'menu-default',
        label: NAV.NAVIGATOR || 'Navigation',
        labelHref: null,
        rows: buildDefaultMenu(locale)
      })
    }
  } else {
    const rows = buildDefaultMenu(locale)
    if (Array.isArray(customNav) && customNav.length > 0) {
      customNav
        .map(item => {
          const row = toRow(item, 'article')
          if (row) row.key = `page-${row.href}`
          return row
        })
        .filter(Boolean)
        .forEach(row => rows.push(row))
    }
    groups.push({
      key: 'menu-default',
      label: NAV.NAVIGATOR || 'Navigation',
      labelHref: null,
      rows
    })
  }

  // ---- latest posts ----
  const latestCount =
    typeof config?.LINEAR_DOCS_NAV_LATEST === 'number'
      ? config.LINEAR_DOCS_NAV_LATEST
      : 0
  if (latestCount > 0 && Array.isArray(latestPosts) && latestPosts.length > 0) {
    const rows = latestPosts
      .map(post => {
        const rawHref = post.href || (post.slug ? `/${post.slug}` : null)
        if (!post.title || !rawHref) return null
        const href = sanitizeHref(rawHref)
        if (!href) return null
        return {
          key: `latest-${post.id || post.slug || post.title}`,
          name: post.title,
          href,
          icon: 'article'
        }
      })
      .filter(Boolean)
      .slice(0, latestCount)
    if (rows.length > 0) {
      groups.push({
        key: 'latest',
        label: COMMON.LATEST_POSTS || 'Latest',
        labelHref: '/archive',
        rows
      })
    }
  }

  // ---- categories ----
  if (
    config?.LINEAR_DOCS_NAV_CATEGORIES !== false &&
    Array.isArray(categoryOptions) &&
    categoryOptions.length > 0
  ) {
    const rows = categoryOptions
      .filter(c => c && c.name)
      .map(c => {
        // encodeURIComponent can still leave `..`/`.` segments; validate.
        const href = sanitizeHref(`/category/${encodeURIComponent(c.name)}`)
        if (!href) return null
        return { key: `cat-${c.name}`, name: c.name, href, icon: 'category' }
      })
      .filter(Boolean)
    if (rows.length > 0) {
      groups.push({
        key: 'categories',
        label: COMMON.CATEGORY || 'Categories',
        labelHref: '/category',
        rows
      })
    }
  }

  // ---- tags (most used first) ----
  if (
    config?.LINEAR_DOCS_NAV_TAGS !== false &&
    Array.isArray(tagOptions) &&
    tagOptions.length > 0
  ) {
    const limit =
      typeof config?.LINEAR_DOCS_NAV_TAGS_COUNT === 'number'
        ? config.LINEAR_DOCS_NAV_TAGS_COUNT
        : 6
    const rows = [...tagOptions]
      .filter(t => t && t.name)
      .sort((a, b) => (b.count || 0) - (a.count || 0))
      .slice(0, limit > 0 ? limit : tagOptions.length)
      .map(t => {
        const href = sanitizeHref(`/tag/${encodeURIComponent(t.name)}`)
        if (!href) return null
        return { key: `tag-${t.name}`, name: t.name, href, icon: 'tag' }
      })
      .filter(Boolean)
    if (rows.length > 0) {
      groups.push({
        key: 'tags',
        label: COMMON.TAGS || 'Tags',
        labelHref: '/tag',
        rows
      })
    }
  }

  return groups
}

/**
 * First-level footer navigation at the bottom of the rail.
 * Uses only real existing routes; each entry is individually toggleable.
 */
export const buildFooterLinks = ({ locale, config }) => {
  const NAV = locale?.NAV || {}
  const COMMON = locale?.COMMON || {}
  const links = []
  if (config?.LINEAR_DOCS_FOOTER_HOME !== false) {
    links.push({ key: 'f-home', name: NAV.INDEX || 'Home', href: '/', icon: 'home' })
  }
  if (config?.LINEAR_DOCS_FOOTER_ARCHIVE !== false) {
    links.push({
      key: 'f-archive',
      name: NAV.ARCHIVE || 'Archive',
      href: '/archive',
      icon: 'archive'
    })
  }
  if (config?.LINEAR_DOCS_FOOTER_CATEGORY !== false) {
    links.push({
      key: 'f-category',
      name: COMMON.CATEGORY || 'Categories',
      href: '/category',
      icon: 'category'
    })
  }
  if (config?.LINEAR_DOCS_FOOTER_TAG !== false) {
    links.push({
      key: 'f-tag',
      name: COMMON.TAGS || 'Tags',
      href: '/tag',
      icon: 'tag'
    })
  }
  return links
}

/**
 * Whether a nav row href matches the current path (for aria-current).
 */
export const isActiveHref = (href, currentPath) => {
  if (!href || !currentPath) return false
  const clean = p => {
    const s = String(p).split(/[?#]/)[0]
    if (s.length > 1 && s.endsWith('/')) return s.slice(0, -1)
    return s
  }
  const h = clean(href)
  const c = clean(currentPath)
  if (h === '/') return c === '/'
  return c === h || c.startsWith(h + '/')
}
