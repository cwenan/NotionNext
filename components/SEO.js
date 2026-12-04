import { siteConfig } from '@/lib/config'
import { useGlobal } from '@/lib/global'
import { createSiteUrl, normalizeSiteUrl } from '@/lib/sitemap-utils'
import { isHttpLink, loadExternalResource } from '@/lib/utils'
import { getPostDescription, toSafeText } from '@/lib/utils/postExcerpt'
import Head from 'next/head'
import { useRouter } from 'next/router'
import { useEffect } from 'react'

const DEFAULT_ROBOTS_CONTENT =
  'follow, index, max-snippet:-1, max-image-preview:large, max-video-preview:-1'
const NOINDEX_ROBOTS_CONTENT = 'noindex, follow'

// 搜索页及其分页、404 不参与索引，但保留 follow 让爬虫读到 noindex。
// /tools 已是真实工具目录，允许索引。
const NOINDEX_ROUTES = new Set([
  '/search',
  '/search/[keyword]',
  '/search/[keyword]/page/[page]',
  '/404'
])

/**
 * 根据当前路由返回 meta robots 内容。
 * 普通首页、文章、归档、标签、分类仍可索引。
 * @param {*} route next/router 的 route
 * @returns {string}
 */
export const getRobotsContent = route =>
  NOINDEX_ROUTES.has(route) ? NOINDEX_ROBOTS_CONTENT : DEFAULT_ROBOTS_CONTENT

/**
 * 页面的Head头，有用于SEO
 * @param {*} param0
 * @returns
 */
