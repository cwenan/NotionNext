'use client'

import replaceSearchResult from '@/components/Mark'
import { siteConfig } from '@/lib/config'
import { useGlobal } from '@/lib/global'
import { isBrowser } from '@/lib/utils'
import BLOG from '@/blog.config'
import { useRouter } from 'next/router'
import { useEffect, useMemo, useRef, useState } from 'react'
import ArticleDetail from './components/ArticleDetail'
import CONFIG from './config'
import Fonts from './components/Fonts'
import Lock from './components/Lock'
import Pagination from './components/Pagination'
import PostList, { buildArchiveSections } from './components/PostList'
import Sidebar from './components/Sidebar'
import ToolsPlaceholder from './components/ToolsPlaceholder'
import Topbar, { copyArticleText } from './components/Topbar'
import { Style } from './style'
import { buildCrumbs, getPagePrefix } from './components/pageUtils'

/**
 * Base layout: fixed left documentation rail + fixed content topbar + page
 * content. Every other layout renders inside `{children}`, which already
 * contains the shared <SEO> mounted by pages/_app.js — the theme does not
 * duplicate or alter SEO.
 */
const LayoutBase = props => {
  const {
    children,
    locale: localeProp,
    siteInfo,
    customMenu,
    customNav,
    post,
    category,
    tag,
    page
  } = props
  const { locale } = useGlobal()
  const L = localeProp || locale
  const router = useRouter()

  const [navOpen, setNavOpen] = useState(false)
  const [copyState, setCopyState] = useState(null)

  const openNav = () => setNavOpen(true)
  const closeNav = () => setNavOpen(false)

  // close the drawer on route change
  useEffect(() => {
    const handle = () => setNavOpen(false)
    router?.events?.on('routeChangeStart', handle)
    return () => router?.events?.off('routeChangeStart', handle)
  }, [router])

  // lock body scroll while the drawer is open; restore the prior value exactly
  const prevOverflowRef = useRef(null)
  useEffect(() => {
    if (!isBrowser) return
    if (navOpen) {
      if (prevOverflowRef.current === null) {
        prevOverflowRef.current = document.body.style.overflow || ''
      }
      document.body.style.overflow = 'hidden'
    } else if (prevOverflowRef.current !== null) {
      document.body.style.overflow = prevOverflowRef.current
      prevOverflowRef.current = null
    }
    return () => {
      if (prevOverflowRef.current !== null) {
        document.body.style.overflow = prevOverflowRef.current
        prevOverflowRef.current = null
      }
    }
  }, [navOpen])

  // Escape closes the drawer
  useEffect(() => {
    if (!navOpen) return
    const onKey = e => {
      if (e.key === 'Escape') setNavOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navOpen])

  const hasPost = Boolean(post)
  const crumbs = useMemo(
    () => buildCrumbs({ router, locale: L, post, category, tag, page }),
    [router, L, post, category, tag, page]
  )

  const onCopy =
    CONFIG.LINEAR_DOCS_COPY_ARTICLE && hasPost
      ? async () => {
          const ok = await copyArticleText('article-wrapper')
          setCopyState(ok ? 'done' : 'error')
          return ok
        }
      : undefined

  const siteTitle = siteConfig('TITLE', null, props.NOTION_CONFIG) || BLOG.TITLE

  return (
    <div id='theme-linear-docs' className={navOpen ? 'ld-nav-open' : ''}>
      <Style />
      <Fonts />

      <a className='ld-skip' href='#ld-main-content'>
        {L?.COMMON?.START_READING || 'Skip to content'}
      </a>

      <Sidebar
        open={navOpen}
        onClose={closeNav}
        locale={L}
        siteInfo={siteInfo}
        siteTitle={siteTitle}
        customMenu={customMenu}
        customNav={customNav}
        useCustomMenu={Boolean(siteConfig('CUSTOM_MENU'))}
        categoryOptions={props.categoryOptions}
        tagOptions={props.tagOptions}
        config={CONFIG}
      />

      <div className='ld-main' id='ld-main-content' tabIndex={-1}>
        <Topbar
          locale={L}
          crumbs={crumbs}
          showMenuButton
          onOpenMenu={openNav}
          actions={{
            showTop: CONFIG.LINEAR_DOCS_BACK_TO_TOP && hasPost,
            showCopy: Boolean(onCopy),
            onCopy,
            copyState
          }}
        />
        {children}
      </div>
    </div>
  )
}

/**
 * Index: the blog home, rendered as a documentation index.
 */
const LayoutIndex = props => {
  const { locale } = useGlobal()
  const { posts = [], postCount = 0, page = 1, siteInfo } = props
  const { NOTION_CONFIG } = props
  const POSTS_PER_PAGE = siteConfig('POSTS_PER_PAGE', 12, NOTION_CONFIG)
  const totalPage = Math.ceil(postCount / POSTS_PER_PAGE)
  const limitedPosts = limitPosts(posts)
  return (
    <main className='ld-content'>
      <div className='ld-article-col'>
        <div className='ld-page-head'>
          <div className='ld-eyebrow'>{locale?.COMMON?.BLOG || 'Blog'}</div>
          <h1>{siteInfo?.title || siteConfig('TITLE')}</h1>
          {siteInfo?.description && <p>{siteInfo.description}</p>}
        </div>
        <PostList
          posts={limitedPosts}
          showSummary={CONFIG.LINEAR_DOCS_LIST_SUMMARY}
          locale={locale}
        />
        <Pagination prefix='' page={page} totalPage={totalPage} />
      </div>
    </main>
  )
}

/**
 * Post list (page / category / tag routes).
 */
const LayoutPostList = props => {
  const { locale } = useGlobal()
  const router = useRouter()
  const { posts = [], postCount = 0, page = 1, category, tag } = props
  const { NOTION_CONFIG } = props
  const POSTS_PER_PAGE = siteConfig('POSTS_PER_PAGE', 12, NOTION_CONFIG)
  const totalPage = Math.ceil(postCount / POSTS_PER_PAGE)
  const prefix = getPagePrefix({ route: router?.route, category, tag })
  const limitedPosts = limitPosts(posts)

  let heading = locale?.COMMON?.ARTICLE_LIST || 'Articles'
  let eyebrow = null
  if (category) {
    heading = category
    eyebrow = locale?.COMMON?.CATEGORY || 'Category'
  } else if (tag) {
    heading = tag
    eyebrow = locale?.COMMON?.TAGS || 'Tag'
  }

  return (
    <main className='ld-content'>
      <div className='ld-article-col'>
        <div className='ld-page-head'>
          {eyebrow && <div className='ld-eyebrow'>{eyebrow}</div>}
          <h1>{heading}</h1>
          {postCount > 0 && (
            <p>
              {postCount} {locale?.COMMON?.POSTS || 'posts'}
            </p>
          )}
        </div>
        <PostList
          posts={limitedPosts}
          showSummary={CONFIG.LINEAR_DOCS_LIST_SUMMARY}
          locale={locale}
        />
        <Pagination prefix={prefix} page={page} totalPage={totalPage} />
      </div>
    </main>
  )
}

/**
 * Search results.
 */
const LayoutSearch = props => {
  const { locale } = useGlobal()
  const { posts = [], keyword } = props
  const limitedPosts = limitPosts(posts)

  useEffect(() => {
    if (isBrowser) {
      replaceSearchResult({
        doms: document.getElementById('ld-posts'),
        search: keyword,
        target: {
          element: 'span',
          className: 'ld-search-hit'
        }
      })
    }
  }, [keyword])

  return (
    <main className='ld-content'>
      <div className='ld-article-col'>
        <div className='ld-page-head'>
          <div className='ld-eyebrow'>{locale?.NAV?.SEARCH || 'Search'}</div>
          <h1>{keyword || locale?.NAV?.SEARCH || 'Search'}</h1>
          <p>
            {posts.length} {locale?.COMMON?.RESULT_OF_SEARCH || 'results'}
          </p>
        </div>
        <PostList
          posts={limitedPosts}
          showSummary={CONFIG.LINEAR_DOCS_LIST_SUMMARY}
          locale={locale}
        />
      </div>
    </main>
  )
}

/**
 * Archive: grouped by archive title (year / month), real posts only.
 */
const LayoutArchive = props => {
  const { locale } = useGlobal()
  const { archivePosts = {} } = props
  const sections = buildArchiveSections(archivePosts)
  return (
    <main className='ld-content'>
      <div className='ld-article-col'>
        <div className='ld-page-head'>
          <div className='ld-eyebrow'>{locale?.NAV?.ARCHIVE || 'Archive'}</div>
          <h1>{locale?.NAV?.ARCHIVE || 'Archive'}</h1>
        </div>
        {sections.length === 0 ? (
          <div className='ld-empty'>
            {locale?.COMMON?.NO_RESULTS_FOUND || 'Nothing here yet'}
          </div>
        ) : (
          <div className='ld-archive' id='ld-archive'>
            {sections.map(section => (
              <section className='ld-archive-year' key={section.key}>
                {section.label && (
                  <h2 className='ld-archive-year-label'>{section.label}</h2>
                )}
                {section.months.map(month => (
                  <div className='ld-archive-month' key={month.key}>
                    {month.label && (
                      <h3 className='ld-archive-month-label'>{month.label}</h3>
                    )}
                    <PostList
                      posts={limitPosts(month.posts)}
                      variant='archive'
                      showSummary={false}
                      locale={locale}
                    />
                  </div>
                ))}
              </section>
            ))}
          </div>
        )}
      </div>
    </main>
  )
}

/**
 * Category index: real category options with counts.
 */
const LayoutCategoryIndex = props => {
  const { locale } = useGlobal()
  const { categoryOptions = [] } = props
  return (
    <main className='ld-content'>
      <div className='ld-article-col'>
        <div className='ld-page-head'>
          <div className='ld-eyebrow'>
            {locale?.COMMON?.CATEGORY || 'Categories'}
          </div>
          <h1>{locale?.COMMON?.CATEGORY || 'Categories'}</h1>
        </div>
        <TaxonomyList
          items={categoryOptions}
          base='/category'
          locale={locale}
        />
      </div>
    </main>
  )
}

/**
 * Tag index: real tag options with counts.
 */
const LayoutTagIndex = props => {
  const { locale } = useGlobal()
  const { tagOptions = [] } = props
  return (
    <main className='ld-content'>
      <div className='ld-article-col'>
        <div className='ld-page-head'>
          <div className='ld-eyebrow'>{locale?.COMMON?.TAGS || 'Tags'}</div>
          <h1>{locale?.COMMON?.TAGS || 'Tags'}</h1>
        </div>
        <TaxonomyList items={tagOptions} base='/tag' locale={locale} />
      </div>
    </main>
  )
}

/**
 * Article / page detail.
 */
const LayoutSlug = props => {
  const { post, lock, validPassword } = props
  const { locale } = useGlobal()
  const router = useRouter()
  const waiting404 = siteConfig('POST_WAITING_TIME_FOR_404') * 1000

  useEffect(() => {
    if (!post) {
      const t = setTimeout(() => {
        if (isBrowser) {
          const article = document.querySelector(
            '#article-wrapper #notion-article'
          )
          if (!article) router.push('/404')
        }
      }, waiting404)
      return () => clearTimeout(t)
    }
  }, [post])

  if (!post) {
    return (
      <main className='ld-content'>
        <div className='ld-article-col'>
          <div className='ld-empty'>
            {locale?.COMMON?.LOADING_ARTICLE || 'Loading…'}
          </div>
        </div>
      </main>
    )
  }

  if (lock) {
    return (
      <main className='ld-content'>
        <div className='ld-article-col'>
          <Lock validPassword={validPassword} />
        </div>
      </main>
    )
  }

  return <ArticleDetail {...props} />
}

/**
 * Tools index: an independent placeholder page, linked from the rail footer.
 */
const LayoutTools = props => {
  const { locale } = useGlobal()
  return <ToolsPlaceholder locale={locale} />
}

/**
 * 404.
 */
const Layout404 = props => {
  const { locale } = useGlobal()
  const router = useRouter()
  useEffect(() => {
    const t = setTimeout(() => {
      if (isBrowser) {
        const article = document.getElementById('article-wrapper')
        if (!article) router.push('/')
      }
    }, 3000)
    return () => clearTimeout(t)
  }, [])
  return (
    <main className='ld-content'>
      <div className='ld-article-col'>
        <div className='ld-page-head'>
          <div className='ld-eyebrow'>404</div>
          <h1>{locale?.NAV?.PAGE_NOT_FOUND || 'Page not found'}</h1>
          <p>{locale?.NAV?.PAGE_NOT_FOUND_REDIRECT || 'Redirecting home…'}</p>
        </div>
      </div>
    </main>
  )
}

/* ---------- small helpers ---------- */

const limitPosts = posts => {
  if (!Array.isArray(posts)) return []
  const limit = CONFIG.LINEAR_DOCS_LIST_LIMIT
  if (!limit || limit <= 0) return posts
  return posts.slice(0, limit)
}

const TaxonomyList = ({ items = [], base, locale }) => {
  if (!Array.isArray(items) || items.length === 0) {
    return (
      <div className='ld-empty'>
        {locale?.COMMON?.NO_RESULTS_FOUND || 'Nothing here yet'}
      </div>
    )
  }
  return (
    <div className='ld-taxonomy'>
      {items
        .filter(item => item && item.name)
        .map(item => (
          <a key={item.name} href={`${base}/${encodeURIComponent(item.name)}`}>
            <span>{item.name}</span>
            {typeof item.count === 'number' && (
              <span className='ld-count'>{item.count}</span>
            )}
          </a>
        ))}
    </div>
  )
}

export {
  Layout404,
  LayoutArchive,
  LayoutBase,
  LayoutCategoryIndex,
  LayoutIndex,
  LayoutPostList,
  LayoutSearch,
  LayoutSlug,
  LayoutTagIndex,
  LayoutTools,
  CONFIG as THEME_CONFIG
}
