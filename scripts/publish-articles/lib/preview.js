'use strict'

/**
 * 离线 URL 预览：只使用调用方显式提供的站点 URL 与路径配置。
 *
 * 缺失 PUBLIC_SITE_URL / POST_URL_PREFIX 时输出 unresolved，不猜主域名、不猜文章前缀。
 * 生成规则与 lib/db/notion/getPageProperties.js 的 generateCustomizeSlug 保持一致：
 * 支持 %slug% / %category% / %year% / %month% / %day% 与固定段。
 */

/**
 * 精确复刻 lib/db/notion/getPageProperties.js 的 generateCustomizeSlug：
 * 1. 直接 split('/')，**不过滤空段**（prefix "a//b" 必须保留成 a//b）；
 * 2. 逐段拼接，占位符无法解析时与站点一样跳过该段且不补分隔符；
 * 3. 最后**无条件**追加 "/slug"。
 *
 * 因此 prefix="%slug%" 会得到 slug/slug；prefix="%category%/%slug%" 会得到
 * category/slug/slug；prefix="a//b" 会得到 a//b/slug。不要把它"优化"成单斜杠，
 * 否则预览与站点真实 URL 不一致。
 *
 * 无法精确模拟的分支（未知占位符、缺少 %category%/date 等）一律标 unresolved，
 * 不输出假 resolved URL。
 */
function buildPath({
  slug,
  category,
  date,
  postUrlPrefix,
  categoryPrefixMap,
  pseudoStatic
}) {
  const notes = []
  const unresolved = []
  const patterns = String(postUrlPrefix).split('/')
  let fullPrefix = ''

  patterns.forEach((pattern, idx) => {
    let piece = null
    let skip = false

    if (pattern === '%slug%') {
      if (!slug) {
        unresolved.push('%slug%：文章 slug 为空')
        skip = true
      } else {
        piece = slug
      }
    } else if (pattern === '%category%') {
      if (!category) {
        unresolved.push('%category%：文章 category 为空')
        skip = true
      } else {
        const mapped = categoryPrefixMap
          ? categoryPrefixMap[category]
          : undefined
        if (mapped) {
          piece = mapped
        } else {
          piece = category
          notes.push(
            `category "${category}" 未提供 URL 前缀映射，按原分类名生成`
          )
        }
      }
    } else if (
      pattern === '%year%' ||
      pattern === '%month%' ||
      pattern === '%day%'
    ) {
      const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || '')
      if (!match) {
        unresolved.push(`${pattern}：文章 date 不是 YYYY-MM-DD`)
        skip = true
      } else {
        const [, year, month, day] = match
        piece =
          pattern === '%year%' ? year : pattern === '%month%' ? month : day
      }
    } else if (!pattern.includes('%')) {
      // 关键：空 pattern（如 "a//b" 中间的空段）是站点真实路径的一部分，
      // 必须原样保留，不能像旧实现那样 join 掉。
      piece = pattern
    } else {
      unresolved.push(`未知占位符 ${pattern}：无法精确模拟站点 URL`)
      skip = true
    }

    if (skip) {
      // 与 generateCustomizeSlug 一致：跳过该段，且不为它补分隔符
      return
    }

    fullPrefix += piece
    if (idx !== patterns.length - 1) fullPrefix += '/'
  })

  if (fullPrefix.startsWith('/')) fullPrefix = fullPrefix.substring(1)
  if (fullPrefix.endsWith('/')) {
    fullPrefix = fullPrefix.substring(0, fullPrefix.length - 1)
  }

  let path = fullPrefix ? `${fullPrefix}/${slug || ''}` : slug || ''
  if (pseudoStatic && path && !path.endsWith('.html') && path !== '/') {
    path += '.html'
  }
  return { path, notes, unresolved }
}

/**
 * @param {object} article loadArticle() 的返回值
 * @param {{ siteUrl?: string, postUrlPrefix?: string, categoryPrefixMap?: object, pseudoStatic?: boolean, registeredSlug?: string }} options
 */
function buildPreview(article, options = {}) {
  const data = article.frontmatter || {}
  const notes = []
  const unresolved = []

  let siteUrl = options.siteUrl
  if (!siteUrl) {
    unresolved.push('未提供 PUBLIC_SITE_URL（--site-url），无法给出完整 URL')
  } else {
    try {
      const parsed = new URL(siteUrl)
      if (!/^https?:$/.test(parsed.protocol)) {
        unresolved.push('PUBLIC_SITE_URL 必须是 http(s) 地址')
        siteUrl = null
      } else {
        siteUrl = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '')
      }
    } catch (error) {
      unresolved.push(`PUBLIC_SITE_URL 不是合法 URL: ${siteUrl}`)
      siteUrl = null
    }
  }

  const prefixProvided =
    Object.prototype.hasOwnProperty.call(options, 'postUrlPrefix') &&
    options.postUrlPrefix !== undefined &&
    options.postUrlPrefix !== null
  let postUrlPrefix = options.postUrlPrefix
  if (!prefixProvided) {
    unresolved.push(
      '未提供 POST_URL_PREFIX（--post-prefix）；项目默认值 article 不作为已验证输入'
    )
    postUrlPrefix = null
  } else if (typeof postUrlPrefix !== 'string') {
    unresolved.push('POST_URL_PREFIX 必须是字符串')
    postUrlPrefix = null
  }

  let effectiveSlug = data.slug || ''
  if (options.registeredSlug && options.registeredSlug !== effectiveSlug) {
    notes.push(
      `使用状态文件已登记的 slug "${options.registeredSlug}"（当前文章为 "${effectiveSlug}"），不擅自迁移旧 URL`
    )
    effectiveSlug = options.registeredSlug
  }

  let path = null
  if (postUrlPrefix !== null) {
    const built = buildPath({
      slug: effectiveSlug,
      category: data.category,
      date: data.date,
      postUrlPrefix,
      categoryPrefixMap: options.categoryPrefixMap,
      pseudoStatic: options.pseudoStatic
    })
    path = built.path
    notes.push(...built.notes)
    unresolved.push(...built.unresolved)
  }

  const resolved = unresolved.length === 0
  const url =
    resolved && siteUrl ? `${siteUrl}/${path}`.replace(/\/+$/, '') : null

  return {
    status: resolved ? 'resolved' : 'unresolved',
    url: resolved ? url || `${siteUrl}/` : null,
    path,
    title: data.title || null,
    summary: data.summary || null,
    notes,
    unresolved
  }
}

module.exports = { buildPreview, buildPath }
