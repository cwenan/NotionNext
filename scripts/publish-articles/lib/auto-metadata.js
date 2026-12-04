'use strict'

const { SLUG_SAFE_RE } = require('./seo')

const SLUG_ALGORITHM = 'id-title-v1'
const SUMMARY_ALGORITHM = 'text-excerpt-v4'
const SUMMARY_MAX_CODE_POINTS = 120
const SLUG_MAX_LENGTH = 60

function truncateCodePoints(value, max = SUMMARY_MAX_CODE_POINTS) {
  const chars = Array.from(value)
  if (chars.length <= max) return value
  if (max <= 0) return ''
  return `${chars.slice(0, max - 1).join('')}…`
}

function buildSlugFromId(id, hashText, title = '') {
  const digest = String(hashText(String(id))).slice(0, 8).toLowerCase()
  const normalized = String(title)
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (!normalized) return `post-${digest}`
  const base = normalized
  const suffix = `-${digest}`
  const slug = `${base.slice(0, SLUG_MAX_LENGTH - suffix.length).replace(/-+$/g, '')}${suffix}`
  return SLUG_SAFE_RE.test(slug) ? slug : `post-${digest}`
}

const IMAGE_LINK_RE = /!\[[^\]]*\]\((?:[^()]|\([^()]*\))*\)/g

function readableParagraph(lines) {
  return lines.join('\n')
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
      if (close && close[1][0] === fence.char && close[1].length >= fence.length) fence = null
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
    const standaloneImage = trimmed.startsWith('![') && !trimmed.replace(IMAGE_LINK_RE, ' ').trim()
    if (fenceMatch || divider || !trimmed || /^\s{0,3}#{1,6}(?:\s|$)/.test(line) || standaloneImage) {
      const text = readableParagraph(paragraph)
      if (text) return truncateCodePoints(text, max)
      paragraph.length = 0
      if (standaloneImage) afterImage = true
      else if (trimmed) afterImage = false
      if (fenceMatch) fence = { char: fenceMatch[1][0], length: fenceMatch[1].length }
      continue
    }
    // Match the publisher's italic caption syntax, also allowing a blank line after the image.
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

function resolveMetadata({ frontmatter = {}, body = '', hashText }) {
  const slugMissing = frontmatter.slug === undefined || frontmatter.slug === null || (typeof frontmatter.slug === 'string' && frontmatter.slug.trim() === '')
  const summaryMissing = frontmatter.summary === undefined || frontmatter.summary === null || (typeof frontmatter.summary === 'string' && frontmatter.summary.trim() === '')
  const slug = slugMissing && typeof frontmatter.id === 'string' && frontmatter.id
    ? buildSlugFromId(frontmatter.id, hashText, frontmatter.title || '')
    : frontmatter.slug
  const summary = summaryMissing ? buildSummaryFromBody(body) : frontmatter.summary
  const diagnostics = []
  if (slugMissing && !slug) diagnostics.push({ severity: 'error', code: 'metadata.slug-unavailable', message: '无法生成稳定 slug' })
  if (summaryMissing && !summary) diagnostics.push({ severity: 'error', code: 'metadata.summary-unavailable', message: '无法从正文生成摘要' })
  const generatedSlug = slugMissing && Boolean(slug)
  const generatedSummary = summaryMissing && Boolean(summary)
  return {
    slug,
    slugSource: generatedSlug ? 'generated' : slugMissing ? 'missing' : 'manual',
    summary,
    summarySource: generatedSummary ? 'generated' : summaryMissing ? 'missing' : 'manual',
    algorithm: { slug: SLUG_ALGORITHM, summary: SUMMARY_ALGORITHM },
    summaryHash: generatedSummary && typeof hashText === 'function' ? hashText(summary) : null,
    diagnostics
  }
}

module.exports = {
  SLUG_ALGORITHM,
  SUMMARY_ALGORITHM,
  SUMMARY_MAX_CODE_POINTS,
  SLUG_MAX_LENGTH,
  buildSlugFromId,
  buildSummaryFromBody,
  truncateCodePoints,
  resolveMetadata
}
