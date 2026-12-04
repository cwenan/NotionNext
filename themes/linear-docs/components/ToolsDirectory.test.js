import { fireEvent, render, screen, within } from '@testing-library/react'
import ToolsDirectory from './ToolsDirectory'
import { TOOL_GROUPS } from './toolsData'

// 镜像 SmartLink 对站外链接的处理：补 target="_blank" 与 rel
jest.mock('@/components/SmartLink', () => {
  const React = require('react')
  return function MockSmartLink({ href, className, children }) {
    const external = typeof href === 'string' && href.startsWith('http')
    return React.createElement(
      'a',
      {
        href,
        className,
        ...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})
      },
      children
    )
  }
})

const allTools = TOOL_GROUPS.flatMap(group => group.items)

describe('linear-docs tools directory', () => {
  it('keeps the four general groups and adds six platform groups', () => {
    const keys = TOOL_GROUPS.map(group => group.key)
    expect(keys).toEqual([
      'traffic',
      'seo',
      'china',
      'market',
      'telegram',
      'youtube',
      'x',
      'reddit',
      'xiaohongshu',
      'douyin'
    ])
    expect(allTools.length).toBeGreaterThanOrEqual(50)
  })

  it('renders the page title and one section per group', () => {
    render(<ToolsDirectory locale={{ NAV: { TOOLS: '工具导航' } }} />)

    expect(
      screen.getByRole('heading', { level: 1, name: '工具导航' })
    ).toBeInTheDocument()

    TOOL_GROUPS.forEach(group => {
      expect(
        screen.getByRole('heading', { level: 2, name: group.title })
      ).toBeInTheDocument()
    })
  })

  it('falls back to the Chinese title when no locale is provided', () => {
    render(<ToolsDirectory />)
    expect(
      screen.getByRole('heading', { level: 1, name: '工具导航' })
    ).toBeInTheDocument()
  })

  it('links every tool to its real https URL in a new tab', () => {
    render(<ToolsDirectory />)

    allTools.forEach(tool => {
      const link = screen.getByRole('link', { name: new RegExp(tool.name) })
      expect(link).toHaveAttribute('href', tool.url)
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    })
  })

  it('renders every group as a list of entries', () => {
    render(<ToolsDirectory />)

    const lists = screen.getAllByRole('list')
    expect(lists).toHaveLength(TOOL_GROUPS.length)

    TOOL_GROUPS.forEach((group, index) => {
      const items = within(lists[index]).getAllByRole('listitem')
      expect(items).toHaveLength(group.items.length)
    })
  })

  it('keeps the back-to-blog link as an internal route', () => {
    render(<ToolsDirectory />)

    const back = screen.getByRole('link', { name: '返回博客首页' })
    expect(back).toHaveAttribute('href', '/')
    expect(back).not.toHaveAttribute('target')
  })

  it('has no duplicate tool URLs', () => {
    const urls = allTools.map(tool => tool.url)
    expect(new Set(urls).size).toBe(urls.length)
  })

  it('filters cards by name, domain or description', () => {
    render(<ToolsDirectory />)

    const search = screen.getByRole('searchbox', { name: '搜索工具' })
    fireEvent.change(search, { target: { value: 'similarweb' } })

    expect(
      screen.getByRole('link', { name: /SimilarWeb/ })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: /Semrush/ })
    ).not.toBeInTheDocument()
    expect(screen.getByText('1 个工具')).toBeInTheDocument()
  })

  it('shows an empty state when nothing matches', () => {
    render(<ToolsDirectory />)

    fireEvent.change(screen.getByRole('searchbox', { name: '搜索工具' }), {
      target: { value: 'no-such-tool-xyz' }
    })

    expect(screen.getByText(/没有匹配的工具/)).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })

  it('clears the query with the clear button', () => {
    render(<ToolsDirectory />)

    const search = screen.getByRole('searchbox', { name: '搜索工具' })
    fireEvent.change(search, { target: { value: 'semrush' } })
    fireEvent.click(screen.getByRole('button', { name: '清空搜索' }))

    expect(search).toHaveValue('')
    expect(screen.getAllByRole('list')).toHaveLength(TOOL_GROUPS.length)
  })
})
