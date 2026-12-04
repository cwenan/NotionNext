import React from 'react'
import { render } from '@testing-library/react'
import MarkdownPreview from '@/components/article-assistant/MarkdownPreview'

describe('MarkdownPreview component', () => {
  it('renders raw HTML as text and never creates script/img nodes', () => {
    const { container } = render(
      <MarkdownPreview
        body={[
          '<script>alert("x")</script>',
          '',
          '![远程图片](https://example.com/a.png)',
          '',
          '[危险链接](javascript:alert(1))'
        ].join('\n')}
      />
    )

    expect(container.querySelector('script')).toBeNull()
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('a')).toBeNull()
    expect(container.innerHTML).toContain('&lt;script&gt;')
    expect(container.textContent).toContain('<script>alert("x")</script>')
    expect(container.textContent).toContain('图片未加载')
    expect(container.textContent).toContain('危险链接')
  })

  it('renders safe links with noopener/noreferrer and tables/code', () => {
    const { container } = render(
      <MarkdownPreview
        body={[
          '## 标题',
          '',
          '[安全链接](https://example.com/path)',
          '',
          '| A | B |',
          '| --- | --- |',
          '| 1 | 2 |',
          '',
          '```js',
          'const x = 1',
          '```'
        ].join('\n')}
      />
    )

    const link = container.querySelector('a')
    expect(link).not.toBeNull()
    expect(link.getAttribute('href')).toBe('https://example.com/path')
    expect(link.getAttribute('target')).toBe('_blank')
    expect(link.getAttribute('rel')).toBe('noopener noreferrer')
    expect(container.querySelector('table')).not.toBeNull()
    expect(container.querySelector('pre code').textContent).toContain(
      'const x = 1'
    )
    expect(container.querySelector('h2').textContent).toBe('标题')
  })

  it('shows an explicit empty state for an empty body', () => {
    const { container } = render(<MarkdownPreview body='' />)
    expect(container.textContent).toContain('正文为空')
  })
})
