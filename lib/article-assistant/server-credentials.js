'use strict'

/**
 * 服务端专用凭据读取（/api/article-assistant/ai-fill、publish）。
 *
 * 唯一允许读取密钥的地方；浏览器永远不会拿到这里的返回值原文。
 *
 * 安全约束：
 * - 只在服务端使用：检测到 window 直接抛错，避免被打包进客户端。
 * - AI 端点只允许 https，且拒绝用户名/密码、私网/本机字面量，防 SSRF。
 * - 读取结果分成两块：settings（含 key/token，仅服务端内部使用）与
 *   status（脱敏，可安全下发给浏览器显示「已配置/未配置」）。
 * - 任何错误只给固定 code + 中文文案，不回显环境变量值、URL 或异常原文。
 */

const AI_ENV = {
  endpoint: 'ARTICLE_AI_ENDPOINT',
  model: 'ARTICLE_AI_MODEL',
  protocol: 'ARTICLE_AI_PROTOCOL',
  key: 'ARTICLE_AI_KEY'
}
const NOTION_ENV = {
  token: 'NOTION_PUBLISH_TOKEN',
  databaseId: 'NOTION_DATABASE_ID'
}

const DEFAULT_MODEL = 'gpt-4o-mini'
const DEFAULT_PROTOCOL = 'openai-chat'
const MAX_ENDPOINT_BYTES = 2048
const MAX_SECRET_BYTES = 4096

const FAILURE_CODE = {
  client_side: 'server_credentials.client-side',
  ai_missing: 'server_credentials.ai-missing',
  ai_invalid: 'server_credentials.ai-invalid',
  notion_missing: 'server_credentials.notion-missing'
}

const FAILURE_TEXT = {
  ai_missing:
    '服务端尚未配置 AI：请在 Vercel 项目设置里添加 ARTICLE_AI_ENDPOINT 与 ARTICLE_AI_KEY 环境变量。',
  ai_invalid:
    '服务端 AI 配置不合法：ARTICLE_AI_ENDPOINT 必须是以 https 开头的公网地址，且不能包含用户名或密码。',
  notion_missing:
    '服务端尚未配置 Notion：请在 Vercel 项目设置里添加 NOTION_PUBLISH_TOKEN 与 NOTION_DATABASE_ID 环境变量。'
}

function assertServerSide() {
  if (typeof window !== 'undefined') {
    const error = new Error('Server credentials are server-only')
    error.code = FAILURE_CODE.client_side
    throw error
  }
}

function clean(value) {
  if (typeof value !== 'string') return ''
  return value.trim()
}

/** 仅接受 https 公网 URL，拒绝凭据、私网与本机地址（防 SSRF）。 */
function parseEndpoint(raw) {
  const value = clean(raw)
  if (!value || Buffer.byteLength(value, 'utf8') > MAX_ENDPOINT_BYTES) {
    return null
  }
  let parsed
  try {
    parsed = new URL(value)
  } catch (error) {
    return null
  }
  if (parsed.protocol !== 'https:') return null
  if (parsed.username || parsed.password) return null
  const host = parsed.hostname.toLowerCase()
  if (host === 'localhost' || host === '::1' || host.endsWith('.localhost')) {
    return null
  }
  if (/^127\./.test(host) || /^10\./.test(host)) return null
  if (/^192\.168\./.test(host)) return null
  if (/^169\.254\./.test(host)) return null
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return null
  if (host === '0.0.0.0' || host === '::' || host.startsWith('[::1]')) {
    return null
  }
  // 去掉结尾斜杠，便于拼接 /chat/completions。
  return `${parsed.origin}${parsed.pathname.replace(/\/$/, '')}`
}

function readAiSettings(env) {
  const source = env || process.env
  const key = clean(source[AI_ENV.key])
  if (!key) return { ok: false, code: FAILURE_CODE.ai_missing, message: FAILURE_TEXT.ai_missing }
  if (Buffer.byteLength(key, 'utf8') > MAX_SECRET_BYTES) {
    return { ok: false, code: FAILURE_CODE.ai_invalid, message: FAILURE_TEXT.ai_invalid }
  }
  const endpoint = parseEndpoint(source[AI_ENV.endpoint])
  if (!endpoint) {
    return { ok: false, code: FAILURE_CODE.ai_invalid, message: FAILURE_TEXT.ai_invalid }
  }
  return {
    ok: true,
    settings: {
      endpoint,
      key,
      model: clean(source[AI_ENV.model]) || DEFAULT_MODEL,
      protocol: clean(source[AI_ENV.protocol]) || DEFAULT_PROTOCOL
    }
  }
}

function readNotionSettings(env) {
  const source = env || process.env
  const token = clean(source[NOTION_ENV.token])
  const databaseId = clean(source[NOTION_ENV.databaseId])
  if (!token || !databaseId) {
    return {
      ok: false,
      code: FAILURE_CODE.notion_missing,
      message: FAILURE_TEXT.notion_missing
    }
  }
  if (
    Buffer.byteLength(token, 'utf8') > MAX_SECRET_BYTES ||
    !/^[A-Za-z0-9_-]+$/.test(databaseId)
  ) {
    return {
      ok: false,
      code: FAILURE_CODE.notion_missing,
      message: FAILURE_TEXT.notion_missing
    }
  }
  return { ok: true, settings: { token, databaseId } }
}

/** 脱敏状态：只回布尔值与非敏感字段，绝不回传 key/token。 */
function readServerStatus(env) {
  assertServerSide()
  const source = env || process.env
  const ai = readAiSettings(source)
  const notion = readNotionSettings(source)
  return {
    ok: true,
    stored: 'server-environment',
    restartClearsSettings: false,
    ai: {
      configured: ai.ok,
      endpoint: ai.ok ? ai.settings.endpoint : null,
      model: ai.ok ? ai.settings.model : null,
      protocol: ai.ok ? ai.settings.protocol : null,
      keyConfigured: ai.ok,
      issue: ai.ok ? null : ai.code
    },
    notion: {
      configured: notion.ok,
      databaseId: notion.ok ? notion.settings.databaseId : null,
      tokenConfigured: notion.ok,
      issue: notion.ok ? null : notion.code
    },
    publishReady: ai.ok && notion.ok
  }
}

function getAiSettings(env) {
  assertServerSide()
  return readAiSettings(env || process.env)
}

function getNotionSettings(env) {
  assertServerSide()
  return readNotionSettings(env || process.env)
}

module.exports = {
  AI_ENV,
  FAILURE_CODE,
  FAILURE_TEXT,
  NOTION_ENV,
  getAiSettings,
  getNotionSettings,
  parseEndpoint,
  readServerStatus
}
