'use strict'

const { isPlainObject } = require('./http')

/**
 * Server-side AI / Notion integration settings for the local article assistant.
 * User-entered settings live only in this server process and are lost on restart.
 * Saving validates syntax only; it does not persist credentials, test a
 * connection, or make publishing available.
 */

const SECTIONS = ['ai', 'notion']
const ACTIONS = ['save', 'clear']

const AI_KEYS = ['endpoint', 'model', 'protocol', 'key']
const NOTION_KEYS = ['token', 'dataSourceId', 'publicSiteUrl']

const MAX_ENDPOINT_BYTES = 2048
const MAX_MODEL_BYTES = 200
const MAX_PROTOCOL_BYTES = 64
const MAX_SECRET_BYTES = 4096
const MAX_DATA_SOURCE_ID_BYTES = 200
const MAX_SITE_URL_BYTES = 2048

const PROTOCOL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const DATA_SOURCE_ID_PATTERN = /^[A-Za-z0-9_-]+$/
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/

let state = createEmptyState()

function createEmptyState() {
  return { ai: null, notion: null }
}

function resetIntegrationSettingsForTests() {
  state = createEmptyState()
}

function isIntegrationSection(value) {
  return typeof value === 'string' && SECTIONS.includes(value)
}

function isIntegrationAction(value) {
  return typeof value === 'string' && ACTIONS.includes(value)
}

function byteLength(value) {
  return Buffer.byteLength(value, 'utf8')
}

function hasOnlyKeys(object, allowed) {
  const keys = Object.keys(object)
  return keys.length > 0 && keys.every(key => allowed.includes(key))
}

function invalidType(message) {
  return { ok: false, code: 'invalid_type', message }
}

function tooLarge(message) {
  return { ok: false, code: 'too_large', message }
}

function validateText(value, label, maxBytes) {
  if (typeof value !== 'string' || value.trim() === '') {
    return invalidType(`${label} 必须是非空字符串。`)
  }
  const trimmed = value.trim()
  if (byteLength(trimmed) > maxBytes) {
    return tooLarge(`${label} 超过 ${maxBytes} 字节上限。`)
  }
  if (CONTROL_CHARS.test(trimmed)) {
    return invalidType(`${label} 不能包含控制字符。`)
  }
  return { ok: true, value: trimmed }
}

