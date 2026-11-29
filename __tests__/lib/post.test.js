import { processPostData } from '@/lib/utils/post'

jest.mock('@/blog.config', () => ({ LINK: 'https://example.com', AUTHOR: 'Author', ALGOLIA_APP_ID: '' }))
jest.mock('@/lib/config', () => ({ siteConfig: (_key, fallback) => fallback }))
jest.mock('@/lib/plugins/algolia', () => ({ uploadDataToAlgolia: jest.fn() }))
jest.mock('@/lib/db/notion/getPageContentText', () => ({ getPageContentText: jest.fn(() => '真实正文内容\n第二行') }))
jest.mock('@/lib/db/notion/getPageTableOfContents', () => ({ getPageTableOfContents: jest.fn(() => []) }))
jest.mock('@/lib/plugins/wordCount', () => ({ countWords: jest.fn(() => ({ wordCount: 3, readTime: 1 })) }))
jest.mock('@/lib/utils/originalityProof', () => ({
  applyOriginalityProofRecord: jest.fn(value => value),
  createOriginalityProof: jest.fn(() => ({})),
  isOriginalityProofEnabled: jest.fn(() => false),
  getOriginalityProofManifest: jest.fn(() => Promise.resolve({ enabled: false, record: null, recordProof: jest.fn() }))
}))

const makeProps = extra => ({ post: { id: 'post-1', blockMap: { block: {} }, ...extra }, allPages: [] })

describe('processPostData SEO excerpt', () => {
  it('generates summaryText from public post body without changing author summary', async () => {
    const props = makeProps({ summary: '' })
    await processPostData(props)
    expect(props.post.summaryText).toBe('真实正文内容 第二行')
    expect(props.post.summary).toBe('')
    expect(props.post.wordCount).toBe(3)
    expect(props.post.readTime).toBe(1)
  })

  it('does not generate summaryText for locked posts, even when content text is empty', async () => {
    const props = makeProps({ password: 'secret', summary: '', summaryText: '' })
    await processPostData(props)
    expect(props.post.summaryText).toBe('')
  })

  it('preserves an existing summaryText', async () => {
    const props = makeProps({ summaryText: 'existing' })
    await processPostData(props)
    expect(props.post.summaryText).toBe('existing')
  })
})
