import { fetchGlobalAllData } from '@/lib/db/SiteDataApi'
import { getStaticProps } from '@/pages/page/[page]'

jest.mock('@/blog.config', () => ({
  __esModule: true,
  default: {
    THEME: 'linear-docs',
    NEXT_REVALIDATE_SECOND: 60
  }
}))

jest.mock('@/lib/config', () => ({
  siteConfig: (key, fallback, notionConfig) =>
    notionConfig?.[key] ??
    ({ POST_LIST_PREVIEW: false, POSTS_PER_PAGE: 20 }[key] ?? fallback)
}))

jest.mock('@/lib/db/SiteDataApi', () => ({
  fetchGlobalAllData: jest.fn(),
  getPostBlocks: jest.fn()
}))

jest.mock('@/lib/db/notion/getPostBlocks', () => ({
  formatNotionBlock: jest.fn(value => value)
}))

jest.mock('@/lib/utils/notion.util', () => ({
  adapterNotionBlockMap: jest.fn(value => value)
}))

describe('/page/[page] pagination props', () => {
  it('preserves the full post count while slicing a later page', async () => {
    const allPages = Array.from({ length: 41 }, (_, index) => ({
      id: `post-${index + 1}`,
      slug: `post-${index + 1}`,
      title: `Post ${index + 1}`,
      type: 'Post',
      status: 'Published'
    }))
    fetchGlobalAllData.mockResolvedValue({
      allPages,
      NOTION_CONFIG: { POSTS_PER_PAGE: 20 }
    })

    const result = await getStaticProps({
      params: { page: '2' },
      locale: 'zh-CN'
    })

    expect(result.props.page).toBe('2')
    expect(result.props.postCount).toBe(41)
    expect(result.props.posts).toHaveLength(20)
    expect(result.props.posts[0].id).toBe('post-21')
    expect(result.props.posts[19].id).toBe('post-40')
    expect(result.props).not.toHaveProperty('allPages')
  })
})
