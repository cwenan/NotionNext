'use strict'

/**
 * 本地字段 → Notion 属性名映射默认值。
 *
 * 默认值与 conf/notion.config.js 的 NOTION_PROPERTY_NAME 保持一致（单测校验）。
 * 本工具默认**不 require 该配置模块、不读取任何环境变量**，避免顺带读取
 * NOTION_TOKEN_V2 等凭据；需要项目自定义映射时，用 --mapping 显式传入 JSON。
 *
 * 这些默认值不是真实目标库 schema，push 必须另附用户核验过的 schema allowlist。
 */

const DEFAULT_PROPERTY_MAPPING = {
  title: 'title',
  slug: 'slug',
  summary: 'summary',
  category: 'category',
  tags: 'tags',
  date: 'date',
  status: 'status',
  type: 'type'
}

const DEFAULT_VALUE_MAPPING = {
  status_publish: 'Published',
  status_draft: 'Draft',
  type_post: 'Post'
}

const FIELD_ORDER = [
  'title',
  'slug',
  'summary',
  'category',
  'tags',
  'date',
  'status',
  'type'
]

function normalizeStatusValue(value) {
  return String(value == null ? '' : value)
    .trim()
    .toLowerCase()
}

/**
 * 校验属性目标名唯一，并禁止 status_draft 与 status_publish 取值相同。
 * 二者相同意味着「草稿」状态实际上等于发布值，会绕过发布门。
 */
function assertMappingInvariants(mapping, values) {
  const owners = new Map()
  for (const field of FIELD_ORDER) {
    const target = mapping[field]
    if (owners.has(target)) {
      throw new Error(
        `mapping.target-collision: 字段 ${owners.get(
          target
        )} 与 ${field} 都映射到属性 ${target}`
      )
    }
    owners.set(target, field)
  }
  if (
    normalizeStatusValue(values.status_draft) ===
    normalizeStatusValue(values.status_publish)
  ) {
    throw new Error(
      'mapping.status-draft-equals-publish: status_draft 不能与 status_publish 相同（会绕过发布门）'
    )
  }
}

function resolveMapping(overrides = {}) {
  const mapping = { ...DEFAULT_PROPERTY_MAPPING }
  const values = { ...DEFAULT_VALUE_MAPPING }
  const unknown = []
  for (const [key, value] of Object.entries(overrides || {})) {
    if (key in mapping) {
      if (typeof value !== 'string' || value.trim() === '') {
        throw new Error(`mapping.${key} 必须是非空字符串`)
      }
      mapping[key] = value
    } else if (key in values) {
      if (typeof value !== 'string' || value.trim() === '') {
        throw new Error(`mapping.${key} 必须是非空字符串`)
      }
      values[key] = value
    } else {
      unknown.push(key)
    }
  }
  if (unknown.length > 0) {
    throw new Error(`未知的 mapping 字段: ${unknown.join(', ')}`)
  }
  assertMappingInvariants(mapping, values)
  return { mapping, values }
}

module.exports = {
  DEFAULT_PROPERTY_MAPPING,
  DEFAULT_VALUE_MAPPING,
  FIELD_ORDER,
  resolveMapping,
  assertMappingInvariants,
  normalizeStatusValue
}