function validateHttpUrl(value, label, maxBytes) {
  const text = validateText(value, label, maxBytes)
  if (!text.ok) return text

  let parsed
  try {
    parsed = new URL(text.value)
  } catch (error) {
    return invalidType(`${label} 不是合法 URL。`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return invalidType(`${label} 必须是 http 或 https URL。`)
  }
  if (parsed.username || parsed.password) {
    return invalidType(`${label} 不能包含用户名或密码。`)
  }
  return { ok: true, value: text.value }
}

function validateSecret(value, label) {
  if (typeof value !== 'string' || value.trim() === '') {
    return invalidType(`${label} 必须是非空字符串。`)
  }
  if (byteLength(value) > MAX_SECRET_BYTES) {
    return tooLarge(`${label} 超过 ${MAX_SECRET_BYTES} 字节上限。`)
  }
  if (/[\r\n]/.test(value)) {
    return invalidType(`${label} 不能包含换行符。`)
  }
  return { ok: true, value }
}

function validateAiSettings(settings) {
  if (!isPlainObject(settings)) {
    return {
      ok: false,
      code: 'invalid_schema',
      message: 'ai 设置必须是 JSON 对象。'
    }
  }
  if (!hasOnlyKeys(settings, AI_KEYS)) {
    return {
      ok: false,
      code: 'invalid_schema',
      message: `ai 设置只能包含 ${AI_KEYS.join('、')}。`
    }
  }

  const missing = AI_KEYS.filter(key => settings[key] === undefined)
  if (missing.length > 0) {
    return {
      ok: false,
      code: 'invalid_schema',
      message: `ai 设置缺少 ${missing.join('、')}。`
    }
  }

  const endpoint = validateHttpUrl(
    settings.endpoint,
    'ai.endpoint',
    MAX_ENDPOINT_BYTES
  )
  if (!endpoint.ok) return endpoint

  const model = validateText(settings.model, 'ai.model', MAX_MODEL_BYTES)
  if (!model.ok) return model

  const protocol = validateText(
    settings.protocol,
    'ai.protocol',
    MAX_PROTOCOL_BYTES
  )
  if (!protocol.ok) return protocol
  if (!PROTOCOL_PATTERN.test(protocol.value)) {
    return invalidType('ai.protocol 只能包含字母、数字、点、下划线和连字符。')
  }

  const key = validateSecret(settings.key, 'ai.key')
  if (!key.ok) return key

  return {
    ok: true,
    value: {
      endpoint: endpoint.value,
      model: model.value,
      protocol: protocol.value,
      key: key.value
    }
  }
}

function validateNotionSettings(settings) {
  if (!isPlainObject(settings)) {
    return {
      ok: false,
      code: 'invalid_schema',
      message: 'notion 设置必须是 JSON 对象。'
    }
  }
  if (!hasOnlyKeys(settings, NOTION_KEYS)) {
    return {
      ok: false,
      code: 'invalid_schema',
      message: `notion 设置只能包含 ${NOTION_KEYS.join('、')}。`
    }
  }

  const missing = NOTION_KEYS.filter(key => settings[key] === undefined)
  if (missing.length > 0) {
    return {
      ok: false,
      code: 'invalid_schema',
      message: `notion 设置缺少 ${missing.join('、')}。`
    }
  }

  const token = validateSecret(settings.token, 'notion.token')
  if (!token.ok) return token

  const dataSourceId = validateText(
    settings.dataSourceId,
    'notion.dataSourceId',
    MAX_DATA_SOURCE_ID_BYTES
  )
  if (!dataSourceId.ok) return dataSourceId
  if (!DATA_SOURCE_ID_PATTERN.test(dataSourceId.value)) {
    return invalidType(
      'notion.dataSourceId 只能包含字母、数字、下划线和连字符。'
    )
  }

  const publicSiteUrl = validateHttpUrl(
    settings.publicSiteUrl,
    'notion.publicSiteUrl',
    MAX_SITE_URL_BYTES
  )
  if (!publicSiteUrl.ok) return publicSiteUrl

  return {
    ok: true,
    value: {
      token: token.value,
      dataSourceId: dataSourceId.value,
      publicSiteUrl: publicSiteUrl.value
    }
  }
}

function validateSectionSettings(section, settings) {
  if (section === 'ai') return validateAiSettings(settings)
  return validateNotionSettings(settings)
}

function saveSection(section, settings) {
  if (!isIntegrationSection(section)) {
    return {
      ok: false,
      code: 'invalid_section',
      message: 'section 只能是 ai 或 notion。'
    }
  }

  const validated = validateSectionSettings(section, settings)
  if (!validated.ok) return validated

  state[section] = validated.value
  return { ok: true }
}

function clearSection(section) {
  if (!isIntegrationSection(section)) {
    return {
      ok: false,
      code: 'invalid_section',
      message: 'section 只能是 ai 或 notion。'
    }
  }

  state[section] = null
  return { ok: true }
}

// Server-side adapters only: the copy contains credentials. Never serialize it
// into a response, page props, or logs. Reading it does not authorize requests.
function getSectionSettingsForServer(section) {
  if (typeof window !== 'undefined') {
    throw new Error('Integration credentials are only available on the server')
  }
  if (!isIntegrationSection(section) || state[section] === null) return null
  return { ...state[section] }
}

// Redacted view: exposes only non-secret fields and boolean presence flags.
// The key/token values are deliberately never copied into the result.
function getRedactedSettings() {
  const ai = state.ai
  const notion = state.notion

  return {
    configured: {
      ai: Boolean(ai),
      notion: Boolean(notion)
    },
    ai: ai
      ? {
          configured: true,
          endpoint: ai.endpoint,
          model: ai.model,
          protocol: ai.protocol,
          keyConfigured: true,
          connectionTested: false
        }
      : {
          configured: false,
          endpoint: null,
          model: null,
          protocol: null,
          keyConfigured: false,
          connectionTested: false
        },
    notion: notion
      ? {
          configured: true,
          dataSourceId: notion.dataSourceId,
          publicSiteUrl: notion.publicSiteUrl,
          tokenConfigured: true,
          connectionTested: false
        }
      : {
          configured: false,
          dataSourceId: null,
          publicSiteUrl: null,
          tokenConfigured: false,
          connectionTested: false
        },
    storage: 'process-memory',
    restartClearsSettings: true,
    connectionTested: false,
    publishReady: false
  }
}

module.exports = {
  ACTIONS,
  AI_KEYS,
  MAX_ENDPOINT_BYTES,
  MAX_MODEL_BYTES,
  MAX_PROTOCOL_BYTES,
  MAX_SECRET_BYTES,
  MAX_SITE_URL_BYTES,
  NOTION_KEYS,
  SECTIONS,
  clearSection,
  getRedactedSettings,
  getSectionSettingsForServer,
  isIntegrationAction,
  isIntegrationSection,
  resetIntegrationSettingsForTests,
  saveSection
}
