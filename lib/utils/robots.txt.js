import BLOG from '@/blog.config'
import { siteConfig } from '../config'
import { normalizeSitemapBaseUrl } from '../sitemap-utils'
import fs from 'fs'

/**
 * 生成 robots.txt 内容
 * 地址来源与 SEO / sitemap 保持一致：siteConfig('LINK', fallback, NOTION_CONFIG) + 归一化。
 * 保留允许抓取策略，不 Disallow 搜索结果页（noindex 才能被爬虫看到）。
 */
export const getRobotsTxtContent = ({
  siteInfo,
  NOTION_CONFIG
} = {}) => {
  const LINK = normalizeSitemapBaseUrl(
    siteConfig('LINK', siteInfo?.link || BLOG.LINK, NOTION_CONFIG)
  )

  const lines = ['# *', 'User-agent: *', 'Allow: /']

  if (LINK) {
    lines.push(
      '',
      '# Host',
      `Host: ${LINK}`,
      '',
      '# Sitemaps',
      `Sitemap: ${LINK}/sitemap.xml`
    )
  }

  return `${lines.join('\n')}\n`
}

export function generateRobotsTxt(props) {
  const content = getRobotsTxtContent(props)
  try {
    fs.mkdirSync('./public', { recursive: true })
    fs.writeFileSync('./public/robots.txt', content)
  } catch (error) {
    // 在vercel运行环境是只读的，这里会报错；
    // 但在vercel编译阶段、或VPS等其他平台这行代码会成功执行
  }
}
