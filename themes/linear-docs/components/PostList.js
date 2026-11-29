import SmartLink from '@/components/SmartLink'
import { useGlobal } from '@/lib/global'
import { postHref, postSummary } from './pageUtils'
import { IconDoc } from './icons'

/**
 * Restrained documentation-style post list used by index / list / search /
 * archive layouts. Rows are ordinary links to real post hrefs; the summary is
 * the author's own summary when present.
 */
const PostList = ({ posts = [], showSummary = true, locale: localeProp }) => {
  const { locale } = useGlobal()
  const L = localeProp || locale
  if (!posts || posts.length === 0) {
    return (
      <div className='ld-empty' id='ld-posts-empty'>
        {L?.COMMON?.NO_RESULTS_FOUND || 'Nothing here yet'}
      </div>
    )
  }
  return (
    <div className='ld-list' id='ld-posts'>
      {posts.map(post => {
        const href = postHref(post)
        if (!href) return null
        const summary = postSummary(post)
        return (
          <SmartLink key={post.id || href} href={href} className='ld-list-item'>
            <div className='ld-list-title'>
              <IconDoc />
              <span>{post.title}</span>
            </div>
            {showSummary && summary && (
              <p className='ld-list-summary'>{summary}</p>
            )}
            {(post.publishDay || post.lastEditedDay) && (
              <div className='ld-list-meta'>
                {post.publishDay && <span>{post.publishDay}</span>}
                {post.category && (
                  <span>
                    {Array.isArray(post.category)
                      ? post.category.join(', ')
                      : post.category}
                  </span>
                )}
              </div>
            )}
          </SmartLink>
        )
      })}
    </div>
  )
}

export default PostList
