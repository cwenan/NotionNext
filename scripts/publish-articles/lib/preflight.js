'use strict'

const { createDiagnostic } = require('./diagnostics')
const { buildPropertyPayload } = require('./payload')
const { normalizeId } = require('./notion-adapter')
const { FIELD_ORDER } = require('./mapping')

/**
 * 独立的 schema preflight。
 *
 * 唯一可信来源是「注入 client 从目标数据库读到的 schema」。
 * 本地 schema allowlist 里的 verifiedBy/checkedBy 字符串不能冒充远端核验；
 * 它最多用于和远端 schema 做交叉核对。
 */

class PreflightError extends Error {
  constructor(code, message, details = []) {
    super(message)
    this.name = 'PreflightError'
    this.code = code
    this.details = details
  }
}

function optionNames(property) {
  const payload =
    (property.type === 'select' && property.select) ||
    (property.type === 'multi_select' && property.multi_select) ||
    (property.type === 'status' && property.status) ||
    null
  if (!payload || !Array.isArray(payload.options)) return null
  return payload.options
    .map(option => (typeof option === 'string' ? option : option && option.name))
    .filter(name => typeof name === 'string' && name !== '')
}

function remotePropertiesToAllowlist(database) {
  const properties = {}
  for (const [name, property] of Object.entries(database.properties || {})) {
    if (!property || !property.type) continue
    const entry = { type: property.type }
    const options = optionNames(property)
    if (options !== null) entry.options = options
    properties[name] = entry
  }
  return properties
}

function remoteSchemaToAllowlist(database, databaseId) {
  return {
    databaseId: database && database.id ? database.id : databaseId,
    verifiedBy: 'remote',
    remoteVerified: true,
    properties: remotePropertiesToAllowlist(database)
  }
}

function schemaAllowlistToRemoteDatabase(schema) {
  if (!schema || typeof schema !== 'object' || !schema.properties) {
    return { id: schema && schema.databaseId, properties: {} }
  }
  const properties = {}
  for (const [name, property] of Object.entries(schema.properties)) {
    if (!property || !property.type) continue
    const payload = { type: property.type }
    if (Array.isArray(property.options)) {
      const container =
        property.type === 'select'
          ? 'select'
          : property.type === 'multi_select'
            ? 'multi_select'
            : property.type === 'status'
              ? 'status'
              : null
      if (container) {
        payload[container] = {
          options: property.options.map(option => ({
            id: String(option),
            name: String(option),
            color: 'default'
          }))
        }
      }
    }
    properties[name] = {
      id: name,
      name,
      type: property.type,
      ...payload
    }
  }
  return { id: schema.databaseId || null, object: 'database', properties }
}

function compareLocalSchema(localSchema, remoteAllowlist, diagnostics) {
  if (!localSchema) return
  if (
    localSchema.databaseId &&
    remoteAllowlist.databaseId &&
    normalizeId(localSchema.databaseId) !== normalizeId(remoteAllowlist.databaseId)
  ) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'preflight.local-database-mismatch',
        file: 'schema-allowlist.json',
        message: `本地 schema 的 databaseId (${localSchema.databaseId}) 与远端 (${remoteAllowlist.databaseId}) 不一致`,
        suggestion: '确认目标数据库，避免把文章写到错误的库'
      })
    )
  }
  for (const [name, localProperty] of Object.entries(
    localSchema.properties || {}
  )) {
    const remote = remoteAllowlist.properties[name]
    if (!remote) {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'preflight.local-property-missing',
          file: 'schema-allowlist.json',
          message: `本地 schema 属性 ${name} 在远端数据库中不存在`,
          suggestion: '用远端 schema 重新核对列名'
        })
      )
      continue
    }
    if (localProperty.type !== remote.type) {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'preflight.local-type-mismatch',
          file: 'schema-allowlist.json',
          message: `本地 schema 属性 ${name} 类型 ${localProperty.type} 与远端 ${remote.type} 不一致`,
          suggestion: '以远端 schema 为准更新本地 allowlist'
        })
      )
    }
    if (Array.isArray(localProperty.options) && Array.isArray(remote.options)) {
      const remoteOptions = new Set(remote.options)
      for (const option of localProperty.options) {
        if (!remoteOptions.has(option)) {
          diagnostics.push(
            createDiagnostic({
              severity: 'error',
              code: 'preflight.local-option-missing',
              file: 'schema-allowlist.json',
              message: `本地 schema 选项 "${option}" 在远端属性 ${name} 中不存在`,
              suggestion: '远端选项是权威来源；不要写入不存在的 select 值'
            })
          )
        }
      }
    }
  }
}

