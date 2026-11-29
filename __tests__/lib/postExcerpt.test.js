import {
  MAX_EXCERPT_LENGTH,
  createExcerptFromText,
  getPostDescription,
  isLockedPost,
  toSafeText
} from '@/lib/utils/postExcerpt'

describe('postExcerpt', () => {
  describe('toSafeText', () => {
    it('returns trimmed strings and empty string for non-strings', () => {
      expect(toSafeText('  hello  ')).toBe('hello')
      expect(toSafeText('   ')).toBe('')
      expect(toSafeText(undefined)).toBe('')
      expect(toSafeText(null)).toBe('')
      expect(toSafeText(42)).toBe('')
    })
  })

  describe('isLockedPost', () => {
    it('treats only a non-empty password string as locked', () => {
      expect(isLockedPost({ password: 'abc' })).toBe(true)
      expect(isLockedPost({ password: '  abc  ' })).toBe(true)
      expect(isLockedPost({ password: '' })).toBe(false)
      expect(isLockedPost({ password: '   ' })).toBe(false)
      expect(isLockedPost({})).toBe(false)
      expect(isLockedPost(null)).toBe(false)
    })
  })

  describe('createExcerptFromText', () => {
    it('collapses multiline and repeated whitespace into single spaces', () => {
      expect(
        createExcerptFromText('第一行\n\n  第二行\t第三行   结尾')
      ).toBe('第一行 第二行 第三行 结尾')
    })

    it('keeps Chinese text intact and counts Unicode code points', () => {
      const chinese = '中'.repeat(MAX_EXCERPT_LENGTH)
      expect(createExcerptFromText(chinese)).toBe(chinese)
      expect(Array.from(createExcerptFromText(chinese)).length).toBe(
        MAX_EXCERPT_LENGTH
      )
    })

    it('truncates long text at 160 body characters and appends an ellipsis', () => {
      const longText = '字'.repeat(MAX_EXCERPT_LENGTH + 20)
      const excerpt = createExcerptFromText(longText)

      expect(excerpt.endsWith('…')).toBe(true)
      expect(Array.from(excerpt)).toHaveLength(MAX_EXCERPT_LENGTH + 1)
      expect(excerpt.slice(0, -1)).toBe('字'.repeat(MAX_EXCERPT_LENGTH))
    })

    it('does not split emoji surrogate pairs when truncating', () => {
      // 每个 emoji 是 2 个 UTF-16 code units，1 个 Unicode 码点。
      const emojiText = '😀'.repeat(MAX_EXCERPT_LENGTH + 5)
      const excerpt = createExcerptFromText(emojiText)
      const characters = Array.from(excerpt)

      expect(characters).toHaveLength(MAX_EXCERPT_LENGTH + 1)
      expect(characters.slice(0, MAX_EXCERPT_LENGTH).every(c => c === '😀')).toBe(
        true
      )
      expect(excerpt.endsWith('…')).toBe(true)
      // 不允许出现落单的代理项。
      for (const character of characters.slice(0, -1)) {
        expect(character.codePointAt(0)).toBeGreaterThan(0xffff)
      }
    })

    it('does not leave a trailing space before the ellipsis', () => {
      const text = `${'a'.repeat(159)}  bcd`
      const excerpt = createExcerptFromText(text)
      expect(excerpt).toBe(`${'a'.repeat(159)}…`)
    })

    it('returns an empty string for empty, whitespace-only or invalid input', () => {
      expect(createExcerptFromText('')).toBe('')
      expect(createExcerptFromText('   \n\t ')).toBe('')
      expect(createExcerptFromText(undefined)).toBe('')
      expect(createExcerptFromText(null)).toBe('')
      expect(createExcerptFromText(123)).toBe('')
    })

    it('respects a custom positive limit and ignores invalid limits', () => {
      expect(createExcerptFromText('abcdef', 3)).toBe('abc…')
      expect(createExcerptFromText('abcdef', 0)).toBe('abcdef')
      expect(createExcerptFromText('abcdef', -1)).toBe('abcdef')
    })
  })

  describe('getPostDescription', () => {
    const siteDescription = '站点真实描述'

    it('prefers the author summary for public posts', () => {
      expect(
        getPostDescription(
          { summary: '作者摘要', summaryText: '正文摘录' },
          siteDescription
        )
      ).toBe('作者摘要')
    })

    it('falls back to summaryText when the author summary is blank', () => {
      expect(
        getPostDescription(
          { summary: '   ', summaryText: '正文摘录' },
          siteDescription
        )
      ).toBe('正文摘录')
    })

    it('falls back to the site description when public post has no text', () => {
      expect(getPostDescription({ summary: '', summaryText: '' }, siteDescription)).toBe(
        siteDescription
      )
      expect(getPostDescription(null, siteDescription)).toBe(siteDescription)
    })

    it('keeps a human summary on locked posts', () => {
      expect(
        getPostDescription(
          { password: 'secret', summary: '人工摘要', summaryText: '正文摘录' },
          siteDescription
        )
      ).toBe('人工摘要')
    })

    it('never leaks summaryText from locked posts and falls back safely', () => {
      expect(
        getPostDescription(
          { password: 'secret', summary: '', summaryText: '正文摘录' },
          siteDescription
        )
      ).toBe(siteDescription)
      expect(
        getPostDescription(
          { password: 'secret', summary: '', summaryText: '正文摘录' },
          undefined
        )
      ).toBe('')
    })

    it('never returns undefined or null literals', () => {
      expect(getPostDescription({}, undefined)).toBe('')
      expect(getPostDescription({ summary: null }, null)).toBe('')
    })
  })
})
