'use strict'

const { createDiagnostic } = require('./diagnostics')
const { FIELD_ORDER, normalizeStatusValue } = require('./mapping')

/**
 * 生成属性草案 + 用用户核验过的 schema allowlist 做离线校验（fail closed）。
 *
 * schema allowlist 输入格式（JSON）：
 * {
 *   "databaseId": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
 *   "verifiedBy": "user",
 *   "properties": {
 *     "title":   { "type": "title" },
 *     "slug":    { "type": "rich_text" },
 *     "summary": { "type": "rich_text" },
 *     "category":{ "type": "select", "options": ["营销", "技术"] },
 *     "tags":    { "type": "multi_select", "options": ["创业"] },
 *     "date":    { "type": "date" },
 *     "status":  { "type": "select", "options": ["Draft", "Published"] },
 *     "type":    { "type": "select", "options": ["Post"] }
 *   }
 * }
 *
 * 未提供 schema 时只输出「未经核验的映射草案」（verified=false），不能据此写入。
 */

const FIELD_TYPES = {
  title: ['title'],
  slug: ['rich_text'],
  summary: ['rich_text'],
  category: ['select'],
  tags: ['multi_select'],
  date: ['date'],
  status: ['select'],
  type: ['select']
}

function textItems(content) {
  return [{ type: 'text', text: { content: String(content) } }]
}

function validateSchema(schema) {
  const diagnostics = []
  if (!schema || typeof schema !== 'object') {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'schema.missing',
        file: 'schema-allowlist.json',
        message: '未提供 schema allowlist',
        suggestion: '提供经用户核验的 JSON（databaseId + properties）'
      })
    )
    return diagnostics
  }
  if (typeof schema.databaseId !== 'string' || !schema.databaseId.trim()) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'schema.database-id-missing',
        file: 'schema-allowlist.json',
        message: 'schema allowlist 缺少 databaseId',
        suggestion: '填入真实目标数据库 id（来自用户授权与核验）'
      })
    )
  }
  if (schema.verifiedBy !== 'user' && schema.remoteVerified !== true) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'schema.not-user-verified',
        file: 'schema-allowlist.json',
        message:
          'schema 既未被标记为用户核验（verifiedBy: "user"），也不是由 preflight 注入 client 读取的远端 schema',
        suggestion: '由用户在真实 Notion 数据库中核对列名/类型/选项后填写'
      })
    )
  }
  if (!schema.properties || typeof schema.properties !== 'object') {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'schema.properties-missing',
        file: 'schema-allowlist.json',
        message: 'schema allowlist 缺少 properties',
        suggestion: '逐列登记 name → { type, options? }'
      })
    )
  }
  return diagnostics
}

function checkPropertyType(target, schema, field, diagnostics) {
  const property =
    schema.properties && typeof schema.properties === 'object'
      ? schema.properties[target]
      : null
  if (!property || typeof property !== 'object') {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'schema.unknown-property',
        file: 'schema-allowlist.json',
        message: `映射目标属性不存在于 allowlist: ${target}（字段 ${field}）`,
        suggestion: '先核验真实列名，再写入 schema allowlist'
      })
    )
    return null
  }
  const allowed = FIELD_TYPES[field]
  if (!allowed.includes(property.type)) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'schema.type-mismatch',
        file: 'schema-allowlist.json',
        message: `属性 ${target} 类型为 ${property.type}，字段 ${field} 需要 ${allowed.join(
          ' / '
        )}`,
        suggestion: '核对 Notion 列类型或调整映射'
      })
    )
    return null
  }
  return property
}

function checkSelectOptions(target, property, values, diagnostics, code) {
  if (!Array.isArray(property.options) || property.options.length === 0) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'schema.options-missing',
        file: 'schema-allowlist.json',
        message: `属性 ${target} 是 ${property.type}，但 allowlist 未列出 options`,
        suggestion: '登记真实选项（无法离线核验时按 fail closed 停止）'
      })
    )
    return false
  }
  let ok = true
  for (const value of values) {
    if (!property.options.includes(value)) {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code,
          file: 'schema-allowlist.json',
          message: `选项 "${value}" 不在属性 ${target} 的 allowlist options 中`,
          suggestion: '在 Notion 中核对选项名，或修改 front matter/映射'
        })
      )
      ok = false
    }
  }
  return ok
}

/**
 * @param {object} article loadArticle() 的返回值
 * @param {{ mapping: object, values: object, schema?: object }} options
 */
