'use strict'

/**
 * 服务端元数据草稿（纯函数）。
 *
 * - 不读写文件、不联网、不读环境变量、不接触 Notion。
 * - slug / summary / URL 直接复用 publisher 的规则：
 *   scripts/publish-articles/lib/auto-metadata.js 的 buildSlugFromId /
 *   buildSummaryFromBody，以及 scripts/publish-articles/lib/preview.js 的
 *   buildPreview。
 * - 手填值优先；缺标题只从正文中明确的 Markdown 一级标题提取（跳过代码围栏），
 *   提取不到就标待补，不猜测、不生成标题。
 * - 缺稳定 id 不生成 slug；缺 tags/category/date/cover 如实列入 pending。
 * - 结果只是本地草稿：不表示 Notion schema 已校验、可提交或远端已存在。
 */

const crypto = require('crypto')
// 与 auto-metadata.resolveMetadata 使用同一 slug/摘要算法与实现；这里不直接调用
// resolveMetadata，是因为它把非字符串的 slug/summary 也当作手填值，而草稿需要把
// 这类畸形值标成 invalid、不静默当成有效手填值。
const {
  SLUG_ALGORITHM,
  SUMMARY_ALGORITHM,
  buildSlugFromId,
  buildSummaryFromBody
} = require('../../scripts/publish-articles/lib/auto-metadata')
const { buildPreview } = require('../../scripts/publish-articles/lib/preview')
const { isValidDate } = require('../../scripts/publish-articles/lib/article')

const FIELD_SOURCE = {
  MANUAL: 'manual',
  GENERATED: 'generated',
  BODY_H1: 'body-h1',
  MISSING: 'missing',
  INVALID: 'invalid'
}

const URL_OPTION_KEYS = [
  'siteUrl',
  'postUrlPrefix',
  'categoryPrefixMap',
  'pseudoStatic',
  'registeredSlug'
]

