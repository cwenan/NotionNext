import { act, fireEvent, render, screen } from '@testing-library/react'
import ShareButtons, { WechatIcon } from '@/components/ShareButtons'

const mockConfig = {
  POSTS_SHARE_SERVICES: 'facebook,wechat',
  LINK: 'https://blog.example.com',
  TITLE: 'Example Blog',
  FACEBOOK_APP_ID: ''
}

jest.mock('@/lib/config', () => ({
  siteConfig: key => mockConfig[key]
}))

jest.mock('@/lib/global', () => ({
  useGlobal: () => ({
    locale: { COMMON: { URL_COPIED: 'copied', SCAN_QR_CODE: 'scan' } }
  })
}))

// QrCode lazy-loads qrcodejs from a CDN; keep these tests fully offline.
// (next/dynamic is already stubbed in jest.setup.js, this pins the intent.)
jest.mock('@/components/QrCode', () => ({
  __esModule: true,
  default: () => <div data-testid='qr-code-mock' />
}))

const post = { title: 'A post', type: 'Post', tags: [], summary: 'Summary' }

const getWechat = () => screen.getByRole('button', { name: 'wechat' })
const getPopover = wechat =>
  document.getElementById(wechat.getAttribute('aria-controls'))

beforeEach(() => {
  jest.spyOn(window, 'open').mockImplementation(() => null)
})