const SEO = props => {
  const { children, siteInfo, post, NOTION_CONFIG } = props
  const PATH = siteConfig('PATH')
  const LINK = normalizeSiteUrl(
    siteConfig('LINK', siteInfo?.link, NOTION_CONFIG)
  )
  const SUB_PATH = siteConfig('SUB_PATH', '')
  let url = PATH?.length ? createSiteUrl(LINK, SUB_PATH) || LINK : LINK
  let image
  const router = useRouter()
  const meta = getSEOMeta(props, router, useGlobal()?.locale)
  const webFontUrl = siteConfig('FONT_URL')
  const hasWebFontUrl = Array.isArray(webFontUrl)
    ? webFontUrl.filter(Boolean).length > 0
    : Boolean(webFontUrl)

  useEffect(() => {
    if (!hasWebFontUrl) return

    const timeoutId = window.setTimeout(() => {
      // 使用WebFontLoader字体加载
      loadExternalResource(
        'https://cdnjs.cloudflare.com/ajax/libs/webfont/1.6.28/webfontloader.js',
        'js'
      ).then(url => {
        const WebFont = window?.WebFont
        if (WebFont) {
          // console.log('LoadWebFont', webFontUrl)
          WebFont.load({
            custom: {
              // families: ['"LXGW WenKai"'],
              urls: webFontUrl
            }
          })
        }
      })
    }, 1500)

    return () => window.clearTimeout(timeoutId)
  }, [hasWebFontUrl, webFontUrl])

  // SEO关键词
  const KEYWORDS = siteConfig('KEYWORDS')
  let keywords = meta?.tags || KEYWORDS
  if (post?.tags && post?.tags?.length > 0) {
    keywords = post?.tags?.join(',')
  }
  if (meta) {
    url = createSiteUrl(url, meta.slug) || url
    image = getAbsoluteImageUrl(meta.image || '/bg_image.jpg', LINK)
  }
  const TITLE = siteConfig('TITLE')
  const title = meta?.title || TITLE
  // meta/OG/Twitter/JSON-LD 共用同一份安全描述：优先 meta.description，
  // 回退站点描述，最后退回空字符串，绝不输出 undefined/null 字面量。
  const description =
    toSafeText(meta?.description) || toSafeText(siteInfo?.description)
  const type = meta?.type === 'Post' ? 'article' : meta?.type || 'website'
  const language =
    router?.locale || siteConfig('LANG', 'zh-CN', NOTION_CONFIG)
  const lang = String(language).replace('-', '_') // Facebook OpenGraph 要 zh_CN 這樣的格式才抓得到語言
  const category = Array.isArray(meta?.category)
    ? meta?.category?.[0]
    : meta?.category || KEYWORDS // section 主要是像是 category 這樣的分類，Facebook 用這個來抓連結的分類
  const favicon = siteConfig('BLOG_FAVICON')
  const BACKGROUND_DARK = siteConfig('BACKGROUND_DARK', '', NOTION_CONFIG)

  const SEO_BAIDU_SITE_VERIFICATION = siteConfig(
    'SEO_BAIDU_SITE_VERIFICATION',
    null,
    NOTION_CONFIG
  )

  const SEO_GOOGLE_SITE_VERIFICATION = siteConfig(
    'SEO_GOOGLE_SITE_VERIFICATION',
    null,
    NOTION_CONFIG
  )

  const BLOG_FAVICON = siteConfig('BLOG_FAVICON', null, NOTION_CONFIG)

  const COMMENT_WEBMENTION_ENABLE = siteConfig(
    'COMMENT_WEBMENTION_ENABLE',
    null,
    NOTION_CONFIG
  )

  const COMMENT_WEBMENTION_HOSTNAME = siteConfig(
    'COMMENT_WEBMENTION_HOSTNAME',
    null,
    NOTION_CONFIG
  )
  const COMMENT_WEBMENTION_AUTH = siteConfig(
    'COMMENT_WEBMENTION_AUTH',
    null,
    NOTION_CONFIG
  )
  const ANALYTICS_BUSUANZI_ENABLE = siteConfig(
    'ANALYTICS_BUSUANZI_ENABLE',
    null,
    NOTION_CONFIG
  )

  const FACEBOOK_PAGE = siteConfig('FACEBOOK_PAGE', null, NOTION_CONFIG)
  const TWITTER_SITE = siteConfig('TWITTER_SITE', '', NOTION_CONFIG)
  const TWITTER_CREATOR = siteConfig('TWITTER_CREATOR', '', NOTION_CONFIG)

  const AUTHOR = siteConfig('AUTHOR')
  return (
    <Head>
      <link rel='icon' href={favicon} />
      <title>{title}</title>
      <meta name='theme-color' content={BACKGROUND_DARK} />
      <meta
        name='viewport'
        content='width=device-width, initial-scale=1.0, maximum-scale=5.0, minimum-scale=1.0'
      />
      <meta name='robots' content={getRobotsContent(router.route)} />
      <meta charSet='UTF-8' />
      <meta name='format-detection' content='telephone=no' />
      <meta name='mobile-web-app-capable' content='yes' />
      <meta name='apple-mobile-web-app-capable' content='yes' />
      <meta name='apple-mobile-web-app-status-bar-style' content='default' />
      <meta name='apple-mobile-web-app-title' content={title} />

      {/* 搜索引擎验证 */}
      {SEO_GOOGLE_SITE_VERIFICATION && (
        <meta
          name='google-site-verification'
          content={SEO_GOOGLE_SITE_VERIFICATION}
        />
      )}
      {SEO_BAIDU_SITE_VERIFICATION && (
        <meta
          name='baidu-site-verification'
          content={SEO_BAIDU_SITE_VERIFICATION}
        />
      )}

      {/* 基础SEO元数据 */}
      <link rel='canonical' href={url} />
      <meta name='keywords' content={keywords} />
      <meta name='description' content={description} />
      <meta name='author' content={AUTHOR} />
      <meta name='generator' content='NotionNext' />

      {/* 语言和地区 */}
      <meta httpEquiv='content-language' content={language} />
      <meta name='geo.region' content={siteConfig('GEO_REGION', 'CN')} />
      <meta name='geo.country' content={siteConfig('GEO_COUNTRY', 'CN')} />
      {/* Open Graph 元数据 */}
      <meta property='og:locale' content={lang} />
      <meta property='og:title' content={title} />
      <meta property='og:description' content={description} />
      <meta property='og:url' content={url} />
      <meta property='og:image' content={image} />
      <meta property='og:image:width' content='1200' />
      <meta property='og:image:height' content='630' />
      <meta property='og:image:alt' content={title} />
      <meta property='og:site_name' content={siteConfig('TITLE')} />
      <meta property='og:type' content={type} />

      {/* Twitter Card 元数据 */}
      <meta name='twitter:card' content='summary_large_image' />
      {TWITTER_SITE && <meta name='twitter:site' content={TWITTER_SITE} />}
      {TWITTER_CREATOR && (
        <meta name='twitter:creator' content={TWITTER_CREATOR} />
      )}
      <meta name='twitter:title' content={title} />
      <meta name='twitter:description' content={description} />
      <meta name='twitter:image' content={image} />
      <meta name='twitter:image:alt' content={title} />

      <link rel='icon' href={BLOG_FAVICON} />

      {COMMENT_WEBMENTION_ENABLE && (
        <>
          <link
            rel='webmention'
            href={`https://webmention.io/${COMMENT_WEBMENTION_HOSTNAME}/webmention`}
          />
          <link
            rel='pingback'
            href={`https://webmention.io/${COMMENT_WEBMENTION_HOSTNAME}/xmlrpc`}
          />
          {COMMENT_WEBMENTION_AUTH && (
            <link href={COMMENT_WEBMENTION_AUTH} rel='me' />
          )}
        </>
      )}

      {ANALYTICS_BUSUANZI_ENABLE && (
        <meta name='referrer' content='no-referrer-when-downgrade' />
      )}
      {/* 文章特定元数据 */}
      {meta?.type === 'Post' && (
        <>
          {meta.publishTime && (
            <meta property='article:published_time' content={meta.publishTime} />
          )}
          {meta.modifiedTime && (
            <meta
              property='article:modified_time'
              content={meta.modifiedTime}
            />
          )}
          <meta property='article:author' content={AUTHOR} />
          <meta property='article:section' content={category} />
          <meta property='article:tag' content={keywords} />
          {FACEBOOK_PAGE && (
            <meta property='article:publisher' content={FACEBOOK_PAGE} />
          )}
        </>
      )}

      {/* 结构化数据 */}
      <script
        type='application/ld+json'
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(
            generateStructuredData(meta, siteInfo, url, image, AUTHOR, LINK)
          )
        }}
      />

      {/* DNS预取和预连接 */}
      {hasWebFontUrl && <link rel='dns-prefetch' href='//fonts.googleapis.com' />}
      <link rel='dns-prefetch' href='//www.google-analytics.com' />
      <link rel='dns-prefetch' href='//www.googletagmanager.com' />
      {hasWebFontUrl && (
        <link
          rel='preconnect'
          href='https://fonts.gstatic.com'
          crossOrigin='anonymous'
        />
      )}

      {children}
    </Head>
  )
}