// CommonMark 围栏边界：开围栏最多 3 个空格缩进（Tab 计 4 列，不算围栏）；
// 反引号围栏的 info string 不能含反引号，否则只是普通文本，不能吞掉后面的 H1。
const FENCE_OPEN_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/
const FENCE_CLOSE_RE = /^\s{0,3}(`{3,}|~{3,})\s*$/
const H1_RE = /^#\s+(.*)$/

// 与 publisher 的 auto-prepare.hashText 一致：sha256 hex，保证生成结果可复现。
function hashText(value) {
  return crypto
    .createHash('sha256')
    .update(String(value))
    .digest('hex')
}

function isBlank(value) {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '')
  )
}

function classifyText(value) {
  if (isBlank(value)) return { value: null, source: FIELD_SOURCE.MISSING }
  if (typeof value !== 'string') {
    return { value, source: FIELD_SOURCE.INVALID }
  }
  return { value, source: FIELD_SOURCE.MANUAL }
}

function classifyTags(value) {
  if (value === undefined || value === null) {
    return { value: [], source: FIELD_SOURCE.MISSING }
  }
  if (!Array.isArray(value)) {
    return { value, source: FIELD_SOURCE.INVALID }
  }
  if (value.length === 0) {
    return { value: [], source: FIELD_SOURCE.MISSING }
  }
  const valid = value.every(
    tag => typeof tag === 'string' && tag.trim() !== ''
  )
  return {
    value: value.slice(),
    source: valid ? FIELD_SOURCE.MANUAL : FIELD_SOURCE.INVALID
  }
}

function classifyDate(value) {
  if (isBlank(value)) return { value: null, source: FIELD_SOURCE.MISSING }
  if (typeof value !== 'string' || !isValidDate(value)) {
    return { value, source: FIELD_SOURCE.INVALID }
  }
  return { value, source: FIELD_SOURCE.MANUAL }
}

/**
 * 只识别正文里明确的 Markdown 一级标题（行首 `# `），并跳过 fenced code。
 * 与 publisher 的 HEADING_RE 一样，不把 `#标题`、`## 标题` 或缩进/引用里的
 * 标题算作正文标题。
 */
function extractBodyTitle(body) {
  const lines = String(body).split(/\r?\n/)
  let fence = null
  let title = null
  let count = 0

  for (const line of lines) {
    if (fence) {
      const close = FENCE_CLOSE_RE.exec(line)
      if (
        close &&
        close[1][0] === fence.char &&
        close[1].length >= fence.length
      ) {
        fence = null
      }
      continue
    }

    const open = FENCE_OPEN_RE.exec(line)
    if (open) {
      const char = open[2][0]
      const info = open[3]
      if (char === '`' && info.includes('`')) {
        // 反引号围栏的 info 含反引号：不是合法开围栏，按普通文本继续找 H1。
      } else {
        fence = { char, length: open[2].length }
        continue
      }
    }

    const heading = H1_RE.exec(line)
    if (!heading) continue
    const text = heading[1].trim()
    if (!text) continue
    count += 1
    if (title === null) title = text
  }

  return { title, count }
}

function resolveTitle(fields) {
  const manual = classifyText(fields.title)
  if (manual.source !== FIELD_SOURCE.MISSING) {
    return { field: manual, h1Count: 0 }
  }
  const extracted = extractBodyTitle(
    typeof fields.body === 'string' ? fields.body : ''
  )
  if (extracted.title === null) {
    return {
      field: { value: null, source: FIELD_SOURCE.MISSING },
      h1Count: extracted.count
    }
  }
  return {
    field: { value: extracted.title, source: FIELD_SOURCE.BODY_H1 },
    h1Count: extracted.count
  }
}

function resolveSlug(fields, idField, titleField) {
  const manual = classifyText(fields.slug)
  if (manual.source !== FIELD_SOURCE.MISSING) return manual
  if (idField.source !== FIELD_SOURCE.MANUAL) {
    return { value: null, source: FIELD_SOURCE.MISSING }
  }
  const title = typeof titleField.value === 'string' ? titleField.value : ''
  return {
    value: buildSlugFromId(idField.value, hashText, title),
    source: FIELD_SOURCE.GENERATED
  }
}

function resolveSummary(fields, body) {
  const manual = classifyText(fields.summary)
  if (manual.source !== FIELD_SOURCE.MISSING) return manual
  const summary = buildSummaryFromBody(body)
  if (!summary) return { value: null, source: FIELD_SOURCE.MISSING }
  return { value: summary, source: FIELD_SOURCE.GENERATED }
}

function buildDraftUrl(values, options = {}) {
  const safeOptions =
    options && typeof options === 'object' ? options : {}
  // 纯空白的登记值等同缺失：既不覆盖草稿 slug，也不绕过缺 slug 防护。
  const registeredSlug =
    typeof safeOptions.registeredSlug === 'string' &&
    safeOptions.registeredSlug.trim() !== ''
      ? safeOptions.registeredSlug
      : ''
  const previewOptions = {}
  for (const key of URL_OPTION_KEYS) {
    if (key === 'registeredSlug') continue
    if (safeOptions[key] !== undefined) previewOptions[key] = safeOptions[key]
  }
  if (registeredSlug) previewOptions.registeredSlug = registeredSlug

  const slug = typeof values.slug === 'string' ? values.slug : ''
  const preview = buildPreview(
    {
      frontmatter: {
        title: values.title,
        summary: values.summary,
        slug,
        category: values.category,
        date: values.date
      }
    },
    previewOptions
  )

  const notes = preview.notes.slice()
  const unresolved = preview.unresolved.slice()
  let status = preview.status
  let url = preview.url
  let path = preview.path

  // buildPath 只在 prefix 含 %slug% 时才把空 slug 标 unresolved；这里统一
  // 兜底：既没有草稿 slug、也没有已登记 slug 时，不给出可用的文章 URL，
  // 也不保留半截 path。
  if (!slug && !registeredSlug) {
    status = 'unresolved'
    url = null
    path = null
    if (!unresolved.some(item => /slug/i.test(item))) {
      unresolved.push('缺少 slug：无法推算文章 URL')
    }
  }

  notes.push('计划 URL：仅按本地规则推算，未发布、未回读验证。')

  return {
    status,
    planned: true,
    verified: false,
    url: status === 'resolved' ? url : null,
    path,
    notes,
    unresolved
  }
}

function addPending(pending, field, value, missingMessage, invalidMessage) {
  if (value.source === FIELD_SOURCE.MISSING) {
    pending.push({ field, reason: 'missing', message: missingMessage })
  } else if (value.source === FIELD_SOURCE.INVALID) {
    pending.push({ field, reason: 'invalid', message: invalidMessage })
  }
}

/**
 * @param {{ body?: string, fields?: object }} input 正文与现有 front matter 字段
 * @param {{ siteUrl?: string, postUrlPrefix?: string, categoryPrefixMap?: object,
 *   pseudoStatic?: boolean, registeredSlug?: string }} [options]
 *   URL 选项原样交给 publisher 的 buildPreview；不提供就输出 unresolved。
 */
function buildMetadataDraft(input = {}, options = {}) {
  const source = input && typeof input === 'object' ? input : {}
  const body = source.body
  const bodyForParse = typeof body === 'string' ? body : ''
  const fields =
    source.fields &&
    typeof source.fields === 'object' &&
    !Array.isArray(source.fields)
      ? source.fields
      : {}

  const idField = classifyText(fields.id)
  const title = resolveTitle({ title: fields.title, body })
  const slug = resolveSlug(fields, idField, title.field)
  const summary = resolveSummary(fields, bodyForParse)
  const category = classifyText(fields.category)
  const tags = classifyTags(fields.tags)
  const date = classifyDate(fields.date)
  const cover = classifyText(fields.cover)

  const summaryHash =
    summary.source === FIELD_SOURCE.GENERATED ? hashText(summary.value) : null

  const url = buildDraftUrl(
    {
      slug: slug.value,
      title: typeof title.field.value === 'string' ? title.field.value : null,
      summary:
        typeof summary.value === 'string' ? summary.value : null,
      category:
        category.source === FIELD_SOURCE.MANUAL ? category.value : undefined,
      date: date.source === FIELD_SOURCE.MANUAL ? date.value : undefined
    },
    options
  )

  const pending = []
  addPending(
    pending,
    'title',
    title.field,
    '标题待补：正文没有明确的 Markdown 一级标题',
    '标题类型异常：需要字符串'
  )
  if (slug.source === FIELD_SOURCE.MISSING) {
    pending.push({
      field: 'slug',
      reason: 'missing',
      message:
        idField.source === FIELD_SOURCE.MANUAL
          ? 'slug 待补'
          : 'slug 待补：缺少稳定 id，无法按 publisher 规则生成'
    })
  } else if (slug.source === FIELD_SOURCE.INVALID) {
    pending.push({
      field: 'slug',
      reason: 'invalid',
      message: 'slug 类型异常：需要字符串'
    })
  }
  addPending(
    pending,
    'summary',
    summary,
    '摘要待补：正文没有可摘录的段落',
    '摘要类型异常：需要字符串'
  )
  addPending(
    pending,
    'tags',
    tags,
    'tags 待补：没有非空标签数组',
    'tags 类型异常：需要字符串数组'
  )
  addPending(
    pending,
    'category',
    category,
    'category 待补',
    'category 类型异常：需要字符串'
  )
  addPending(
    pending,
    'date',
    date,
    'date 待补：需要 YYYY-MM-DD',
    'date 不是有效的 YYYY-MM-DD'
  )
  addPending(
    pending,
    'cover',
    cover,
    'cover 待补',
    'cover 类型异常：需要字符串'
  )

  const diagnostics = []
  if (typeof body !== 'string') {
    diagnostics.push({
      severity: 'warning',
      code: 'metadata.body-invalid',
      message: '正文不是字符串，无法提取标题或摘要'
    })
  }
  if (idField.source === FIELD_SOURCE.MISSING) {
    diagnostics.push({
      severity: 'warning',
      code: 'metadata.id-missing',
      message: '缺少稳定 id：不会自动生成 slug'
    })
  } else if (idField.source === FIELD_SOURCE.INVALID) {
    diagnostics.push({
      severity: 'warning',
      code: 'metadata.id-invalid',
      message: 'id 不是字符串：不会自动生成 slug'
    })
  }
  if (title.field.source === FIELD_SOURCE.MISSING) {
    diagnostics.push({
      severity: 'warning',
      code: 'metadata.title-missing',
      message: '正文没有明确的 Markdown 一级标题，标题待补'
    })
  } else if (title.field.source === FIELD_SOURCE.INVALID) {
    diagnostics.push({
      severity: 'warning',
      code: 'metadata.title-invalid',
      message: 'title 不是字符串，未从正文标题覆盖手填值'
    })
  }
  if (title.h1Count > 1) {
    diagnostics.push({
      severity: 'warning',
      code: 'metadata.multiple-h1',
      message: `正文有 ${title.h1Count} 个一级标题，草稿只取第一个`
    })
  }
  if (slug.source === FIELD_SOURCE.MISSING) {
    diagnostics.push({
      severity: 'error',
      code: 'metadata.slug-unavailable',
      message: '无法生成稳定 slug'
    })
  } else if (slug.source === FIELD_SOURCE.INVALID) {
    diagnostics.push({
      severity: 'warning',
      code: 'metadata.slug-invalid',
      message: 'slug 不是字符串，未生成替代值'
    })
  }
  if (summary.source === FIELD_SOURCE.MISSING) {
    diagnostics.push({
      severity: 'error',
      code: 'metadata.summary-unavailable',
      message: '无法从正文生成摘要'
    })
  } else if (summary.source === FIELD_SOURCE.INVALID) {
    diagnostics.push({
      severity: 'warning',
      code: 'metadata.summary-invalid',
      message: 'summary 不是字符串，未生成替代值'
    })
  }

  const notes = [
    '本地元数据草稿：未校验 Notion schema、未写入远端、未上传封面。'
  ]
  if (title.field.source === FIELD_SOURCE.BODY_H1) {
    notes.push('标题取自正文第一个一级标题，确认后应写回 front matter。')
  }
  if (slug.source === FIELD_SOURCE.GENERATED) {
    notes.push(
      'slug 由稳定 id 与标题按 publisher 规则生成，固定后应写回 front matter 以复用。'
    )
  }
  if (summary.source === FIELD_SOURCE.GENERATED) {
    notes.push(
      '摘要按 publisher 规则从正文摘录，固定后应写回 front matter 以复用。'
    )
  }
  if (cover.source === FIELD_SOURCE.MANUAL) {
    notes.push('cover 只记录手填路径，未检查文件是否存在，也未上传。')
  }

  return {
    // 正文原样返回；本函数不修改正文，也不写回任何字段。
    body,
    fields: {
      id: idField,
      title: title.field,
      slug,
      summary,
      category,
      tags,
      date,
      cover
    },
    pending,
    diagnostics,
    url,
    readiness: {
      schemaVerified: false,
      readyToSubmit: false,
      remoteState: 'unknown'
    },
    algorithm: {
      slug: SLUG_ALGORITHM,
      summary: SUMMARY_ALGORITHM
    },
    summaryHash,
    notes
  }
}

module.exports = {
  FIELD_SOURCE,
  buildMetadataDraft,
  extractBodyTitle,
  hashText
}
