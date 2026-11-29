import { render, screen } from '@testing-library/react'
import ToolsPlaceholder from './ToolsPlaceholder'

jest.mock('@/components/SmartLink', () => {
  const React = require('react')
  return function MockSmartLink({ href, className, children }) {
    return React.createElement('a', { href, className }, children)
  }
})

describe('linear-docs tools placeholder', () => {
  it('states that tools are not configured and links back to the blog', () => {
    render(<ToolsPlaceholder locale={{ NAV: { TOOLS: '工具导航' } }} />)
    expect(
      screen.getByRole('heading', { level: 1, name: '工具导航' })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('heading', { level: 2, name: '工具入口待添加' })
    ).toBeInTheDocument()
    expect(screen.getByText(/当前尚未配置任何工具或外部链接/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '返回博客首页' })).toHaveAttribute(
      'href',
      '/'
    )
  })

  it('falls back to a clear Chinese title without inventing a tool list', () => {
    render(<ToolsPlaceholder />)
    expect(
      screen.getByRole('heading', { level: 1, name: '工具导航' })
    ).toBeInTheDocument()
    expect(screen.queryByRole('list')).not.toBeInTheDocument()
  })
})
