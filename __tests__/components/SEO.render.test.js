import React from 'react'
import { render } from '@testing-library/react'
import SEO from '@/components/SEO'

jest.mock('next/head', () => {
  const MockHead = ({ children }) => <>{children}</>
  MockHead.displayName = 'MockHead'
  return MockHead
})
jest.mock('next/router', () => ({ useRouter: () => ({ route: '/tools', locale: 'zh-CN' }) }))
jest.mock('@/lib/global', () => ({ useGlobal: () => ({ locale: {} }) }))
jest.mock('@/lib/config', () => ({
  siteConfig: (key, fallback) => ({
    PATH: '/', LINK: 'https://example.com', SUB_PATH: '', TITLE: 'Example Blog',
    FONT_URL: '', KEYWORDS: '', LANG: 'zh-CN', BLOG_FAVICON: '', AUTHOR: 'Author'
  }[key] ?? fallback)
}))
jest.mock('@/lib/utils', () => ({ isHttpLink: value => /^https?:/.test(value), loadExternalResource: jest.fn() }))

describe('SEO Head output', () => {
  it('renders /tools as an indexable directory with canonical, OG URL and real description', () => {
    const { container } = render(
      <SEO
        siteInfo={{
          title: 'Example Blog',
          description: 'Site description',
          link: 'https://example.com'
        }}
      />
    )
    const html = container.innerHTML
    expect(html).toContain('工具导航 | Example Blog')
    expect(html).not.toContain('noindex, follow')
    expect(html).toContain('follow, index')
    expect(html).toContain('https://example.com/tools')
    expect(html).toContain('网站流量分析、SEO 关键词')
    expect(html).not.toContain('结构占位')
    expect(html).toContain('twitter:description')
  })
})
