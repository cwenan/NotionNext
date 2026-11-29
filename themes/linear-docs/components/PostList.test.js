import { render } from '@testing-library/react'
import PostList, { archivePostDate, buildArchiveSections } from './PostList'
import { LayoutArchive, LayoutIndex } from '../index'

// The layout entry point imports ArticleDetail, whose Notion renderer is outside
// this test's scope and is published as ESM by react-notion-x.
jest.mock('../components/ArticleDetail', () => {
  const React = require('react')
  return function MockArticleDetail() {
    return React.createElement('div')
  }
})

jest.mock('@/components/SmartLink', () => {
  const React = require('react')
  return function MockSmartLink({ href, className, children }) {
    return React.createElement('a', { href, className }, children)
  }
})

jest.mock('@/lib/global', () => ({
  useGlobal: () => ({ locale: { COMMON: {} } })
}))

describe('linear-docs PostList archive variant', () => {
  const archivePosts = {
    '2026-11': [
      {
        id: 'a',
        title: 'November note',
        slug: 'november-note',
        publishDay: '2026-11-29'
      }
    ],
    '2026-08': [
      {
        id: 'b',
        title: 'August note',
        slug: 'august-note',
        publishDay: '2026-08-02'
      }
    ],
    '2025-12': [
      {
        id: 'c',
        title: 'December note',
        slug: 'december-note',
        publishDay: '2025-12-31'
      }
    ]
  }

  it('groups archive keys into year sections with month groups in data order', () => {
    const sections = buildArchiveSections(archivePosts)
    expect(sections.map(s => s.label)).toEqual(['2026', '2025'])
    expect(sections[0].months.map(m => m.label)).toEqual([
      '2026-11',
      '2026-08'
    ])
    expect(sections[0].months[0].posts[0].title).toBe('November note')
  })

  it('keeps an invalid archive key but renders no fabricated year/month label', () => {
    const sections = buildArchiveSections({
      'NaN-NaN': [{ id: 'x', title: 'Undated', slug: 'undated' }]
    })
    expect(sections).toHaveLength(1)
    expect(sections[0].label).toBe('')
    expect(sections[0].months[0].label).toBe('')
    expect(sections[0].months[0].posts[0].title).toBe('Undated')
  })

  it('uses real dates only and falls back to an empty date cell', () => {
    expect(archivePostDate({ publishDay: '2026-11-29' })).toBe('2026-11-29')
    expect(archivePostDate({ lastEditedDay: '2026-11-30' })).toBe('2026-11-30')
    expect(archivePostDate({ title: 'No date' })).toBe('')
  })

  it('renders compact date + title rows without summaries', () => {
    const { container } = render(
      <PostList
        variant='archive'
        posts={[
          {
            id: 'a',
            title: 'Dated',
            slug: 'dated',
            publishDay: '2026-11-29',
            summary: 'should not render'
          },
          { id: 'b', title: 'Undated', slug: 'undated' }
        ]}
      />
    )
    const rows = container.querySelectorAll('.ld-archive-item')
    expect(rows).toHaveLength(2)
    expect(container.querySelector('.ld-archive-list')).toBeTruthy()
    expect(container.querySelectorAll('.ld-list-summary')).toHaveLength(0)
    expect(rows[0].querySelector('.ld-archive-date').textContent).toBe(
      '2026-11-29'
    )
    const emptyDate = rows[1].querySelector('.ld-archive-date')
    expect(emptyDate.textContent).toBe('')
    expect(emptyDate.getAttribute('aria-hidden')).toBe('true')
    expect(rows[0].querySelector('.ld-archive-title').textContent).toBe('Dated')
  })

  it('keeps the editorial variant with summary and a stable list id', () => {
    const { container } = render(
      <PostList
        posts={[
          {
            id: 'a',
            title: 'Editorial',
            slug: 'editorial',
            summary: 'Real author summary'
          }
        ]}
      />
    )
    expect(container.querySelector('#ld-posts')).toBeTruthy()
    expect(container.querySelector('.ld-list-summary').textContent).toBe(
      'Real author summary'
    )
    expect(container.querySelector('.ld-archive-item')).toBeNull()
  })

  it('renders every post in an archive month beyond the editorial list limit', () => {
    const posts = Array.from({ length: 41 }, (_, index) => ({
      id: `archive-${index + 1}`,
      title: `Archive ${index + 1}`,
      slug: `archive-${index + 1}`,
      publishDay: `2026-11-${String((index % 28) + 1).padStart(2, '0')}`
    }))
    const { container } = render(
      <LayoutArchive
        archivePosts={{ '2026-11': posts }}
        locale={{ COMMON: {}, NAV: {} }}
      />
    )

    const rows = container.querySelectorAll('.ld-archive-item')
    expect(rows).toHaveLength(41)
    expect(rows[40].querySelector('.ld-archive-title').textContent).toBe(
      'Archive 41'
    )
    expect(rows[40].getAttribute('href')).toBe('/archive-41')
  })

  it('keeps homepage pagination visible for a later page', () => {
    const { container } = render(
      <LayoutIndex
        posts={[
          { id: 'post-3', title: 'Post 3', slug: 'post-3' },
          { id: 'post-4', title: 'Post 4', slug: 'post-4' }
        ]}
        postCount={41}
        page='2'
        siteInfo={{ title: 'Example Blog' }}
        NOTION_CONFIG={{ POSTS_PER_PAGE: 2 }}
      />
    )

    const pagination = container.querySelector('.ld-pagination')
    expect(pagination).toBeTruthy()
    expect(pagination.querySelector('[aria-current="page"]').textContent).toBe(
      '2'
    )
    expect(pagination.querySelector('a').getAttribute('href')).toBe('/')
    expect(pagination.textContent).toContain('21')
  })
})
