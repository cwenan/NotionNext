import Link from 'next/link'
import BLOG from '@/blog.config'
import { siteConfig } from '@/lib/config'
import { fetchGlobalAllData } from '@/lib/db/SiteDataApi'
import { DynamicLayout } from '@/themes/theme'

const TOOLS_LAYOUT_THEME = 'linear-docs'

const resolveThemeName = themeValue => {
  if (!themeValue || typeof themeValue !== 'string') return BLOG.THEME
  const firstTheme = themeValue.split(',')[0].trim()
  return firstTheme || BLOG.THEME
}

/**
 * Generic `/tools` placeholder for themes that do not ship a LayoutTools.
 *
 * The theme stylesheets differ, so the fallback keeps its own minimal inline
 * presentation instead of borrowing theme-specific classes. It is semantic
 * (heading, section, link) and always leaves a way back to the blog.
 */
const ToolsFallback = ({ locale }) => {
  const title = locale?.NAV?.TOOLS || '工具导航'
  return (
    <main
      className='tools-page-fallback'
      style={{
        maxWidth: '48rem',
        margin: '0 auto',
        padding: '3rem 1.25rem',
        lineHeight: 1.7,
        fontFamily:
          'system-ui, -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif'
      }}
    >
      <h1 style={{ fontSize: '2rem', fontWeight: 700, margin: '0 0 1.25rem' }}>
        {title}
      </h1>
      <section aria-labelledby='tools-fallback-empty-title'>
        <h2
          id='tools-fallback-empty-title'
          style={{ fontSize: '1.25rem', fontWeight: 600, margin: '0 0 0.5rem' }}
        >
          工具入口待配置
        </h2>
        <p style={{ margin: '0 0 1.5rem' }}>
          当前尚未配置任何工具或外部链接，这一页只做结构占位。
        </p>
      </section>
      <Link href='/' style={{ color: '#2563eb', textDecoration: 'underline' }}>
        返回博客首页
      </Link>
    </main>
  )
}

/**
 * Independent tools page. It reuses the global site data (locale, site info,
 * nav config) but has no Notion content of its own.
 *
 * The Linear Docs theme renders an explicit placeholder through LayoutTools.
 * Every other theme gets the generic fallback above, because layoutName
 * fallback inside the theme loader is not guaranteed to resolve a tools page.
 */
const ToolsPage = props => {
  const theme = resolveThemeName(
    siteConfig('THEME', BLOG.THEME, props.NOTION_CONFIG)
  )
  if (theme === TOOLS_LAYOUT_THEME) {
    return <DynamicLayout theme={theme} layoutName='LayoutTools' {...props} />
  }
  return <ToolsFallback locale={props.locale} />
}

export async function getStaticProps({ locale }) {
  const props =
    (await fetchGlobalAllData({ from: 'tools-index', locale })) || {}
  delete props.allPages
  return {
    props,
    revalidate: process.env.EXPORT
      ? undefined
      : siteConfig(
          'NEXT_REVALIDATE_SECOND',
          BLOG.NEXT_REVALIDATE_SECOND,
          props.NOTION_CONFIG
        )
  }
}

export default ToolsPage
