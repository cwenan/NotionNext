/**
 * Small, data-driven helpers shared by the Linear Docs layouts.
 * All breadcrumbs describe the real current route; nothing is invented.
 */

/**
 * Build breadcrumb items for the copy-button / topbar from the current route
 * and the page's own data (post, category, tag, page number).
 *
 * Each item: { name, href? }. The final item has no href (current page).
 */
export const buildCrumbs = ({ router, locale, post, category, tag, page }) => {
  const NAV = locale?.NAV || {}
  const COMMON = locale?.COMMON || {}
  const route = router?.route || '/'
  const home = { name: NAV.INDEX || 'Home', href: '/' }

  if (route === '/') {
    return [{ name: NAV.INDEX || 'Home' }]
  }
  if (route === '/archive') {
    return [home, { name: NAV.ARCHIVE || 'Archive' }]
  }
  if (route === '/category') {
    return [home, { name: COMMON.CATEGORY || 'Categories' }]
  }
  if (route === '/tag') {
    return [home, { name: COMMON.TAGS || 'Tags' }]
  }
  if (route === '/tools') {
    return [home, { name: NAV.TOOLS || '工具导航' }]
  }
  if (route.startsWith('/search')) {
    return [home, { name: NAV.SEARCH || 'Search' }]
  }
  if (
    route === '/category/[category]' ||
    route === '/category/[category]/page/[page]'
  ) {
    const items = [home, { name: COMMON.CATEGORY || 'Categories', href: '/category' }]
    if (category) items.push({ name: category })
    return items
  }
  if (route === '/tag/[tag]' || route === '/tag/[tag]/page/[page]') {
    const items = [home, { name: COMMON.TAGS || 'Tags', href: '/tag' }]
    if (tag) items.push({ name: tag })
    return items
  }
  if (route === '/page/[page]') {
    const items = [home]
    if (page) items.push({ name: String(page) })
    return items
  }
  if (route === '/404') {
    return [home, { name: NAV.PAGE_NOT_FOUND || 'Not found' }]
  }

  // slug / page detail
  const items = [home]
  if (post?.category) {
    const cat = Array.isArray(post.category) ? post.category[0] : post.category
    if (cat) items.push({ name: cat, href: `/category/${encodeURIComponent(cat)}` })
  }
  if (post?.title) {
    items.push({ name: post.title })
  }
  return items
}

/**
 * Pagination base path for the current list route. Returns the prefix that
 * precedes `/page/{n}`; page 1 links to the prefix root.
 */
export const getPagePrefix = ({ route, category, tag }) => {
  if (
    route === '/category/[category]' ||
    route === '/category/[category]/page/[page]'
  ) {
    return category ? `/category/${encodeURIComponent(category)}` : '/category'
  }
  if (route === '/tag/[tag]' || route === '/tag/[tag]/page/[page]') {
    return tag ? `/tag/${encodeURIComponent(tag)}` : '/tag'
  }
  return ''
}

export const pageHref = (prefix, page) => {
  if (page <= 1) return prefix || '/'
  return `${prefix}/page/${page}`
}

/**
 * A short, real summary line for a post. Prefers the author summary, then the
 * Notion page content text, then nothing — never a generated sentence.
 */
export const postSummary = post => {
  if (!post) return ''
  const raw = post.summary || post.summaryText || ''
  if (typeof raw === 'string' && raw.trim()) {
    return raw.trim()
  }
  return ''
}

/**
 * Resolve the public href for a post. Uses the data layer's `href` when it is
 * present, otherwise the documented `/{slug}` route.
 */
export const postHref = post => {
  if (!post) return null
  if (post.href) return post.href
  if (post.slug) return `/${post.slug}`
  return null
}
