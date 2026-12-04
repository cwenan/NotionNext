const isAbsoluteHttpUrl = value =>
  typeof value === 'string' && /^(https?:)?\/\//i.test(value.trim())

export const normalizeSitemapBaseUrl = link => {
  if (typeof link !== 'string') return ''
  return link.trim().replace(/\/+$/, '')
}

export const normalizeSitemapLocale = locale => {
  if (!locale) return ''
  const value = String(locale).trim()
  if (!value) return ''
  return value.startsWith('/') ? value : `/${value}`
}

export const toSitemapDateString = (
  dateInput,
  fallbackDate = new Date().toISOString().split('T')[0]
) => {
  const date = new Date(dateInput)
  if (Number.isNaN(date.getTime())) {
    return fallbackDate
  }
  return date.toISOString().split('T')[0]
}

export const buildSitemapLoc = ({
  baseUrl,
  locale = '',
  slug
} = {}) => {
  const normalizedBaseUrl = normalizeSitemapBaseUrl(baseUrl)
  if (!normalizedBaseUrl) return null

  const normalizedLocale = normalizeSitemapLocale(locale)

  if (slug === undefined || slug === null || slug === '') {
    return `${normalizedBaseUrl}${normalizedLocale}`
  }

  const rawSlug = String(slug).trim()
  if (!rawSlug || rawSlug === '#') {
    return null
  }

  if (isAbsoluteHttpUrl(rawSlug)) {
    try {
      const targetUrl = new URL(rawSlug, normalizedBaseUrl)
      const siteUrl = new URL(normalizedBaseUrl)

      // sitemap 仅收录本站链接，避免外链混入
      if (targetUrl.hostname !== siteUrl.hostname) {
        return null
      }

      return targetUrl.toString().replace(/\/+$/, '')
    } catch (error) {
      return null
    }
  }

  const normalizedSlug = rawSlug.replace(/^\/+/, '')
  if (!normalizedSlug) {
    return `${normalizedBaseUrl}${normalizedLocale}`
  }

  return `${normalizedBaseUrl}${normalizedLocale}/${normalizedSlug}`
}

export const normalizeSiteUrl = normalizeSitemapBaseUrl

export const createSiteUrl = (baseUrl, slug) =>
  buildSitemapLoc({ baseUrl, slug })

const isUsableSitemapDateValue = value => {
  if (value === undefined || value === null || value === '') return false
  if (typeof value === 'boolean') return false
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0
  }
  return true
}

/**
 * 与 toSitemapDateString 不同，没有有效日期时返回 null，而不是退回今天。
 * 供 sitemap 收录使用，避免缺失日期被写成构建当天或 1970。
 */
export const toSitemapDateStringStrict = value => {
  if (!isUsableSitemapDateValue(value)) return null

  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return null

  return date.toISOString().split('T')[0]
}

/**
 * 与站点现有字段保持一致：修改日期优先，其次真实发布日期。
 * lastEditedDate 可能是 Date 或序列化后的 ISO 字符串；
 * publishDate 是毫秒时间戳；date.start_date 是 Notion 原始日期。
 */
export const resolveSitemapLastmod = post => {
  if (!post) return undefined

  return (
    toSitemapDateStringStrict(post.lastEditedDate) ||
    toSitemapDateStringStrict(post.publishDate) ||
    toSitemapDateStringStrict(post?.date?.start_date) ||
    undefined
  )
}

/**
 * 仅收录已发布的站内 Post/Page；草稿、隐藏、Menu/SubMenu、锚点都不是可索引内容。
 * 外链（跨域名绝对地址）由 buildSitemapLoc 再判断并丢弃。
 */
export const isSitemapEligiblePage = (
  page,
  { statusPublish = 'Published', types = ['Post', 'Page'] } = {}
) => {
  if (!page) return false
  if (page.status !== statusPublish) return false
  if (!types.includes(page.type)) return false
  if (typeof page.slug !== 'string') return false

  const slug = page.slug.trim()
  if (!slug || slug === '#' || slug.startsWith('#')) return false

  return true
}

