import Head from 'next/head'

/**
 * Theme-scoped font loading.
 *
 * Introduces the exact font resources the approved baseline uses — real Inter
 * (Latin) and Noto Sans SC (Chinese), both SIL OFL 1.1, served by
 * fonts.googleapis.com / fonts.gstatic.com (the same provider already listed in
 * conf/font.config.js FONT_URL). This renders only while the linear-docs theme
 * is active, so no other theme and no global FONT_URL is touched.
 *
 * The only external requests this theme creates are this stylesheet and the
 * woff2 subsets it references. If they are unreachable, the CSS font stack in
 * style.js falls back to system families with identical geometry.
 */
const Fonts = () => (
  <Head>
    <link rel='preconnect' href='https://fonts.googleapis.com' />
    <link
      rel='preconnect'
      href='https://fonts.gstatic.com'
      crossOrigin='anonymous'
    />
    <link
      rel='stylesheet'
      href='https://fonts.googleapis.com/css2?family=Inter:wght@100..900&family=Noto+Sans+SC:wght@100..900&display=swap'
    />
  </Head>
)

export default Fonts