describe('ShareButtons services override', () => {
  it('renders the configured services when no override is passed', () => {
    render(<ShareButtons post={post} />)
    expect(screen.getByRole('button', { name: 'facebook' })).toBeInTheDocument()
    expect(getWechat()).toBeInTheDocument()
  })

  it('keeps hover working and leaves other channels untouched', () => {
    render(<ShareButtons post={post} />)
    const wechat = getWechat()
    const facebook = screen.getByRole('button', { name: 'facebook' })
    const popover = getPopover(wechat)

    expect(wechat).toHaveAttribute('aria-expanded', 'false')
    expect(popover).not.toBeNull()
    expect(popover).toHaveClass('invisible')

    fireEvent.mouseEnter(wechat)
    expect(wechat).toHaveAttribute('aria-expanded', 'true')
    expect(popover).not.toHaveClass('invisible')

    fireEvent.mouseLeave(wechat)
    expect(wechat).toHaveAttribute('aria-expanded', 'false')

    fireEvent.click(facebook)
    expect(wechat).toHaveAttribute('aria-expanded', 'false')
  })

  it('renders only WeChat and keeps the button keyboard focusable when overridden', () => {
    render(<ShareButtons post={post} services={['wechat']} />)
    const wechat = getWechat()
    expect(wechat).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'facebook' })
    ).not.toBeInTheDocument()

    act(() => wechat.focus())
    expect(wechat).toHaveFocus()
  })

  it('opens on focus and closes on blur', () => {
    render(<ShareButtons post={post} services={['wechat']} />)
    const wechat = getWechat()

    expect(wechat).toHaveAttribute('aria-expanded', 'false')
    act(() => wechat.focus())
    expect(wechat).toHaveAttribute('aria-expanded', 'true')

    act(() => wechat.blur())
    expect(wechat).not.toHaveFocus()
    expect(wechat).toHaveAttribute('aria-expanded', 'false')
  })

  it('activates with click, Enter and Space, and closes with Escape', () => {
    render(<ShareButtons post={post} services={['wechat']} />)
    const wechat = getWechat()

    fireEvent.click(wechat)
    expect(wechat).toHaveAttribute('aria-expanded', 'true')

    fireEvent.keyDown(wechat, { key: 'Escape' })
    expect(wechat).toHaveAttribute('aria-expanded', 'false')

    fireEvent.keyDown(wechat, { key: 'Enter' })
    expect(wechat).toHaveAttribute('aria-expanded', 'true')

    fireEvent.keyDown(wechat, { key: ' ' })
    expect(wechat).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('ShareButtons WeChat interaction state', () => {
  it('stays open when the pointer leaves a still-focused button', () => {
    render(<ShareButtons post={post} services={['wechat']} />)
    const wechat = getWechat()

    act(() => wechat.focus())
    fireEvent.mouseEnter(wechat)
    expect(wechat).toHaveAttribute('aria-expanded', 'true')

    fireEvent.mouseLeave(wechat)
    expect(wechat).toHaveAttribute('aria-expanded', 'true')
    expect(wechat).toHaveFocus()

    act(() => wechat.blur())
    expect(wechat).toHaveAttribute('aria-expanded', 'false')
  })

  it('stays open on blur while the pointer still hovers', () => {
    render(<ShareButtons post={post} services={['wechat']} />)
    const wechat = getWechat()

    fireEvent.mouseEnter(wechat)
    act(() => wechat.focus())
    act(() => wechat.blur())
    expect(wechat).not.toHaveFocus()
    expect(wechat).toHaveAttribute('aria-expanded', 'true')

    fireEvent.mouseLeave(wechat)
    expect(wechat).toHaveAttribute('aria-expanded', 'false')
  })

  it('does not let the click that follows focus close the popover', () => {
    render(<ShareButtons post={post} services={['wechat']} />)
    const wechat = getWechat()

    act(() => wechat.focus())
    expect(wechat).toHaveAttribute('aria-expanded', 'true')

    fireEvent.click(wechat)
    expect(wechat).toHaveAttribute('aria-expanded', 'true')
  })

  it('reopens with Space from the closed state after Escape', () => {
    render(<ShareButtons post={post} services={['wechat']} />)
    const wechat = getWechat()

    act(() => wechat.focus())
    expect(wechat).toHaveAttribute('aria-expanded', 'true')

    fireEvent.keyDown(wechat, { key: 'Escape' })
    expect(wechat).toHaveAttribute('aria-expanded', 'false')
    expect(wechat).toHaveFocus()

    fireEvent.keyDown(wechat, { key: ' ' })
    expect(wechat).toHaveAttribute('aria-expanded', 'true')
  })

  it('gives each instance a unique aria-controls target and state', () => {
    render(
      <>
        <ShareButtons post={post} services={['wechat']} />
        <ShareButtons post={post} services={['wechat']} />
      </>
    )
    const buttons = screen.getAllByRole('button', { name: 'wechat' })
    expect(buttons).toHaveLength(2)

    const ids = buttons.map(button => button.getAttribute('aria-controls'))
    expect(ids[0]).toBeTruthy()
    expect(ids[1]).toBeTruthy()
    expect(ids[0]).not.toBe(ids[1])

    const popovers = buttons.map(button =>
      document.getElementById(button.getAttribute('aria-controls'))
    )
    expect(popovers[0]).not.toBeNull()
    expect(popovers[1]).not.toBeNull()
    expect(popovers[0]).not.toBe(popovers[1])

    fireEvent.mouseEnter(buttons[0])
    expect(buttons[0]).toHaveAttribute('aria-expanded', 'true')
    expect(buttons[1]).toHaveAttribute('aria-expanded', 'false')
  })

  it('renders a repeated WeChat override only once', () => {
    render(<ShareButtons post={post} services={['wechat', 'wechat']} />)
    expect(screen.getAllByRole('button', { name: 'wechat' })).toHaveLength(1)
  })
})

describe('ShareButtons WeChat brand icon', () => {
  it('draws a single inline brand glyph instead of an icon-font symbol', () => {
    const { container } = render(<WechatIcon />)
    expect(container.querySelector('svg path')).toBeInTheDocument()
    expect(container.querySelector('i')).toBeNull()
  })

  it('keeps the green button and white inline glyph on the WeChat entry', () => {
    render(<ShareButtons post={post} services={['wechat']} />)
    const wechat = getWechat()
    expect(wechat).toHaveStyle({ backgroundColor: '#07c160', color: '#fff' })
    expect(wechat.querySelector('svg path')).toBeInTheDocument()
    expect(wechat.querySelector('.fa-weixin')).toBeNull()
    expect(wechat).toHaveAttribute('title', 'wechat')
  })
})
