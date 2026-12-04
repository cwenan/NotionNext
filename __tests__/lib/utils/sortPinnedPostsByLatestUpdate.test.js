import { sortPinnedPostsByLatestUpdate } from '@/lib/utils/pinnedPosts'

describe('sortPinnedPostsByLatestUpdate', () => {
  it('returns original array when topTag is falsy', () => {
    const posts = [{ id: 'a', tags: ['top'], lastEditedDate: '2024-01-01' }]
    const res = sortPinnedPostsByLatestUpdate(posts, '')
    expect(res).toBe(posts)
  })

  it('returns original array when no post carries the top tag', () => {
    const posts = [
      { id: 'A', tags: ['x'], lastEditedDate: '2024-01-01' },
      { id: 'B', tags: ['y'], lastEditedDate: '2024-02-01' }
    ]
    const res = sortPinnedPostsByLatestUpdate(posts, 'top')
    expect(res).toBe(posts)
  })

  it('hoists pinned posts to the front and keeps non-pinned relative order', () => {
    const posts = [
      { id: 'A', tags: ['x'], lastEditedDate: '2024-01-01' },
      { id: 'P1', tags: ['top'], lastEditedDate: '2024-01-02' },
      { id: 'B', tags: ['x'], lastEditedDate: '2024-02-01' },
      { id: 'P2', tags: ['top'], lastEditedDate: '2024-03-01' },
      { id: 'C', tags: ['x'], lastEditedDate: '2024-01-03' }
    ]

    const res = sortPinnedPostsByLatestUpdate(posts, 'top')
    const ids = res.map(p => p.id)

    // pinned first, newest update first; non-pinned keep A -> B -> C
    expect(ids).toEqual(['P2', 'P1', 'A', 'B', 'C'])
    // 原数组不被修改
    expect(posts.map(p => p.id)).toEqual(['A', 'P1', 'B', 'P2', 'C'])
  })

  it('hoists a single pinned post to the front', () => {
    const posts = [
      { id: 'A', tags: ['x'], lastEditedDate: '2024-01-01' },
      { id: 'P1', tags: ['top'], lastEditedDate: '2024-01-02' },
      { id: 'B', tags: ['x'], lastEditedDate: '2024-02-01' }
    ]
    const res = sortPinnedPostsByLatestUpdate(posts, 'top')
    expect(res.map(p => p.id)).toEqual(['P1', 'A', 'B'])
  })

  it('keeps pinned relative order when lastEditedDate is equal (stable)', () => {
    const posts = [
      { id: 'A', tags: ['x'], lastEditedDate: '2024-01-01' },
      { id: 'P1', tags: ['top'], lastEditedDate: '2024-01-02' },
      { id: 'B', tags: ['x'], lastEditedDate: '2024-02-01' },
      { id: 'P2', tags: ['top'], lastEditedDate: '2024-01-02' },
      { id: 'C', tags: ['x'], lastEditedDate: '2024-01-03' }
    ]

    const res = sortPinnedPostsByLatestUpdate(posts, 'top')
    // equal timestamps: P1 keeps its original position ahead of P2
    expect(res.map(p => p.id)).toEqual(['P1', 'P2', 'A', 'B', 'C'])
  })

  it('falls back to publishDate when lastEditedDate is missing', () => {
    const posts = [
      { id: 'P1', tags: ['top'], publishDate: 100 },
      { id: 'A', tags: ['x'], publishDate: 999 },
      { id: 'P2', tags: ['top'], publishDate: 200 }
    ]
    const res = sortPinnedPostsByLatestUpdate(posts, 'top')
    expect(res.map(p => p.id)).toEqual(['P2', 'P1', 'A'])
  })
})
