import { uuidToId } from 'notion-utils'
import { useCallback, useEffect, useRef, useState } from 'react'
import { IconList, IconClose } from './icons'

/**
 * Table of contents built from the real Notion heading list (`post.toc`).
 *
 * Two presentations share one scroll-spy:
 *  - the sticky right-hand `<nav>` for wide screens, and
 *  - a mobile drawer opened by a floating button.
 * It only renders when there is at least one heading, and hides (rather than
 * compressing the article) via CSS below the TOC breakpoint.
 */
const Toc = ({ toc, locale, mobileTitle }) => {
  const [activeId, setActiveId] = useState(null)
  const idsRef = useRef([])
  const rafRef = useRef(null)
  const activeIdRef = useRef(null)

  const items = Array.isArray(toc) ? toc.filter(t => t && t.id) : []
  idsRef.current = items.map(item => uuidToId(item.id))

  const spy = useCallback(() => {
    if (rafRef.current) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      const sections = document.querySelectorAll(
        '#theme-linear-docs .ld-prose .notion-h'
      )
      let current = activeIdRef.current
      let prevBottom = null
      for (let i = 0; i < sections.length; i++) {
        const el = sections[i]
        const id = el.getAttribute('data-id')
        const bbox = el.getBoundingClientRect()
        const offset = prevBottom == null ? 120 : Math.max(40, (bbox.top - prevBottom) / 4)
        if (bbox.top - offset < 0) {
          current = id
          prevBottom = bbox.bottom
          continue
        }
        break
      }
      if (current !== activeIdRef.current) {
        activeIdRef.current = current
        setActiveId(current)
      }
    })
  }, [])

  useEffect(() => {
    activeIdRef.current = activeId
  }, [activeId])

  useEffect(() => {
    if (items.length === 0) return
    const handler = () => spy()
    window.addEventListener('scroll', handler, { passive: true })
    spy()
    return () => {
      window.removeEventListener('scroll', handler)
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
    }
  }, [items.length, spy])

  if (items.length === 0) return null

  return (
    <>
      <nav
        className='ld-toc'
        aria-label={locale?.COMMON?.TABLE_OF_CONTENTS || 'Table of contents'}>
        <div className='ld-toc-inner'>
          <ul className='ld-toc-list'>
            {items.map(item => {
              const id = uuidToId(item.id)
              const indent = Math.min(item.indentLevel || 0, 3)
              return (
                <li key={id}>
                  <a
                    href={`#${id}`}
                    className={indent > 0 ? `ld-toc-indent-${indent}` : undefined}
                    aria-current={activeId === id ? 'true' : undefined}>
                    {item.text}
                  </a>
                </li>
              )
            })}
          </ul>
        </div>
      </nav>
      <MobileToc items={items} locale={locale} mobileTitle={mobileTitle} />
    </>
  )
}

const MobileToc = ({ items, locale, mobileTitle }) => {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!open) return
    const onKey = e => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <>
      <button
        className='ld-toc-fab'
        type='button'
        aria-label={locale?.COMMON?.TABLE_OF_CONTENTS || 'Table of contents'}
        onClick={() => setOpen(true)}>
        <IconList />
      </button>
      {open && (
        <div
          className='ld-backdrop'
          role='presentation'
          onClick={() => setOpen(false)}
        />
      )}
      <nav
        className={'ld-toc-drawer' + (open ? ' ld-toc-drawer-open' : '')}
        aria-label={locale?.COMMON?.TABLE_OF_CONTENTS || 'Table of contents'}
        aria-hidden={!open}>
        <div className='ld-toc-drawer-head'>
          <span>{mobileTitle || locale?.COMMON?.TABLE_OF_CONTENTS || 'Contents'}</span>
          <button
            className='ld-icon-btn'
            type='button'
            aria-label={locale?.PAGINATION?.PREV || 'Close'}
            onClick={() => setOpen(false)}>
            <IconClose />
          </button>
        </div>
        <ul className='ld-toc-list'>
          {items.map(item => {
            const id = uuidToId(item.id)
            const indent = Math.min(item.indentLevel || 0, 3)
            return (
              <li key={id}>
                <a
                  href={`#${id}`}
                  className={indent > 0 ? `ld-toc-indent-${indent}` : undefined}
                  onClick={() => setOpen(false)}>
                  {item.text}
                </a>
              </li>
            )
          })}
        </ul>
      </nav>
    </>
  )
}

export default Toc
