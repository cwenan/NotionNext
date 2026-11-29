import SmartLink from '@/components/SmartLink'
import { useGlobal } from '@/lib/global'
import { postHref, postSummary } from './pageUtils'
import { IconDoc } from './icons'

/**
 * Real archive keys are produced by pages/archive as `yyyy-MM`. Anything else
 * is treated as an undated bucket so the layout never prints a fabricated
 * `NaN-NaN` year/month heading.
 */
const YEAR_MONTH_KEY = /^([0-9]{4})-([0-9]{2})$/

/**
 * Group the archive page's `archivePosts` map into year sections that hold
 * month groups, preserving the data layer's existing order. Keys that are not
 * a real `yyyy-MM` value keep their posts but render without a year/month
 * heading.
 *
 * @param {Record<string, Array>} archivePosts
 * @returns {Array<{key:string, label:string, months:Array<{key:string,label:string,posts:Array}>}>}
 */
export const buildArchiveSections = archivePosts => {
  if (!archivePosts || typeof archivePosts !== 'object') return []
  const order = []
  const byYear = new Map()

  Object.keys(archivePosts).forEach(rawKey => {
    const posts = Array.isArray(archivePosts[rawKey]) ? archivePosts[rawKey] : []
    if (posts.length === 0) return

    const match = YEAR_MONTH_KEY.exec(rawKey)
    const yearKey = match ? match[1] : '__undated__'
    if (!byYear.has(yearKey)) {
      byYear.set(yearKey, {
        key: yearKey,
        label: match ? match[1] : '',
        months: []
      })
      order.push(yearKey)
    }

    byYear.get(yearKey).months.push({
      key: `month-${rawKey}`,
      label: match ? rawKey : '',
      posts
    })
  })

  return order.map(yearKey => byYear.get(yearKey))
}

/**
 * The real date shown in the archive's date column. Never invents a value:
 * missing data yields an empty string so the row keeps its alignment.
 */
export const archivePostDate = post => {
  if (!post) return ''
  return post.publishDay || post.lastEditedDay || ''
}

/**
 * Post list used by index / list / search / archive layouts. The default
 * editorial variant keeps the title + author summary + meta hierarchy; the
 * archive variant is a compact date + title index row with no summary.
 */
const PostList = ({
  posts = [],
  showSummary = true,
  locale: localeProp,
  variant = 'editorial'
}) => {
  const { locale } = useGlobal()
  const L = localeProp || locale
  const isArchive = variant === 'archive'
  if (!posts || posts.length === 0) {
    return (
      <div className='ld-empty' id='ld-posts-empty'>
        {L?.COMMON?.NO_RESULTS_FOUND || 'Nothing here yet'}
      </div>
    )
  }
  return (
    <div
      className={isArchive ? 'ld-list ld-archive-list' : 'ld-list'}
      id={isArchive ? undefined : 'ld-posts'}>
      {posts.map(post => {
        const href = postHref(post)
        if (!href) return null
        if (isArchive) {
          const date = archivePostDate(post)
          return (
            <SmartLink
              key={post.id || href}
              href={href}
              className='ld-list-item ld-archive-item'>
              {date ? (
                <span className='ld-archive-date'>{date}</span>
              ) : (
                <span
                  className='ld-archive-date ld-archive-date-empty'
                  aria-hidden='true'
                />
              )}
              <span className='ld-archive-title'>{post.title}</span>
            </SmartLink>
          )
        }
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
