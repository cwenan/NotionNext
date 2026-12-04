'use strict'

/**
 * Small, safe Markdown preview parser.
 *
 * This deliberately produces a literal AST instead of HTML. The React renderer
 * only creates known elements, so raw HTML in the article body is displayed as
 * text and never executed. Links are limited to http/https and images are
 * represented as placeholders so the preview never fetches local or remote
 * media.
 */

const MAX_LINK_LENGTH = 2048
const MAX_ALT_LENGTH = 200
const MAX_CODE_LANGUAGE = 30

const FENCE_RE = /^(`{3,}|~{3,})\s*([^\s`]*)\s*$/
const FENCE_CLOSE_RE = /^(`{3,}|~{3,})\s*$/
const HEADING_RE = /^(#{1,6})\s+(.*)$/
const HR_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/
const LIST_RE = /^([ \t]*)([-*+]|\d+[.)])[ \t]+(.*)$/
const QUOTE_RE = /^\s*>\s?(.*)$/
const IMAGE_ONLY_RE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/
const TASK_RE = /^\[( |x|X)\]\s+(.*)$/
const RAW_HTML_RE = /^(?:<\/?[a-zA-Z][^>]*>|<!--|<!DOCTYPE\b)/i
const TABLE_SEPARATOR_RE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/

function normalizeBody(body) {
  return String(body || '')
    .replace(/\r\n?/g, '\n')
    .replace(/\uFEFF/, '')
}

function isSafeHttpUrl(href) {
  if (typeof href !== 'string') return null
  const value = href.trim()
  if (!value || value.length > MAX_LINK_LENGTH) return null
  if (/[\u0000-\u001f\u007f]/.test(value)) return null
  let parsed
  try {
    parsed = new URL(value)
  } catch (error) {
    return null
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
  if (parsed.username || parsed.password) return null
  if (!parsed.hostname) return null
  return parsed.href
}

function mergeTextSegments(segments) {
  const merged = []
  for (const segment of segments) {
    if (!segment) continue
    const previous = merged[merged.length - 1]
    if (previous && previous.type === 'text' && segment.type === 'text') {
      previous.text += segment.text
    } else {
      merged.push(segment)
    }
  }
  return merged
}

function parseInline(text) {
  const source = String(text || '')
  const segments = []
  let buffer = ''

  const flush = () => {
    if (buffer) {
      segments.push({ type: 'text', text: buffer })
      buffer = ''
    }
  }

  let i = 0
  while (i < source.length) {
    const rest = source.slice(i)

    if (rest[0] === '\\' && rest.length > 1) {
      buffer += rest[1]
      i += 2
      continue
    }

    let match = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/.exec(rest)
    if (match) {
      flush()
      segments.push({
        type: 'image',
        alt: match[1].slice(0, MAX_ALT_LENGTH),
        title: match[3] || null
      })
      i += match[0].length
      continue
    }

    match = /^\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/.exec(rest)
    if (match) {
      flush()
      const safeHref = isSafeHttpUrl(match[2])
      segments.push({
        type: safeHref ? 'link' : 'disabledLink',
        text: match[1],
        href: safeHref
      })
      i += match[0].length
      continue
    }

    match = /^`([^`]+)`/.exec(rest)
    if (match) {
      flush()
      segments.push({ type: 'code', text: match[1] })
      i += match[0].length
      continue
    }

    match = /^\*\*([^*]+)\*\*/.exec(rest) || /^__([^_]+)__/.exec(rest)
    if (match) {
      flush()
      segments.push({ type: 'strong', text: match[1] })
      i += match[0].length
      continue
    }

    match = /^\*([^*\s][^*]*)\*/.exec(rest) || /^_([^_\s][^_]*)_/.exec(rest)
    if (match) {
      flush()
      segments.push({ type: 'em', text: match[1] })
      i += match[0].length
      continue
    }

    match = /^~~([^~]+)~~/.exec(rest)
    if (match) {
      flush()
      segments.push({ type: 'del', text: match[1] })
      i += match[0].length
      continue
    }

    buffer += rest[0]
    i += 1
  }

  flush()
  return mergeTextSegments(segments)
}

function splitTableRow(line) {
  return String(line)
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map(cell => cell.trim())
}

function isFenceClose(line, marker) {
  const match = FENCE_CLOSE_RE.exec(line)
  return Boolean(
    match && match[1][0] === marker[0] && match[1].length >= marker.length
  )
}

function isBlockStart(line, nextLine) {
  const trimmed = line.trim()
  return (
    FENCE_RE.test(line) ||
    HEADING_RE.test(line) ||
    HR_RE.test(line) ||
    LIST_RE.test(line) ||
    QUOTE_RE.test(line) ||
    RAW_HTML_RE.test(trimmed) ||
    IMAGE_ONLY_RE.test(trimmed) ||
    (line.includes('|') &&
      nextLine !== undefined &&
      TABLE_SEPARATOR_RE.test(nextLine))
  )
}

function parseMarkdownPreview(body) {
  const lines = normalizeBody(body).split('\n')
  const blocks = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()

    if (trimmed === '') {
      i += 1
      continue
    }

    const fence = FENCE_RE.exec(line)
    if (fence) {
      const marker = fence[1]
      const language = (fence[2] || '').slice(0, MAX_CODE_LANGUAGE)
      const collected = []
      i += 1
      while (i < lines.length) {
        if (isFenceClose(lines[i], marker)) {
          i += 1
          break
        }
        collected.push(lines[i])
        i += 1
      }
      blocks.push({
        type: 'code',
        language,
        text: collected.join('\n')
      })
      continue
    }

    const heading = HEADING_RE.exec(line)
    if (heading) {
      blocks.push({
        type: 'heading',
        level: heading[1].length,
        children: parseInline(heading[2].trim())
      })
      i += 1
      continue
    }

    if (HR_RE.test(line)) {
      blocks.push({ type: 'hr' })
      i += 1
      continue
    }

    if (QUOTE_RE.test(line)) {
      const collected = []
      while (i < lines.length && QUOTE_RE.test(lines[i])) {
        collected.push(QUOTE_RE.exec(lines[i])[1])
        i += 1
      }
      blocks.push({
        type: 'blockquote',
        children: parseInline(collected.join('\n'))
      })
      continue
    }

    if (LIST_RE.test(line)) {
      const first = LIST_RE.exec(line)
      const ordered = /^\d/.test(first[2])
      const items = []
      while (i < lines.length) {
        const match = LIST_RE.exec(lines[i])
        if (!match) break
        const indentation = match[1].replace(/\t/g, '  ').length
        const depth = Math.min(3, Math.floor(indentation / 2))
        const task = TASK_RE.exec(match[3])
        items.push({
          depth,
          checked: task ? task[1].toLowerCase() === 'x' : null,
          children: parseInline(task ? task[2] : match[3])
        })
        i += 1
      }
      blocks.push({
        type: 'list',
        ordered,
        start: ordered ? Number.parseInt(first[2], 10) || 1 : null,
        items
      })
      continue
    }

    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      TABLE_SEPARATOR_RE.test(lines[i + 1])
    ) {
      const headers = splitTableRow(line).map(parseInline)
      const rows = []
      i += 2
      while (i < lines.length && lines[i].includes('|')) {
        const row = lines[i]
        if (row.trim() === '') break
        rows.push(splitTableRow(row).map(parseInline))
        i += 1
      }
      blocks.push({ type: 'table', headers, rows })
      continue
    }

    const image = IMAGE_ONLY_RE.exec(trimmed)
    if (image) {
      blocks.push({
        type: 'image',
        alt: image[1].slice(0, MAX_ALT_LENGTH),
        title: image[3] || null
      })
      i += 1
      continue
    }

    if (RAW_HTML_RE.test(trimmed)) {
      const collected = []
      while (i < lines.length && lines[i].trim() !== '') {
        collected.push(lines[i])
        i += 1
      }
      blocks.push({ type: 'rawHtml', text: collected.join('\n') })
      continue
    }

    if (/^(?: {4,}|\t)/.test(line) && (i === 0 || lines[i - 1].trim() === '')) {
      const collected = []
      while (i < lines.length) {
        if (lines[i].trim() === '') {
          collected.push('')
          i += 1
          continue
        }
        if (!/^(?: {4,}|\t)/.test(lines[i])) break
        collected.push(lines[i].replace(/^(?: {4}|\t)/, ''))
        i += 1
      }
      while (collected.length > 0 && collected[collected.length - 1] === '') {
        collected.pop()
      }
      blocks.push({
        type: 'code',
        language: '',
        text: collected.join('\n')
      })
      continue
    }

    const collected = []
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !isBlockStart(lines[i], lines[i + 1])
    ) {
      collected.push(lines[i])
      i += 1
    }
    if (collected.length === 0) {
      collected.push(line)
      i += 1
    }
    blocks.push({
      type: 'paragraph',
      children: parseInline(collected.join('\n'))
    })
  }

  return blocks
}

module.exports = {
  isSafeHttpUrl,
  normalizeBody,
  parseInline,
  parseMarkdownPreview,
  splitTableRow
}