function buildPropertyPayload(article, options) {
  const { mapping, values, schema = null } = options
  const data = article.frontmatter || {}
  const diagnostics = []
  const properties = {}
  const notes = []
  let verified = false

  // A4: 目标属性名碰撞会互相覆盖，必须拒绝（即使绕过 resolveMapping 直接调用）。
  const targets = FIELD_ORDER.map(field => mapping[field])
  const duplicatedTargets = [...new Set(targets.filter((t, i) => targets.indexOf(t) !== i))]
  if (duplicatedTargets.length > 0) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'payload.mapping-target-collision',
        file: 'article.md',
        message: `多个本地字段映射到同一属性: ${duplicatedTargets.join(', ')}`,
        suggestion: '为每个本地字段指定不同的目标属性名'
      })
    )
  }

  // A3: 草稿值与发布值相同等于绕过发布门。
  const statusDraftEqualsPublish =
    normalizeStatusValue(values.status_draft) ===
    normalizeStatusValue(values.status_publish)
  if (statusDraftEqualsPublish) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'payload.status-draft-equals-publish',
        file: 'article.md',
        message: 'status_draft 与 status_publish 取值相同，会把草稿当成已发布',
        suggestion: '为草稿与发布状态设置不同的选项名'
      })
    )
  }

  if (schema) {
    diagnostics.push(...validateSchema(schema))
  } else {
    diagnostics.push(
      createDiagnostic({
        severity: 'info',
        code: 'payload.schema-unverified',
        file: 'article.md',
        message:
          '未提供 schema allowlist：以下只是映射草案，未与真实 Notion 库核验',
        suggestion: 'push 前提供 --schema（用户核验过的列名/类型/选项）'
      })
    )
  }

  if (data.status === 'published') {
    notes.push('status 省略：本工具不执行 Published 发布')
  }

  for (const field of FIELD_ORDER) {
    const target = mapping[field]
    let property = null
    if (schema) {
      property = checkPropertyType(target, schema, field, diagnostics)
    }

    if (field === 'title') {
      properties[target] = {
        type: 'title',
        value: textItems(data.title || ''),
        verified: Boolean(property)
      }
    } else if (field === 'slug' || field === 'summary') {
      properties[target] = {
        type: 'rich_text',
        value: textItems(data[field] || ''),
        verified: Boolean(property)
      }
    } else if (field === 'category') {
      if (
        property &&
        !checkSelectOptions(
          target,
          property,
          [data.category],
          diagnostics,
          'schema.select-option-unknown'
        )
      ) {
        property = null
      }
      properties[target] = {
        type: 'select',
        value: { name: data.category || '' },
        verified: Boolean(property)
      }
    } else if (field === 'tags') {
      const tags = Array.isArray(data.tags) ? data.tags : []
      if (
        property &&
        !checkSelectOptions(
          target,
          property,
          tags,
          diagnostics,
          'schema.multi-select-option-unknown'
        )
      ) {
        property = null
      }
      properties[target] = {
        type: 'multi_select',
        value: tags.map(name => ({ name })),
        verified: Boolean(property)
      }
    } else if (field === 'date') {
      properties[target] = {
        type: 'date',
        value: data.date ? { start: data.date } : null,
        verified: Boolean(property)
      }
    } else if (field === 'status') {
      if (statusDraftEqualsPublish) continue
      if (data.status === 'published') continue
      if (
        property &&
        !checkSelectOptions(
          target,
          property,
          [values.status_draft],
          diagnostics,
          'schema.select-option-unknown'
        )
      ) {
        property = null
      }
      properties[target] = {
        type: 'select',
        value: { name: values.status_draft },
        verified: Boolean(property)
      }
    } else if (field === 'type') {
      if (
        property &&
        !checkSelectOptions(
          target,
          property,
          [values.type_post],
          diagnostics,
          'schema.select-option-unknown'
        )
      ) {
        property = null
      }
      properties[target] = {
        type: 'select',
        value: { name: values.type_post },
        verified: Boolean(property)
      }
    }
  }

  const pageCover = article.cover
    ? {
        mode: 'pending-upload',
        localPath: article.cover.path,
        reason: '本工具未实现图片上传，封面不会写入 Notion'
      }
    : null
  if (article.cover) {
    diagnostics.push(
      createDiagnostic({
        severity: 'warning',
        code: 'payload.cover-pending-upload',
        file: 'article.md',
        line:
          article.fieldLines && article.fieldLines.cover
            ? article.fieldLines.cover
            : null,
        message: `封面只登记为待上传清单: ${article.cover.path}`,
        suggestion: '先人工确认持久媒体策略，再考虑实现真实上传'
      })
    )
  }

  const errors = diagnostics.filter(item => item.severity === 'error')
  if (schema) {
    // 只有所有被映射的字段都通过 allowlist 校验，才认为 payload 可写入
    const unchecked = Object.entries(properties).filter(
      ([, value]) => !value.verified
    )
    verified = errors.length === 0 && unchecked.length === 0
    if (!verified) {
      notes.push('payload 未通过 allowlist 全量校验，禁止写入')
    }
  }

  return { properties, pageCover, verified, notes, diagnostics }
}

module.exports = { buildPropertyPayload, FIELD_TYPES, validateSchema }
