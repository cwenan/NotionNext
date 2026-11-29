import React from 'react'
import ReactDOMServer from 'react-dom/server.node'
import {
  createBaseSelector,
  createLayoutSelector
} from './theme-loaders'

const render = element => ReactDOMServer.renderToStaticMarkup(element)

describe('theme loader selectors', () => {
  it('prefers the requested layout and does not leak selector props', () => {
    const LayoutIndex = ({ children, ...props }) => (
      <div data-testid='index' data-props={JSON.stringify(props)}>
        {children}
      </div>
    )
    const Fallback = () => <div>fallback</div>
    const Selected = createLayoutSelector({ LayoutIndex })

    expect(
      render(
        <Selected layoutName='LayoutIndex' fallback={Fallback} title='Real title'>
          body
        </Selected>
      )
    ).toBe('<div data-testid="index" data-props="{&quot;title&quot;:&quot;Real title&quot;}">body</div>')
  })

  it('uses the theme LayoutSlug before the cross-theme fallback', () => {
    const LayoutSlug = () => <div>theme slug</div>
    const Fallback = () => <div>fallback layout</div>
    const Selected = createLayoutSelector({ LayoutSlug })

    expect(
      render(<Selected layoutName='LayoutArchive' fallback={Fallback} />)
    ).toBe('<div>theme slug</div>')
  })

  it('uses the cross-theme fallback when the selected theme has no layout', () => {
    const Fallback = ({ title }) => <div>{title}</div>
    const Selected = createLayoutSelector({})

    expect(
      render(
        <Selected
          layoutName='LayoutArchive'
          fallback={Fallback}
          title='Fallback archive'
        />
      )
    ).toBe('<div>Fallback archive</div>')
  })

  it('renders nothing when neither theme nor fallback has a layout', () => {
    const Selected = createLayoutSelector({})
    expect(render(<Selected layoutName='LayoutArchive' />)).toBe('')
  })

  it('uses LayoutBase when exported, otherwise preserves the empty-base children behavior', () => {
    const LayoutBase = ({ children }) => <main>{children}</main>
    const EmptyBase = createBaseSelector({})

    expect(render(<EmptyBase>body</EmptyBase>)).toBe('body')
    expect(render(React.createElement(createBaseSelector({ LayoutBase }), null, 'body'))).toBe(
      '<main>body</main>'
    )
  })

  it('prefers the same-theme LayoutSlug over the injected base fallback', () => {
    const LayoutSlug = ({ children, title }) => (
      <div data-testid='slug' data-title={title}>
        {children}
      </div>
    )
    const Fallback = () => <div>fallback base</div>
    const Selected = createBaseSelector({ LayoutSlug })

    expect(
      render(
        <Selected fallback={Fallback} title='Real title'>
          body
        </Selected>
      )
    ).toBe('<div data-testid="slug" data-title="Real title">body</div>')
  })

  it('passes business props and children to the base fallback without leaking fallback', () => {
    const Fallback = ({ children, ...props }) => (
      <div data-props={JSON.stringify(props)}>{children}</div>
    )
    const Selected = createBaseSelector({})

    expect(
      render(
        <Selected fallback={Fallback} title='Fallback title'>
          body
        </Selected>
      )
    ).toBe('<div data-props="{&quot;title&quot;:&quot;Fallback title&quot;}">body</div>')
  })

  it('renders only children when neither the theme nor the fallback provides a base', () => {
    const Selected = createBaseSelector({})

    expect(render(<Selected title='No base'>body</Selected>)).toBe('body')
  })
})
