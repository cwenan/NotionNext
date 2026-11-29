import { render, screen } from '@testing-library/react'
import ToolsPage from '@/pages/tools'

jest.mock('@/blog.config', () => ({
  __esModule: true,
  default: {
    THEME: 'hexo',
    NEXT_REVALIDATE_SECOND: 60
  }
}))

jest.mock('@/lib/config', () => ({
  siteConfig: (key, fallback, notionConfig) =>
    key === 'THEME' ? (notionConfig?.THEME ?? fallback) : fallback
}))

jest.mock('@/lib/db/SiteDataApi', () => ({
  fetchGlobalAllData: jest.fn()
}))

jest.mock('@/themes/theme', () => ({
  DynamicLayout: props => {
    const React = require('react')
    return React.createElement('div', {
      'data-testid': 'dynamic-layout',
      'data-layout': props.layoutName,
      'data-theme': props.theme
    })
  }
}))

describe('/tools page theme handling', () => {
  it('renders a visible placeholder and back link for a non-linear-docs theme', () => {
    render(
      <ToolsPage
        NOTION_CONFIG={{ THEME: 'hexo' }}
        locale={{ NAV: { TOOLS: '工具导航' } }}
      />
    )

    expect(
      screen.getByRole('heading', { level: 1, name: '工具导航' })
    ).toBeInTheDocument()
    expect(screen.getByText(/工具入口待配置/)).toBeInTheDocument()
    expect(
      screen.getByText(/当前尚未配置任何工具或外部链接/)
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '返回博客首页' })).toHaveAttribute(
      'href',
      '/'
    )
    expect(screen.queryByTestId('dynamic-layout')).not.toBeInTheDocument()
  })

  it('keeps rendering LayoutTools through DynamicLayout for linear-docs', () => {
    render(<ToolsPage NOTION_CONFIG={{ THEME: 'linear-docs' }} locale={{}} />)

    const layout = screen.getByTestId('dynamic-layout')
    expect(layout).toHaveAttribute('data-layout', 'LayoutTools')
    expect(layout).toHaveAttribute('data-theme', 'linear-docs')
    expect(
      screen.queryByRole('heading', { level: 1, name: '工具导航' })
    ).not.toBeInTheDocument()
  })

  it('falls back to the generic placeholder when no theme is resolved', () => {
    render(<ToolsPage locale={{ NAV: { TOOLS: 'Tools' } }} />)

    expect(
      screen.getByRole('heading', { level: 1, name: 'Tools' })
    ).toBeInTheDocument()
    expect(screen.getByText(/工具入口待配置/)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: '返回博客首页' })).toHaveAttribute(
      'href',
      '/'
    )
  })
})
