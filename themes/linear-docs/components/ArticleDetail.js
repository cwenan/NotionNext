import Comment from '@/components/Comment'
import LazyImage from '@/components/LazyImage'
import NotionIcon from '@/components/NotionIcon'
import NotionPage from '@/components/NotionPage'
import WordCount from '@/components/WordCount'
import SmartLink from '@/components/SmartLink'
import { siteConfig } from '@/lib/config'
import { useGlobal } from '@/lib/global'
import dynamic from 'next/dynamic'
import { useMemo } from 'react'
import { getPageTableOfContents } from '@/lib/db/notion/getPageTableOfContents'
import CONFIG from '../config'
import Toc from './Toc'

// The shared share bar is expected to be rendered client-only (it reads the
// current URL and clipboard). Linear Docs keeps that behaviour but narrows the
// service list at the call site instead of changing the global share config.
//
// Note: the existing QrCode component loads qrcodejs from a CDN
// (cdnjs.cloudflare.com) at hover time; the project has no local QR dependency,
// so this reuses the site's existing scan-share mechanism rather than adding a
// new dependency or a third-party request of our own.
const ShareButtons = dynamic(() => import('@/components/ShareButtons'), {
  ssr: false
})

/**
 * Documentation-style article page.
 *
 * Reuses the shared NotionPage / NotionRenderer path for the body (so Notion
 * blocks, heading anchors, equations, code, embeds and the shared SEO all
 * behave exactly as on other themes) and the shared Comment / ShareButtons
 * components. Layout is the approved 650px article column with an optional
 * 250px sticky TOC.
 */
export default function ArticleDetail(props) {
  const { post, prev, next } = props
  const { locale } = useGlobal()
  const showArticleInfo = siteConfig(
    'LINEAR_DOCS_ARTICLE_INFO',
    null,
    CONFIG
  )

  // Derive the TOC from the real Notion block map so it is available on the
  // first render (the slug route only attaches `post.toc` in a client effect,
  // and `post.content` is stripped before it reaches the client). Prefer an
  // already-attached toc when present.
  const toc = useMemo(() => {
    if (Array.isArray(post?.toc) && post.toc.length > 0) return post.toc
    const blockMap = post?.blockMap
    if (!blockMap?.block || !post?.id) return []
    try {
      const content =
        Array.isArray(post.content) && post.content.length > 0
          ? post.content
          : Object.keys(blockMap.block).filter(
              key => blockMap.block[key]?.value?.parent_id === post.id
            )
      return getPageTableOfContents({ ...post, content }, blockMap)
    } catch {
      return []
    }
  }, [post])

  const category = Array.isArray(post?.category)
    ? post.category[0]
    : post?.category

  const coverVisible = siteConfig(
    'LINEAR_DOCS_POST_COVER',
    null,
    CONFIG
  )

  // Mirror ShareBar's enable rule (POST_SHARE_BAR_ENABLE + Post type) without
  // changing the shared component, then pass a theme-local service override.
  const shareEnabled = useMemo(() => {
    try {
      return (
        Boolean(JSON.parse(siteConfig('POST_SHARE_BAR_ENABLE'))) &&
        post?.type === 'Post'
      )
    } catch {
      return false
    }
  }, [post])

  return (
    <main className='ld-content'>
      <div className='ld-article-col'>
        <article id='article-body' aria-labelledby='ld-article-title'>
          {showArticleInfo && (
            <header>
              {coverVisible && post?.pageCover && post?.type !== 'Page' && (
                <LazyImage
                  alt={post.title}
                  src={post.pageCover}
                  className='ld-cover'
                />
              )}

              <h1 id='ld-article-title'>
                {siteConfig('POST_TITLE_ICON') && (
                  <NotionIcon icon={post.pageIcon} />
                )}
                {post.title}
              </h1>

              <div className='ld-meta'>
                {post?.type !== 'Page' && post?.publishDay && (
                  <span>{post.publishDay}</span>
                )}
                {post?.type !== 'Page' && post?.wordCount ? (
                  <WordCount
                    wordCount={post.wordCount}
                    readTime={post.readTime}
                  />
                ) : null}
                {category && (
                  <SmartLink href={`/category/${encodeURIComponent(category)}`}>
                    {category}
                  </SmartLink>
                )}
              </div>
            </header>
          )}

          <div className='ld-prose' id='article-wrapper'>
            {post && <NotionPage post={post} />}
          </div>
        </article>

        <div className='ld-article-foot'>
          {/* 标签 */}
          {post?.type === 'Post' &&
            Array.isArray(post.tagItems) &&
            post.tagItems.length > 0 && (
              <div className='ld-tag-list'>
                {post.tagItems.map(tag => (
                  <SmartLink
                    key={tag.name}
                    href={`/tag/${encodeURIComponent(tag.name)}`}>
                    {tag.name}
                  </SmartLink>
                ))}
              </div>
            )}

          {/* 分享：Linear Docs 仅保留微信扫码分享 */}
          {shareEnabled && (
            <div className='ld-share' id='ld-article-share'>
              <span className='ld-share-label'>
                {locale?.COMMON?.SHARE || 'Share'}
              </span>
              <ShareButtons post={post} services={['wechat']} />
            </div>
          )}

          {/* 上一篇 / 下一篇 */}
          {(prev || next) && (
            <div className='ld-prev-next'>
              {prev && (
                <SmartLink href={prev.href || `/${prev.slug}`}>
                  <span className='ld-pn-label'>
                    {locale?.COMMON?.PREV_POST || 'Previous'}
                  </span>
                  <span className='ld-pn-title'>{prev.title}</span>
                </SmartLink>
              )}
              {next && (
                <SmartLink
                  href={next.href || `/${next.slug}`}
                  className='ld-pn-next'>
                  <span className='ld-pn-label'>
                    {locale?.COMMON?.NEXT_POST || 'Next'}
                  </span>
                  <span className='ld-pn-title'>{next.title}</span>
                </SmartLink>
              )}
            </div>
          )}

          {/* 评论 */}
          <div className='ld-comments'>
            <Comment frontMatter={post} />
          </div>
        </div>
      </div>

      {siteConfig('LINEAR_DOCS_TOC', null, CONFIG) && (
        <Toc
          toc={toc}
          locale={locale}
          mobileTitle={locale?.COMMON?.TABLE_OF_CONTENTS}
        />
      )}
    </main>
  )
}
