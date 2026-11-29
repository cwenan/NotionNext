import SmartLink from '@/components/SmartLink'
import { useGlobal } from '@/lib/global'
import { pageHref } from './pageUtils'

/**
 * Minimal numbered pagination for list routes. Links are real
 * `{prefix}/page/{n}` routes that already exist in layout-map.config.js.
 * Renders nothing when there is a single page.
 */
const Pagination = ({ prefix = '', page = 1, totalPage = 1 }) => {
  const { locale } = useGlobal()
  const total = Number(totalPage) || 1
  const current = Number(page) || 1
  if (total <= 1) return null

  // window of page numbers around the current page
  const windowSize = 2
  const pages = []
  const start = Math.max(1, current - windowSize)
  const end = Math.min(total, current + windowSize)
  for (let p = start; p <= end; p++) pages.push(p)

  return (
    <nav
      className='ld-pagination'
      aria-label={locale?.COMMON?.ARTICLE_LIST || 'Pagination'}>
      {current > 1 && (
        <SmartLink href={pageHref(prefix, current - 1)}>
          {locale?.PAGINATION?.PREV || 'Prev'}
        </SmartLink>
      )}
      {start > 1 && (
        <>
          <SmartLink href={pageHref(prefix, 1)}>1</SmartLink>
          {start > 2 && <span aria-hidden='true'>…</span>}
        </>
      )}
      {pages.map(p =>
        p === current ? (
          <span key={p} className='ld-current' aria-current='page'>
            {p}
          </span>
        ) : (
          <SmartLink key={p} href={pageHref(prefix, p)}>
            {p}
          </SmartLink>
        )
      )}
      {end < total && (
        <>
          {end < total - 1 && <span aria-hidden='true'>…</span>}
          <SmartLink href={pageHref(prefix, total)}>{total}</SmartLink>
        </>
      )}
      {current < total && (
        <SmartLink href={pageHref(prefix, current + 1)}>
          {locale?.PAGINATION?.NEXT || 'Next'}
        </SmartLink>
      )}
    </nav>
  )
}

export default Pagination