/**
 * @param {object} options
 * @param {object} options.client 注入的 SDK 形状 client
 * @param {'live'|'mock'} [options.source] 只有 live 才把结果标成 remoteVerified
 * @param {string} options.databaseId 用户确认的目标 database id
 * @param {object} options.mapping
 * @param {object} options.values
 * @param {object} options.article loadArticle() 结果
 * @param {object|null} [options.schemaAllowlist] 本地 allowlist，仅做交叉核对
 */
async function runSchemaPreflight({
  client,
  source = 'mock',
  databaseId,
  mapping,
  values,
  article,
  schemaAllowlist = null
}) {
  const diagnostics = []
  if (!databaseId || !String(databaseId).trim()) {
    throw new PreflightError(
      'preflight.database-required',
      'preflight 需要用户确认的目标 database id'
    )
  }
  if (!client || !client.databases || !client.databases.retrieve) {
    throw new PreflightError(
      'preflight.client-invalid',
      'preflight 需要注入 SDK 形状 client（databases.retrieve）'
    )
  }

  let database
  try {
    database = await client.databases.retrieve({ database_id: databaseId })
  } catch (error) {
    throw new PreflightError(
      'preflight.remote-fetch-failed',
      `无法读取目标数据库 schema: ${error && error.message}`,
      ['确认 integration 已授权目标库，且 database id 正确']
    )
  }
  if (!database || !database.properties) {
    throw new PreflightError(
      'preflight.remote-schema-invalid',
      '目标数据库返回的 schema 结构异常（缺少 properties）'
    )
  }
  if (database.id && normalizeId(database.id) !== normalizeId(databaseId)) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'preflight.database-mismatch',
        file: 'schema-allowlist.json',
        message: `读取到的 database id (${database.id}) 与用户确认的 ${databaseId} 不一致`
      })
    )
  }

  const allowlist = remoteSchemaToAllowlist(database, databaseId)
  compareLocalSchema(schemaAllowlist, allowlist, diagnostics)

  // 用远端 schema 重新校验字段 mapping/类型/选项/草稿值/目标碰撞。
  const payload = buildPropertyPayload(article, {
    mapping,
    values,
    schema: allowlist
  })
  diagnostics.push(...payload.diagnostics)
  for (const field of FIELD_ORDER) {
    const target = mapping[field]
    if (!Object.prototype.hasOwnProperty.call(allowlist.properties, target)) {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'preflight.property-missing',
          file: 'schema-allowlist.json',
          message: `映射目标属性在远端数据库中不存在: ${target}（字段 ${field}）`,
          suggestion: '核对 Notion 列名或调整 --mapping'
        })
      )
    }
  }

  const errors = diagnostics.filter(item => item.severity === 'error')
  return {
    source,
    databaseId,
    remoteSchemaFetched: true,
    // 假 client 只是 mock，不冒充真实远端核验。
    remoteVerified: source === 'live' && errors.length === 0,
    claimedBy: schemaAllowlist ? schemaAllowlist.verifiedBy || null : null,
    ok: errors.length === 0 && payload.verified,
    allowlist,
    payload,
    diagnostics
  }
}

function publicPreflight(result) {
  if (!result) return null
  return {
    source: result.source,
    databaseId: result.databaseId,
    remoteSchemaFetched: result.remoteSchemaFetched,
    remoteVerified: result.remoteVerified,
    claimedBy: result.claimedBy,
    ok: result.ok,
    properties: result.allowlist ? result.allowlist.properties : null,
    diagnostics: result.diagnostics
  }
}

module.exports = {
  PreflightError,
  runSchemaPreflight,
  publicPreflight,
  remoteSchemaToAllowlist,
  schemaAllowlistToRemoteDatabase,
  remotePropertiesToAllowlist,
  optionNames
}