/**
 * 生成结构化数据
 * @param {*} meta
 * @param {*} siteInfo
 * @param {*} url
 * @param {*} image
 * @param {*} author
 * @returns
 */
export const generateStructuredData = (
  meta,
  siteInfo,
  url,
  image,
  author,
  siteUrl
) => {
  // 与组件内的 meta/OG/Twitter 使用同一安全描述选择策略。
  const description =
    toSafeText(meta?.description) || toSafeText(siteInfo?.description)
  const baseData = {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    name: siteInfo?.title,
    description,
    url: siteUrl,
    author: {
      '@type': 'Person',
      name: author
    },
    publisher: {
      '@type': 'Organization',
      name: siteInfo?.title,
      logo: {
        '@type': 'ImageObject',
        url: getAbsoluteImageUrl(siteInfo?.icon, siteUrl)
      }
    }
  }

  // 如果是文章页面，添加文章结构化数据
  if (meta?.type === 'Post') {
    const articleSection = Array.isArray(meta.category)
      ? meta.category[0]
      : meta.category
    const blogPosting = {
      '@context': 'https://schema.org',
      '@type': 'BlogPosting',
      // headline 用原文章标题；meta.title 可能带站名，仅用于网页 title。
      headline: meta.headline || meta.title,
      description,
      image: image,
      url: url,
      datePublished: meta.publishTime,
      dateModified: meta.modifiedTime || meta.publishTime,
      author: {
        '@type': 'Person',
        name: author
      },
      publisher: {
        '@type': 'Organization',
        name: siteInfo?.title,
        logo: {
          '@type': 'ImageObject',
          url: getAbsoluteImageUrl(siteInfo?.icon, siteUrl)
        }
      },
      mainEntityOfPage: {
        '@type': 'WebPage',
        '@id': url
      },
      keywords: meta.tags?.join(', ')
    }

    // 无分类时不输出空 articleSection
    if (articleSection) {
      blogPosting.articleSection = articleSection
    }

    return blogPosting
  }

  return baseData
}

const getAbsoluteImageUrl = (image, siteUrl) => {
  if (typeof image !== 'string') return ''

  const rawImage = image.trim()
  if (!rawImage) return ''
  if (isHttpLink(rawImage) || rawImage.startsWith('data:')) {
    return rawImage
  }

  return createSiteUrl(siteUrl, rawImage) || rawImage
}

const getIsoTime = value => {
  if (!value) return undefined

  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return undefined

  return date.toISOString()
}

const normalizePageNumber = value => {
  const page = Number(value)
  return Number.isInteger(page) && page > 0 ? page : null
}

const buildTaxonomySlug = (base, name, page) => {
  const root = name ? `${base}/${name}` : base
  return page > 1 ? `${root}/page/${page}` : root
}

/**
 * 获取SEO信息
 * @param {*} props
 * @param {*} router
 */
