jest.mock('next/server', () => {
  class MockNextResponse {
    constructor(body, init) {
      this.body = body
      this.status = init?.status ?? 200
      this.headers = init?.headers ?? {}
    }
    static next() {
      return { next: true }
    }
  }
  return { NextResponse: MockNextResponse }
})

import { checkBasicAuth, isProtectedPath, middleware } from '@/middleware'

describe('article-assistant password gate', () => {
  it('protects only the assistant page and its APIs', () => {
    expect(isProtectedPath('/article-assistant')).toBe(true)
    expect(isProtectedPath('/article-assistant/anything')).toBe(true)
    expect(isProtectedPath('/api/article-assistant/config')).toBe(true)
    expect(isProtectedPath('/')).toBe(false)
    expect(isProtectedPath('/tools')).toBe(false)
    expect(isProtectedPath('/api/other')).toBe(false)
  })

  it('accepts a correct password regardless of username', () => {
    const header = `Basic ${Buffer.from('anyone:secret').toString('base64')}`
    expect(checkBasicAuth(header, 'secret')).toBe(true)
  })

  it('rejects wrong password, malformed and missing headers', () => {
    const wrong = `Basic ${Buffer.from('anyone:wrong').toString('base64')}`
    expect(checkBasicAuth(wrong, 'secret')).toBe(false)
    expect(checkBasicAuth('Bearer x', 'secret')).toBe(false)
    expect(checkBasicAuth(null, 'secret')).toBe(false)
    expect(checkBasicAuth('Basic !!!not-base64', 'secret')).toBe(false)
  })

  it('does nothing when no password is configured', () => {
    const previous = process.env.ARTICLE_ASSISTANT_PASSWORD
    delete process.env.ARTICLE_ASSISTANT_PASSWORD
    const result = middleware({ nextUrl: { pathname: '/article-assistant' } })
    expect(result).toEqual({ next: true })
    if (previous !== undefined) process.env.ARTICLE_ASSISTANT_PASSWORD = previous
  })

  it('challenges unauthenticated requests when a password is set', () => {
    const previous = process.env.ARTICLE_ASSISTANT_PASSWORD
    process.env.ARTICLE_ASSISTANT_PASSWORD = 'secret'
    const result = middleware({
      nextUrl: { pathname: '/article-assistant' },
      headers: { get: () => null }
    })
    expect(result.status).toBe(401)
    expect(result.headers['WWW-Authenticate']).toMatch(/^Basic /)
    if (previous !== undefined) process.env.ARTICLE_ASSISTANT_PASSWORD = previous
    else delete process.env.ARTICLE_ASSISTANT_PASSWORD
  })
})
