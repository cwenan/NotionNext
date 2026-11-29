import BLOG from '@/blog.config'
import fs from 'fs'
import { siteConfig } from '../config'
import {
  buildSitemapLoc,
  buildSitemapPostEntry,
  escapeSitemapXml,
  normalizeSitemapBaseUrl
} from '../sitemap-utils'

/**
 * 生成站点地图
 * 与动态 sitemap 使用同一套收录/日期策略：
 * 静态发现页不写构建当天；文章优先 lastEditedDate，
 * 缺失/无效时退回真实 publishDate / date.start_date，否则省略 lastmod。
 * @param {*} param0
 */
export function generateSitemapXml({ allPages, NOTION_CONFIG }) {
  const link = normalizeSitemapBaseUrl(
    siteConfig('LINK', BLOG.LINK, NOTION_CONFIG)
  )
  const statusPublish = BLOG.NOTION_PROPERTY_NAME.status_publish
  const urls = [
    {
      loc: buildSitemapLoc({ baseUrl: link }),
      changefreq: 'daily',
      priority: 1.0
    },
    {
      loc: buildSitemapLoc({ baseUrl: link, slug: 'archive' }),
      changefreq: 'daily',
      priority: 1.0
    },
    {
      loc: buildSitemapLoc({ baseUrl: link, slug: 'category' }),
      changefreq: 'daily'
    },
    {
      loc: buildSitemapLoc({ baseUrl: link, slug: 'tag' }),
      changefreq: 'daily'
    }
  ].filter(item => Boolean(item?.loc))

  // 循环页面生成
  allPages?.forEach(post => {
    const entry = buildSitemapPostEntry({
      baseUrl: link,
      post,
      statusPublish,
      changefreq: 'daily'
    })
    if (entry) urls.push(entry)
  })

  const xml = createSitemapXml(urls)
  try {
    fs.writeFileSync('sitemap.xml', xml)
    fs.writeFileSync('./public/sitemap.xml', xml)
  } catch (error) {
    console.warn('无法写入文件', error)
  }
}

/**
 * 生成站点地图
 * @param {*} urls
 * @returns
 */
function createSitemapXml(urls) {
  let urlsXml = ''
  urls.forEach(u => {
    const lastmodXml = u.lastmod
      ? `\n    <lastmod>${escapeSitemapXml(u.lastmod)}</lastmod>`
      : ''
    urlsXml += `<url>
    <loc>${escapeSitemapXml(u.loc)}</loc>${lastmodXml}
    <changefreq>${escapeSitemapXml(u.changefreq)}</changefreq>
    </url>
    `
  })

  return `
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
    xmlns:news="http://www.google.com/schemas/sitemap-news/0.9"
    xmlns:xhtml="http://www.w3.org/1999/xhtml"
    xmlns:mobile="http://www.google.com/schemas/sitemap-mobile/1.0"
    xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
    ${urlsXml}
    </urlset>
    `
}
