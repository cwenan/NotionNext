import { useRouter } from 'next/router'
import { useEffect, useState } from 'react'
import { IconMenu, IconArrowUp, IconCopy, IconCheck } from './icons'

/**
 * Fixed 64px content topbar: mobile menu toggle, real-route breadcrumbs and
 * the article-page actions (back to top, copy article, share).
 *
 * Breadcrumbs are derived from the current route only — no fabricated
 * hierarchy. "Copy article" copies the article plain text to the clipboard
 * (no network); "share" copies the canonical path.
 */
const Topbar = ({
  locale,
  crumbs = [],
  showMenuButton = false,
  onOpenMenu,
  actions = {}
}) => {
  const { showTop = false, showCopy = false, onCopy, copyState } = actions
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(t)
  }, [copied])

  const handleCopy = async () => {
    try {
      const ok = await onCopy?.()
      if (ok) setCopied(true)
    } catch {
      /* ignore clipboard permission errors */
    }
  }

  return (
    <header className='ld-topbar'>
      {showMenuButton && (
        <button
          className='ld-icon-btn ld-menu-btn'
          id='ld-menu-toggle'
          type='button'
          aria-label={locale?.NAV?.NAVIGATOR || 'Menu'}
          aria-controls='ld-sidebar'
          onClick={onOpenMenu}>
          <IconMenu />
        </button>
      )}

      {crumbs.length > 0 && (
        <nav
          className='ld-crumbs'
          aria-label={locale?.NAV?.NAVIGATOR || 'Breadcrumb'}>
          {crumbs.map((crumb, index) => {
            const last = index === crumbs.length - 1
            const isParent = index === crumbs.length - 2
            return (
              <span
                key={index}
                className='ld-crumb-item'
                style={{ display: 'contents' }}>
                {index > 0 && (
                  <span
                    className={'ld-sep' + (isParent ? ' ld-sep-parent' : '')}
                    aria-hidden='true'>
                    /
                  </span>
                )}
                {crumb.href && !last ? (
                  <a
                    className={isParent ? 'ld-crumb-parent' : ''}
                    href={crumb.href}>
                    {crumb.name}
                  </a>
                ) : (
                  <span
                    className='ld-crumb-current'
                    aria-current={last ? 'page' : undefined}>
                    {crumb.name}
                  </span>
                )}
              </span>
            )
          })}
        </nav>
      )}

      <div className='ld-topbar-actions'>
        {showTop && (
          <button
            className='ld-icon-btn'
            type='button'
            aria-label={locale?.POST?.TOP || 'Back to top'}
            title={locale?.POST?.TOP || 'Back to top'}
            onClick={() =>
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }>
            <IconArrowUp />
          </button>
        )}
        {showCopy && (
          <button
            className='ld-pill'
            type='button'
            aria-label={locale?.MENU?.COPY || 'Copy'}
            onClick={() => {
              void handleCopy()
            }}>
            {copied ? <IconCheck /> : <IconCopy />}
            <span>
              {copied ? locale?.COMMON?.URL_COPIED || 'Copied' : locale?.MENU?.COPY || 'Copy'}
            </span>
          </button>
        )}
        {copyState === 'error' && (
          <span className='ld-sr-only' role='status'>
            copy failed
          </span>
        )}
      </div>
    </header>
  )
}

/**
 * Copy the visible article plain text. Returns true on success.
 */
export const copyArticleText = async articleId => {
  if (typeof document === 'undefined') return false
  const root = document.getElementById(articleId)
  const text = root?.innerText?.trim()
  if (!text) return false
  if (navigator?.clipboard?.writeText) {
    await navigator.clipboard.writeText(text)
    return true
  }
  return false
}

export default Topbar
