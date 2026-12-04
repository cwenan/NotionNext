'use strict'

/**
 * 浏览器内的确定性字段预填（纯函数）。
 *
 * 与 `lib/article-assistant/metadata-draft.js` 的规则保持一致：标题只取正文
 * 第一个明确的 Markdown 一级标题，摘要按 publisher 的 text-excerpt 规则摘录。
 * slug 没有稳定 id 可用，因此只做标题规范化，并在界面标为“本地规则”，不冒称
 * AI 语义生成、不表示已登记或唯一。
 *
 * 该模块不联网、不读写存储、不访问凭据，只处理调用方传入的正文。
 */

const SUMMARY_ALGORITHM = 'text-excerpt-v4'
const SUMMARY_MAX_CODE_POINTS = 120
const SLUG_MAX_LENGTH = 60

const FENCE_OPEN_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/
const FENCE_CLOSE_RE = /^\s{0,3}(`{3,}|~{3,})\s*$/
const H1_RE = /^#\s+(.*)$/
const IMAGE_LINK_RE = /!\[[^\]]*\]\((?:[^()]|\([^()]*\))*\)/g

function truncateCodePoints(value, max = SUMMARY_MAX_CODE_POINTS) {
  const chars = Array.from(value)
  if (chars.length <= max) return value
  if (max <= 0) return ''
  return `${chars.slice(0, max - 1).join('')}…`
}

function readableParagraph(lines) {
  return lines
    .join('\n')
    .replace(IMAGE_LINK_RE, ' ')
    .replace(/\[([^\]]*)\]\((?:[^()]|\([^()]*\))*\)/g, '$1')
    .replace(/`+[^`]*`+/g, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/^\s{0,3}>\s?/gm, '')
    .replace(/^\s{0,3}[-*+]\s+/gm, '')
    .replace(/^\s{0,3}\d+[.)]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * 与 lib/article-assistant/metadata-draft.js 的 extractBodyTitle 同义：
 * 只识别行首 `# `，跳过围栏代码，不把 `#标题` / `## 标题` 当成一级标题。
 */
function extractBodyTitle(body) {
  const lines = String(body || '').split(/\r?\n/)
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
        // 反引号围栏 info 含反引号：不是合法开围栏，按普通文本继续找 H1。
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

/**
 * 与 publisher 的 text-excerpt-v4 一致：跳过标题、围栏代码、缩进代码、
 * 分割线、独立图片和图片说明，取第一段可读正文，最多 120 个码点。
 */
function buildSummaryFromBody(body, options = {}) {
  if (typeof body !== 'string') return null
  const max = options.max === undefined ? SUMMARY_MAX_CODE_POINTS : options.max
  const lines = body.split(/\r?\n/)
  const paragraph = []
  let fence = null
  let afterImage = false
  let indentedCode = false

  for (const [index, line] of lines.entries()) {
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/)
    if (fence) {
      const close = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/)
      if (
        close &&
        close[1][0] === fence.char &&
        close[1].length >= fence.length
      ) {
        fence = null
      }
      continue
    }
    const trimmed = line.trim()
    const indented = /^(?: {4,}|\t)/.test(line)
    if (indentedCode) {
      if (!trimmed || indented) continue
      indentedCode = false
    }
    if (indented && (index === 0 || lines[index - 1].trim() === '')) {
      indentedCode = true
      afterImage = false
      continue
    }
    const divider = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)
    const standaloneImage =
      trimmed.startsWith('![') && !trimmed.replace(IMAGE_LINK_RE, ' ').trim()
    if (
      fenceMatch ||
      divider ||
      !trimmed ||
      /^\s{0,3}#{1,6}(?:\s|$)/.test(line) ||
      standaloneImage
    ) {
      const text = readableParagraph(paragraph)
      if (text) return truncateCodePoints(text, max)
      paragraph.length = 0
      if (standaloneImage) afterImage = true
      else if (trimmed) afterImage = false
      if (fenceMatch) {
        fence = { char: fenceMatch[1][0], length: fenceMatch[1].length }
      }
      continue
    }
    if (afterImage && /^(?:\*[^*]+\*|_[^_]+_)$/.test(trimmed)) {
      afterImage = false
      continue
    }
    afterImage = false
    paragraph.push(line)
  }

  const text = readableParagraph(paragraph)
  return text ? truncateCodePoints(text, max) : null
}

function buildSlugFromTitle(title) {
  const normalized = String(title || '')
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (!normalized) return ''
  return normalized.slice(0, SLUG_MAX_LENGTH).replace(/-+$/g, '')
}

function isBlank(value) {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '')
  )
}

/**
 * 只补空字段，绝不覆盖调用方传入的手填值。
 *
 * @param {{ fields: object, body: string }} input
 * @returns {{ fields: object, sources: object, notes: string[] }}
 */
function buildOfflinePrefill(input = {}) {
  const current =
    input.fields && typeof input.fields === 'object' ? input.fields : {}
  const body = typeof input.body === 'string' ? input.body : ''
  const fields = { ...current }
  if (Array.isArray(fields.tags)) {
    fields.tags = fields.tags.slice()
  } else if (fields.tags === undefined || fields.tags === null) {
    fields.tags = []
  }
  const sources = {}

  if (isBlank(fields.title)) {
    const extracted = extractBodyTitle(body)
    if (extracted.title) {
      fields.title = extracted.title
      sources.title = 'body'
    }
  }

  if (isBlank(fields.slug) && !isBlank(fields.title)) {
    const slug = buildSlugFromTitle(fields.title)
    if (slug) {
      fields.slug = slug
      sources.slug = 'rule'
    }
  }

  if (isBlank(fields.summary)) {
    const summary = buildSummaryFromBody(body)
    if (summary) {
      fields.summary = summary
      sources.summary = 'body'
    }
  }

  return {
    fields,
    sources,
    notes: [
      '本地离线预填：只按正文标题与段落做确定性提取，不调用 AI。',
      'slug 只是从标题规范化，尚未登记或核验唯一性。',
      '分类、日期、标签与封面不会被猜测，请自行补充。'
    ]
  }
}

export {
  SUMMARY_ALGORITHM,
  SUMMARY_MAX_CODE_POINTS,
  buildOfflinePrefill,
  buildSlugFromTitle,
  buildSummaryFromBody,
  extractBodyTitle,
  truncateCodePoints
}