export const buildSitemapPostEntry = ({
  baseUrl,
  locale = '',
  post,
  statusPublish,
  changefreq = 'daily',
  priority
} = {}) => {
  if (!isSitemapEligiblePage(post, { statusPublish })) return null

  const loc = buildSitemapLoc({ baseUrl, locale, slug: post.slug })
  if (!loc) return null

  const entry = { loc }
  const lastmod = resolveSitemapLastmod(post)
  if (lastmod) entry.lastmod = lastmod
  if (changefreq) entry.changefreq = changefreq
  if (priority !== undefined && priority !== null) entry.priority = priority

  return entry
}

const STATIC_DISCOVERY_SLUGS = [
  '',
  'archive',
  'category',
  'tag',
  'tools'
]

/**
 * 动态 sitemap 的单语言字段：静态发现页 + 已发布文章/页面。
 * 搜索、RSS 不进入 sitemap；静态页没有可靠日期时省略 lastmod。
 */
export const buildLocaleSitemapFields = ({
  baseUrl,
  locale = '',
  allPages = [],
  statusPublish = 'Published',
  changefreq = 'daily',
  priority = '0.7'
} = {}) => {
  const staticFields = STATIC_DISCOVERY_SLUGS.map(slug =>
    buildSitemapLoc({ baseUrl, locale, slug: slug || undefined })
  )
    .filter(Boolean)
    .map(loc => ({ loc, changefreq, priority }))

  const postFields = (allPages || [])
    .map(post =>
      buildSitemapPostEntry({
        baseUrl,
        locale,
        post,
        statusPublish,
        changefreq,
        priority
      })
    )
    .filter(Boolean)

  return staticFields.concat(postFields)
}

const toSitemapTimestamp = value => {
  const timestamp = new Date(value).getTime()
  return Number.isNaN(timestamp) ? 0 : timestamp
}

/**
 * sitemap 去重键：仅规范化 scheme/host 大小写与默认端口（http 80 / https 443），
 * 不合并 www 与 apex，也不改写输出 loc。
 * 项目路由为 trailingSlash=false（next.config.js 未开启，vercel.json 亦声明），
 * 路径末尾斜杠会重定向到无斜杠地址，因此去重时按同一路由处理。
 */
export const getSitemapDedupeKey = loc => {
  if (typeof loc !== 'string') return ''
  const value = loc.trim()
  if (!value) return ''

  let url
  try {
    url = new URL(value)
  } catch (error) {
    return value
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return value

  const authorityStart = value.indexOf('//')
  if (authorityStart === -1) return value

  // 保留原始路径/查询/哈希，避免 URL 解析顺带改写路径语义
  const restStart = value.slice(authorityStart + 2).search(/[/?#]/)
  const suffix =
    restStart === -1 ? '' : value.slice(authorityStart + 2 + restStart)

  const hashIndex = suffix.indexOf('#')
  const beforeHash = hashIndex === -1 ? suffix : suffix.slice(0, hashIndex)
  const hash = hashIndex === -1 ? '' : suffix.slice(hashIndex)

  const queryIndex = beforeHash.indexOf('?')
  const pathname =
    queryIndex === -1 ? beforeHash : beforeHash.slice(0, queryIndex)
  const search = queryIndex === -1 ? '' : beforeHash.slice(queryIndex)
  const normalizedPath = pathname.replace(/\/+$/, '') || '/'

  // url.protocol 已小写；url.host 已小写并省略协议默认端口
  return `${url.protocol}//${url.host}${normalizedPath}${search}${hash}`
}

export const dedupeSitemapFields = fields => {
  const uniqueFieldsMap = new Map()

  ;(fields || []).forEach(field => {
    if (!field?.loc) return

    const key = getSitemapDedupeKey(field.loc)
    if (!key) return

    const existingField = uniqueFieldsMap.get(key)
    if (
      !existingField ||
      toSitemapTimestamp(field.lastmod) >
        toSitemapTimestamp(existingField.lastmod)
    ) {
      uniqueFieldsMap.set(key, field)
    }
  })

  return Array.from(uniqueFieldsMap.values())
}

export const escapeSitemapXml = value =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')

export const escapeSitemapFields = fields =>
  (fields || []).map(field => {
    const escaped = { ...field, loc: escapeSitemapXml(field.loc) }
    if (field.lastmod) {
      escaped.lastmod = escapeSitemapXml(field.lastmod)
    }
    return escaped
  })
