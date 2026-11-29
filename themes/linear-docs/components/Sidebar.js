import SmartLink from '@/components/SmartLink'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/router'
import { IconSearch, navIconFor } from './icons'
import { buildFooterLinks, buildRailGroups, isActiveHref } from './navData'
import WechatFollow from './WechatFollow'

/**
 * Left documentation rail: brand bar + search disclosure + scrollable body
 * (grouped nav tree + WeChat follow card) + a single tools footer entry.
 *
 * Renders only real routes/data (see navData.js). On small screens the whole
 * rail becomes an off-canvas drawer controlled by the menu button in the
 * content topbar; on wide screens it is the fixed 280px column.
 */
const Sidebar = ({
  open,
  onClose,
  locale,
  siteInfo,
  customMenu,
  customNav,
  useCustomMenu,
  categoryOptions,
  tagOptions,
  config,
  siteTitle
}) => {
  const router = useRouter()
  const currentPath = router?.asPath || '/'
  const [searchOpen, setSearchOpen] = useState(false)
  const [query, setQuery] = useState('')
  const searchInputRef = useRef(null)
  const searchBtnRef = useRef(null)

  const groups = useMemo(
    () =>
      buildRailGroups({
        locale,
        customMenu,
        customNav,
        useCustomMenu,
        categoryOptions,
        tagOptions,
        config
      }),
    [
      locale,
      customMenu,
      customNav,
      useCustomMenu,
      categoryOptions,
      tagOptions,
      config
    ]
  )

  const footerLinks = useMemo(
    () => buildFooterLinks({ locale, config }),
    [locale, config]
  )

  // Filter rows by the search query (client-side only, no request).
  const filteredGroups = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return groups
    return groups
      .map(group => ({
        ...group,
        rows: group.rows.filter(row => row.name.toLowerCase().includes(q))
      }))
      .filter(group => group.rows.length > 0)
  }, [groups, query])

  const matchCount = filteredGroups.reduce(
    (sum, group) => sum + group.rows.length,
    0
  )

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus()
  }, [searchOpen])

  const closeSearch = () => {
    setSearchOpen(false)
    setQuery('')
    searchBtnRef.current?.focus()
  }

  const onSearchKeyDown = e => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      closeSearch()
    }
  }

  const brandName = siteInfo?.title || siteTitle || 'Home'

  return (
    <>
      <aside className='ld-sidebar' id='ld-sidebar' aria-label={brandName}>
        <div className='ld-brandbar'>
          <SmartLink href='/' className='ld-brand' onClick={onClose}>
            {siteInfo?.icon && (
              // site icon is real site data; decorative next to the text name
              <img
                className='ld-brand-icon'
                src={siteInfo.icon}
                alt=''
                aria-hidden='true'
              />
            )}
            <span className='ld-brand-name'>{brandName}</span>
          </SmartLink>

          <button
            ref={searchBtnRef}
            className='ld-icon-btn ld-search-btn'
            type='button'
            aria-expanded={searchOpen}
            aria-controls='ld-search-panel'
            aria-label={locale?.NAV?.SEARCH || 'Search'}
            title={locale?.NAV?.SEARCH || 'Search'}
            onClick={() => setSearchOpen(v => !v)}>
            <IconSearch />
          </button>

          <div
            className='ld-search-panel'
            id='ld-search-panel'
            hidden={!searchOpen}>
            <label className='ld-sr-only' htmlFor='ld-site-search'>
              {locale?.NAV?.SEARCH || 'Search'}
            </label>
            <input
              ref={searchInputRef}
              id='ld-site-search'
              type='search'
              placeholder={locale?.NAV?.SEARCH || 'Search'}
              autoComplete='off'
              spellCheck='false'
              value={query}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={onSearchKeyDown}
            />
            {query.trim() && matchCount === 0 && (
              <p className='ld-search-empty'>
                {locale?.COMMON?.NO_RESULTS_FOUND || 'No results'}
              </p>
            )}
          </div>
        </div>

        <div className='ld-rail-body'>
          <nav
            className='ld-rail-scroll'
            id='ld-rail-scroll'
            aria-label={config?.LINEAR_DOCS_NAV_LABEL || 'Documentation'}>
            {filteredGroups.length === 0 && (
              <div className='ld-rail-group'>
                <div className='ld-rail-label'>
                  {locale?.COMMON?.NO_RESULTS_FOUND || 'No results'}
                </div>
              </div>
            )}
            {filteredGroups.map(group => (
              <div
                className={
                  'ld-rail-group' + (group.primary ? ' ld-rail-group-primary' : '')
                }
                key={group.key}>
                {group.label &&
                  (group.labelHref ? (
                    <SmartLink
                      href={group.labelHref}
                      className='ld-rail-label ld-rail-label-link'
                      target={group.labelTarget || undefined}
                      onClick={onClose}
                      aria-current={
                        isActiveHref(group.labelHref, currentPath)
                          ? 'page'
                          : undefined
                      }>
                      {group.label}
                    </SmartLink>
                  ) : (
                    <div className='ld-rail-label'>{group.label}</div>
                  ))}
                <ul className='ld-rail-list'>
                  {group.rows.map(row => (
                    <RailRow
                      key={row.key}
                      row={row}
                      currentPath={currentPath}
                      onNavigate={onClose}
                    />
                  ))}
                </ul>
              </div>
            ))}
          </nav>

          <WechatFollow />
        </div>

        {footerLinks.length > 0 && (
          <nav className='ld-rail-footer' aria-label={brandName}>
            {footerLinks.map(link => {
              const Icon = navIconFor(link.icon)
              return (
                <SmartLink
                  key={link.key}
                  href={link.href}
                  onClick={onClose}
                  aria-current={
                    isActiveHref(link.href, currentPath) ? 'page' : undefined
                  }>
                  {Icon && <Icon />}
                  <span>{link.name}</span>
                </SmartLink>
              )
            })}
          </nav>
        )}
      </aside>

      {open && <div className='ld-backdrop' role='presentation' onClick={onClose} />}
    </>
  )
}

const RailRow = ({ row, currentPath, onNavigate }) => {
  const Icon = navIconFor(row.icon)
  const active = isActiveHref(row.href, currentPath)
  return (
    <li>
      <SmartLink
        href={row.href}
        target={row.target || undefined}
        onClick={onNavigate}
        aria-current={active ? 'page' : undefined}>
        {Icon && <Icon />}
        <span className='ld-row-text'>{row.name}</span>
      </SmartLink>
    </li>
  )
}

export default Sidebar
