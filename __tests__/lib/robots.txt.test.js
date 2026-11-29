import fs from 'fs'
import { generateRobotsTxt, getRobotsTxtContent } from '@/lib/utils/robots.txt'
import { siteConfig } from '@/lib/config'

jest.mock('@/lib/config', () => ({
  siteConfig: jest.fn((key, defaultVal, extendConfig = {}) => {
    if (key === 'LINK' && extendConfig?.LINK) {
      return extendConfig.LINK
    }
    return defaultVal
  })
}))

describe('robots.txt', () => {
  beforeEach(() => {
    siteConfig.mockClear()
  })

  it('uses the same LINK config and normalization as SEO/sitemap', () => {
    const content = getRobotsTxtContent({
      siteInfo: { link: 'https://fallback.example.com' },
      NOTION_CONFIG: { LINK: 'https://www.example.com///' }
    })

    expect(siteConfig).toHaveBeenCalledWith(
      'LINK',
      'https://fallback.example.com',
      { LINK: 'https://www.example.com///' }
    )
    expect(content).toContain('Host: https://www.example.com')
    expect(content).toContain('Sitemap: https://www.example.com/sitemap.xml')
    expect(content).not.toContain('https://www.example.com///')
  })

  it('keeps crawl access and does not Disallow search pages', () => {
    const content = getRobotsTxtContent({
      NOTION_CONFIG: { LINK: 'https://example.com' }
    })

    expect(content).toContain('User-agent: *')
    expect(content).toContain('Allow: /')
    expect(content).not.toContain('Disallow: /search')
    expect(content).not.toContain('Disallow: /')
  })

  it('falls back to siteInfo.link when no NOTION_CONFIG LINK exists', () => {
    const content = getRobotsTxtContent({
      siteInfo: { link: 'https://fallback.example.com/' }
    })

    expect(content).toContain('Sitemap: https://fallback.example.com/sitemap.xml')
  })

  it('omits Host and Sitemap when no link is available', () => {
    siteConfig.mockReturnValueOnce('')
    const content = getRobotsTxtContent({})

    expect(content).toContain('User-agent: *')
    expect(content).toContain('Allow: /')
    expect(content).not.toContain('Host:')
    expect(content).not.toContain('Sitemap:')
  })

  it('writes the generated content into public/robots.txt', () => {
    const mkdirSpy = jest.spyOn(fs, 'mkdirSync').mockImplementation(() => {})
    const writeSpy = jest.spyOn(fs, 'writeFileSync').mockImplementation(() => {})

    generateRobotsTxt({
      NOTION_CONFIG: { LINK: 'https://example.com' }
    })

    expect(mkdirSpy).toHaveBeenCalledWith('./public', { recursive: true })
    expect(writeSpy).toHaveBeenCalledWith(
      './public/robots.txt',
      expect.stringContaining('Sitemap: https://example.com/sitemap.xml')
    )

    mkdirSpy.mockRestore()
    writeSpy.mockRestore()
  })
})