export const getSEOMeta = (props, router, locale) => {
  const { post, siteInfo, tag, category, page } = props
  const keyword = router?.query?.s
  const currentPage = normalizePageNumber(page)
  const nav = locale?.NAV || {}
  const common = locale?.COMMON || {}
  const categoryLabel = common.CATEGORY || 'Category'
  const tagsLabel = common.TAGS || 'Tags'
  const searchLabel = nav.SEARCH || 'Search'
  const archiveLabel = nav.ARCHIVE || 'Archive'
  const notFoundLabel = nav.PAGE_NOT_FOUND || 'Page not found'

  const TITLE = siteConfig('TITLE')
  const siteDescription = toSafeText(siteInfo?.description)
  switch (router?.route) {
    case '/':
      return {
        title: `${siteInfo?.title} | ${siteInfo?.description}`,
        description: siteDescription,
        image: `${siteInfo?.pageCover}`,
        slug: '',
        type: 'website'
      }
    case '/archive':
      return {
        title: `${archiveLabel} | ${siteInfo?.title}`,
        description: siteDescription,
        image: `${siteInfo?.pageCover}`,
        slug: 'archive',
        type: 'website'
      }
    case '/page/[page]':
      return {
        title: `${currentPage ? `${currentPage} | ` : ''}Page | ${siteInfo?.title}`,
        description: siteDescription,
        image: `${siteInfo?.pageCover}`,
        slug: currentPage ? `page/${currentPage}` : 'page',
        type: 'website'
      }
    case '/category/[category]':
    case '/category/[category]/page/[page]': {
      const pageTitle =
        currentPage > 1 ? ` | Page ${currentPage}` : ''
      return {
        title: `${category} | ${categoryLabel}${pageTitle} | ${siteInfo?.title}`,
        description: siteDescription,
        slug: buildTaxonomySlug('category', category, currentPage),
        image: `${siteInfo?.pageCover}`,
        type: 'website'
      }
    }
    case '/tag/[tag]':
    case '/tag/[tag]/page/[page]': {
      const pageTitle = currentPage > 1 ? ` | Page ${currentPage}` : ''
      return {
        title: `${tag} | ${tagsLabel}${pageTitle} | ${siteInfo?.title}`,
        description: siteDescription,
        image: `${siteInfo?.pageCover}`,
        slug: buildTaxonomySlug('tag', tag, currentPage),
        type: 'website'
      }
    }
    case '/search':
      return {
        title: `${keyword || ''}${keyword ? ' | ' : ''}${searchLabel} | ${siteInfo?.title}`,
        description: siteDescription,
        image: `${siteInfo?.pageCover}`,
        slug: 'search',
        type: 'website'
      }
    case '/search/[keyword]':
    case '/search/[keyword]/page/[page]':
      return {
        title: `${keyword || ''}${keyword ? ' | ' : ''}${searchLabel} | ${siteInfo?.title}`,
        description: TITLE,
        image: `${siteInfo?.pageCover}`,
        slug: 'search/' + (keyword || ''),
        type: 'website'
      }
    case '/404':
      return {
        title: `${siteInfo?.title} | ${notFoundLabel}`,
        image: `${siteInfo?.pageCover}`
      }
    case '/tools': {
      // /tools 是真实工具目录，不读 post，也不依赖 locale 一定存在。
      const toolsTitle = locale?.NAV?.TOOLS || '工具导航'
      const siteTitle = siteInfo?.title || TITLE || ''
      return {
        title: siteTitle ? `${toolsTitle} | ${siteTitle}` : toolsTitle,
        description:
          '营销工具导航：流量分析、SEO 关键词、Telegram、YouTube、X、Reddit、小红书、抖音等平台专属工具，收录 SimilarWeb、5118、Ahrefs、千瓜、新抖等 50+ 站点，按用途与平台分类直达官网。',
        image: `${siteInfo?.pageCover}`,
        slug: 'tools',
        type: 'website'
      }
    }
    case '/tag':
      return {
        title: `${tagsLabel} | ${siteInfo?.title}`,
        description: siteDescription,
        image: `${siteInfo?.pageCover}`,
        slug: 'tag',
        type: 'website'
      }
    case '/category':
      return {
        title: `${categoryLabel} | ${siteInfo?.title}`,
        description: siteDescription,
        image: `${siteInfo?.pageCover}`,
        slug: 'category',
        type: 'website'
      }
    default:
      const category = Array.isArray(post?.category)
        ? post?.category?.[0]
        : post?.category
      return {
        title: post
          ? `${post?.title} | ${siteInfo?.title}`
          : `${siteInfo?.title} | loading`,
        // 网页 title 保留站名；结构化数据 headline 用原文章标题。
        headline: post?.title,
        // 加锁文章只允许人工 summary，绝不回退到正文摘录。
        description: getPostDescription(post, siteDescription),
        type: post?.type,
        slug: post?.slug,
        image: post?.pageCoverThumbnail || `${siteInfo?.pageCover}`,
        category,
        tags: post?.tags,
        publishDay: post?.publishDay,
        lastEditedDay: post?.lastEditedDay,
        publishTime:
          getIsoTime(post?.publishDate) ||
          getIsoTime(post?.date?.start_date),
        modifiedTime: getIsoTime(post?.lastEditedTime || post?.lastEditedDate)
      }
  }
}

export default SEO
