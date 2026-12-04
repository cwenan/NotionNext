const {
  FAILURE_CODE,
  getAiSettings,
  getNotionSettings,
  parseEndpoint,
  readServerStatus
} = require('@/lib/article-assistant/server-credentials')

const AI_KEY = 'sk-fixture-DO-NOT-LEAK-123'
const NOTION_TOKEN = 'ntn_fixture_DO_NOT_LEAK_456'

function aiEnv(overrides = {}) {
  return Object.assign(
    {
      ARTICLE_AI_ENDPOINT: 'https://api.example.com/v1',
      ARTICLE_AI_MODEL: 'gpt-4o-mini',
      ARTICLE_AI_PROTOCOL: 'openai-chat',
      ARTICLE_AI_KEY: AI_KEY
    },
    overrides
  )
}

function notionEnv(overrides = {}) {
  return Object.assign(
    {
      NOTION_PUBLISH_TOKEN: NOTION_TOKEN,
      NOTION_DATABASE_ID: 'bd073e90be02820d8543817b7e6a6a78'
    },
    overrides
  )
}

describe('server-credentials (server-only)', () => {
  describe('parseEndpoint', () => {
    it('accepts plain https endpoints and strips trailing slash', () => {
      expect(parseEndpoint('https://api.example.com/v1')).toBe(
        'https://api.example.com/v1'
      )
      expect(parseEndpoint('https://api.example.com/v1/')).toBe(
        'https://api.example.com/v1'
      )
      expect(parseEndpoint('  https://api.example.com  ')).toBe(
        'https://api.example.com'
      )
    })

    it.each([
      'http://api.example.com',
      'https://localhost/v1',
      'https://127.0.0.1/v1',
      'https://10.0.0.5/v1',
      'https://192.168.1.1/v1',
      'https://172.16.0.1/v1',
      'https://169.254.1.1/v1',
      'https://user:pass@api.example.com/v1',
      'not a url',
      ''
    ])('rejects unsafe endpoint %s', value => {
      expect(parseEndpoint(value)).toBeNull()
    })
  })

  describe('getAiSettings', () => {
    it('returns settings only when endpoint and key are configured', () => {
      const result = getAiSettings(aiEnv())
      expect(result.ok).toBe(true)
      expect(result.settings.key).toBe(AI_KEY)
      expect(result.settings.model).toBe('gpt-4o-mini')
      expect(result.settings.protocol).toBe('openai-chat')
    })

    it('uses defaults for model and protocol', () => {
      const result = getAiSettings(
        aiEnv({ ARTICLE_AI_MODEL: '', ARTICLE_AI_PROTOCOL: '' })
      )
      expect(result.ok).toBe(true)
      expect(result.settings.model).toBe('gpt-4o-mini')
      expect(result.settings.protocol).toBe('openai-chat')
    })

    it('fails closed when key is missing', () => {
      const result = getAiSettings(aiEnv({ ARTICLE_AI_KEY: '' }))
      expect(result.ok).toBe(false)
      expect(result.code).toBe(FAILURE_CODE.ai_missing)
      expect(JSON.stringify(result)).not.toContain(AI_KEY)
    })

    it('fails closed when endpoint is unsafe', () => {
      const result = getAiSettings(
        aiEnv({ ARTICLE_AI_ENDPOINT: 'http://api.example.com' })
      )
      expect(result.ok).toBe(false)
      expect(result.code).toBe(FAILURE_CODE.ai_invalid)
    })
  })

  describe('getNotionSettings', () => {
    it('returns token and database id from env', () => {
      const result = getNotionSettings(notionEnv())
      expect(result.ok).toBe(true)
      expect(result.settings.token).toBe(NOTION_TOKEN)
      expect(result.settings.databaseId).toBe(
        'bd073e90be02820d8543817b7e6a6a78'
      )
    })

    it('fails closed when either field is missing', () => {
      expect(getNotionSettings(notionEnv({ NOTION_PUBLISH_TOKEN: '' })).ok).toBe(
        false
      )
      expect(getNotionSettings(notionEnv({ NOTION_DATABASE_ID: '' })).ok).toBe(
        false
      )
    })

    it('rejects malformed database id', () => {
      const result = getNotionSettings(
        notionEnv({ NOTION_DATABASE_ID: 'has spaces and /' })
      )
      expect(result.ok).toBe(false)
    })
  })

  describe('readServerStatus', () => {
    it('reports configured flags without leaking secrets', () => {
      const env = Object.assign({}, aiEnv(), notionEnv())
      const status = readServerStatus(env)
      expect(status.ai.configured).toBe(true)
      expect(status.notion.configured).toBe(true)
      expect(status.publishReady).toBe(true)
      const serialized = JSON.stringify(status)
      expect(serialized).not.toContain(AI_KEY)
      expect(serialized).not.toContain(NOTION_TOKEN)
      expect(status.ai.keyConfigured).toBe(true)
      expect(status.notion.tokenConfigured).toBe(true)
      expect(status.ai.key).toBeUndefined()
      expect(status.notion.token).toBeUndefined()
    })

    it('reports not configured without secrets', () => {
      const status = readServerStatus({})
      expect(status.ai.configured).toBe(false)
      expect(status.notion.configured).toBe(false)
      expect(status.publishReady).toBe(false)
    })
  })
})
