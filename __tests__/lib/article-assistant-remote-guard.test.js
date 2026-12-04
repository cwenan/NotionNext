const { checkBasicAuthHeader } = require('@/lib/article-assistant/remote-guard')

function basicHeader(user, password) {
  return `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`
}

describe('remote-guard basic auth check', () => {
  const password = 'correct-horse'

  it('accepts the correct password regardless of username', () => {
    expect(checkBasicAuthHeader(basicHeader('anyone', password), password)).toBe(
      true
    )
    expect(checkBasicAuthHeader(basicHeader('admin', password), password)).toBe(
      true
    )
  })

  it('rejects wrong password', () => {
    expect(checkBasicAuthHeader(basicHeader('anyone', 'wrong'), password)).toBe(
      false
    )
  })

  it('rejects missing, malformed or non-basic headers', () => {
    expect(checkBasicAuthHeader(null, password)).toBe(false)
    expect(checkBasicAuthHeader(undefined, password)).toBe(false)
    expect(checkBasicAuthHeader('Bearer token', password)).toBe(false)
    expect(checkBasicAuthHeader('Basic !!!not-base64', password)).toBe(false)
  })

  it('rejects when no password is configured (fail closed)', () => {
    expect(checkBasicAuthHeader(basicHeader('anyone', ''), '')).toBe(false)
    expect(checkBasicAuthHeader(basicHeader('anyone', password), '')).toBe(false)
  })

  it('rejects a header without a colon separator', () => {
    const header = `Basic ${Buffer.from('no-colon').toString('base64')}`
    expect(checkBasicAuthHeader(header, password)).toBe(false)
  })
})
