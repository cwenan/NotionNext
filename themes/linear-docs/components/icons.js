/**
 * Inline 16px SVG icons used across the Linear Docs theme chrome.
 *
 * All icons are geometric line glyphs drawn here (no Linear-owned or other
 * third-party artwork, no icon font, no external request). Each helper returns
 * a plain <svg> with aria-hidden so the adjacent text is the accessible name.
 */

const base = {
  viewBox: '0 0 16 16',
  width: 16,
  height: 16,
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.4,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
  focusable: 'false'
}

const wrap = children => (
  <svg {...base}>{children}</svg>
)

export const IconHome = () =>
  wrap(
    <>
      <path d='M2.8 7.4 8 2.8l5.2 4.6v5.8a1 1 0 0 1-1 1H3.8a1 1 0 0 1-1-1z' />
      <path d='M6.4 14.2V9.6h3.2v4.6' />
    </>
  )

export const IconDoc = () =>
  wrap(
    <>
      <path d='M3 2.8h7.2a2 2 0 0 1 2 2v8.4H5a2 2 0 0 1-2-2z' />
      <path d='M5.2 5.6h4.8M5.2 8h4.8M5.2 10.4h3' strokeWidth={1.3} />
    </>
  )

export const IconCompass = () =>
  wrap(
    <>
      <circle cx='8' cy='8' r='6' />
      <path d='m10.6 5.4-1.5 3.7-3.7 1.5 1.5-3.7z' strokeWidth={1.3} />
    </>
  )

export const IconGrid = () =>
  wrap(
    <>
      <rect x='2.6' y='2.6' width='4.4' height='4.4' rx='1' />
      <rect x='9' y='2.6' width='4.4' height='4.4' rx='1' />
      <rect x='2.6' y='9' width='4.4' height='4.4' rx='1' />
      <rect x='9' y='9' width='4.4' height='4.4' rx='1' />
    </>
  )

export const IconFolder = () =>
  wrap(
    <>
      <path d='M2.6 4.4a1 1 0 0 1 1-1h2.3l1.3 1.4h5.2a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H3.6a1 1 0 0 1-1-1z' />
    </>
  )

export const IconTag = () =>
  wrap(
    <>
      <path d='M7.8 2.6H13a.4.4 0 0 1 .4.4v5.2a1 1 0 0 1-.3.7l-4.9 4.9a1 1 0 0 1-1.4 0L2 9.4a1 1 0 0 1 0-1.4l4.9-4.9a1 1 0 0 1 .7-.3z' />
      <circle cx='10.4' cy='5.6' r={1} />
    </>
  )

export const IconArchive = () =>
  wrap(
    <>
      <rect x='2.6' y='3' width='10.8' height='3' rx='1' />
      <path d='M3.6 6v6.2a1 1 0 0 0 1 1h6.8a1 1 0 0 0 1-1V6M6.4 8.6h3.2' />
    </>
  )

export const IconInfo = () =>
  wrap(
    <>
      <circle cx='8' cy='8' r='6' />
      <path d='M8 7.2v3.6M8 5.1v.2' />
    </>
  )

export const IconMail = () =>
  wrap(
    <>
      <rect x='2.4' y='3.6' width='11.2' height='8.8' rx='1.6' />
      <path d='m3.2 4.6 4.8 3.8 4.8-3.8' />
    </>
  )

export const IconLink = () =>
  wrap(
    <>
      <path d='M6.6 9.4a2.8 2.8 0 0 0 4 0l2-2a2.8 2.8 0 0 0-4-4l-1 1' />
      <path d='M9.4 6.6a2.8 2.8 0 0 0-4 0l-2 2a2.8 2.8 0 0 0 4 4l1-1' />
    </>
  )

export const IconSearch = () =>
  wrap(
    <>
      <circle cx='7' cy='7' r='4.4' />
      <path d='m10.4 10.4 3 3' />
    </>
  )

export const IconMenu = () =>
  wrap(<path d='M3 4.4h10M3 8h10M3 11.6h10' />)

export const IconClose = () =>
  wrap(<path d='M4 4l8 8M12 4l-8 8' />)

export const IconArrowUp = () =>
  wrap(<path d='M8 13V3.4M4.2 7.2 8 3.4l3.8 3.8' />)

export const IconCopy = () =>
  wrap(
    <>
      <rect x='5.4' y='5.4' width='8' height='8' rx='1.6' />
      <path d='M10.6 5.4V3.8a1.4 1.4 0 0 0-1.4-1.4H3.8a1.4 1.4 0 0 0-1.4 1.4v5.4a1.4 1.4 0 0 0 1.4 1.4h1.6' />
    </>
  )

export const IconCheck = () => wrap(<path d='m3.4 8.4 3 3 6.2-6.6' />)

export const IconList = () =>
  wrap(
    <>
      <path d='M5 4.6h8M5 8h8M5 11.4h8' strokeWidth={1.3} />
      <circle cx='2.9' cy='4.6' r={0.7} fill='currentColor' stroke='none' />
      <circle cx='2.9' cy='8' r={0.7} fill='currentColor' stroke='none' />
      <circle cx='2.9' cy='11.4' r={0.7} fill='currentColor' stroke='none' />
    </>
  )

export const IconPen = () =>
  wrap(
    <>
      <path d='m3 12.4.8-2.6 6.5-6.5 2.4 2.4-6.5 6.5z' />
      <path d='m9.3 4.3 2.4 2.4' strokeWidth={1.3} />
    </>
  )

export const IconCalendar = () =>
  wrap(
    <>
      <rect x='2.6' y='3.4' width='10.8' height='10' rx='2' />
      <path d='M2.6 6.4h10.8M5.4 2.2v2.4M10.6 2.2v2.4' strokeWidth={1.3} />
    </>
  )

export const IconTools = () =>
  wrap(
    <>
      <path d='M9.9 3.4a2.9 2.9 0 0 0-3.7 3.7L3 10.3a1.7 1.7 0 0 0 2.4 2.4l3.2-3.2a2.9 2.9 0 0 0 3.7-3.7l-1.8 1.8-2.1-.6-.6-2.1z' />
      <path d='m9.6 9.6 3.1 3.1' strokeWidth={1.3} />
    </>
  )

/**
 * Pick a chrome icon for a navigation row from its type so the rail does not
 * depend on Notion page icons (which may be emoji or empty).
 */
export const navIconFor = kind => {
  switch (kind) {
    case 'home':
      return IconHome
    case 'category':
      return IconFolder
    case 'tag':
      return IconTag
    case 'archive':
      return IconArchive
    case 'search':
      return IconSearch
    case 'about':
      return IconInfo
    case 'contact':
      return IconMail
    case 'article':
      return IconDoc
    case 'tools':
      return IconTools
    default:
      return IconDoc
  }
}
