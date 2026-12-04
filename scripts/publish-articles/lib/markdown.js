'use strict'

const { createDiagnostic } = require('./diagnostics')

/**
 * 最小 Markdown → Notion block 草案转换（纯函数，无网络、无文件系统）。
 *
 * 支持：heading（h1-h6 降级为 heading_1..3）、paragraph、bulleted/numbered list（含一层嵌套）、
 * to_do、quote、fenced code、divider、GFM pipe table、行内 bold/italic/code/strike/link/image。
 *
 * 不支持的结构不静默丢弃：原始文本保留为 paragraph，并输出 warning/error 诊断。
 * 图片只登记为待上传清单（本轮不实现真实上传）。
 */

const FENCE_RE = /^(`{3,}|~{3,})\s*([^\s`]*)\s*$/
const HEADING_RE = /^(#{1,6})\s+(.*)$/
const HR_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/
const LIST_RE = /^([ ]*)([-*+]|\d+[.)])[ \t]+(.*)$/
const QUOTE_RE = /^\s*>\s?(.*)$/
const IMAGE_ONLY_RE = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)$/
const CAPTION_RE = /^\*([^*]+)\*$|^_([^_]+)_$/
const TABLE_SEPARATOR_RE = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/
const TASK_RE = /^\[( |x|X)\]\s+(.*)$/
const RAW_HTML_RE = /^<\/?[a-zA-Z][^>]*>/
const FOOTNOTE_RE = /^\[\^[^\]]+\]:/
const TEMPLATE_RE = /^(?:\{\{|\{%|:::)/

// CommonMark 可被反斜杠转义的 ASCII 标点集合。刻意排除反斜杠本身：本切片
// 要求普通文本里的反斜杠逐字保真（含 `\\`），只有明确可转义的标点才消费
// 反斜杠（如 `\*` → `*`），其余 `\`（Windows 路径、`\n`/`\t` 字面量、`\d+`）
// 原样保留。
const ESCAPABLE_CHARS = new Set([
  '!',
  '"',
  '#',
  '$',
  '%',
  '&',
  "'",
  '(',
  ')',
  '*',
  '+',
  ',',
  '-',
  '.',
  '/',
  ':',
  ';',
  '<',
  '=',
  '>',
  '?',
  '@',
  '[',
  ']',
  '^',
  '_',
  '`',
  '{',
  '|',
  '}',
  '~'
])

function makeRichText(segments) {
  return segments.map(segment => {
    const annotations = {}
    if (segment.annotations) {
      for (const [key, value] of Object.entries(segment.annotations)) {
        if (value) annotations[key] = true
      }
    }
    const item = { type: 'text', text: { content: segment.text } }
    if (Object.keys(annotations).length > 0) item.annotations = annotations
    if (segment.link) item.href = segment.link
    return item
  })
}

function mergeSegments(segments) {
  const merged = []
  for (const segment of segments) {
    if (!segment.text) continue
    const prev = merged[merged.length - 1]
    const sameStyle =
      prev &&
      JSON.stringify(prev.annotations || {}) ===
        JSON.stringify(segment.annotations || {}) &&
      prev.link === segment.link
    if (sameStyle) {
      prev.text += segment.text
    } else {
      merged.push({ ...segment })
    }
  }
  return merged
}

function parseInline(text, ctx) {
  const segments = []
  let buffer = ''
  const flush = () => {
    if (buffer) {
      segments.push({ text: buffer })
      buffer = ''
    }
  }
  const pushStyled = (value, annotations, link) => {
    flush()
    segments.push({ text: value, annotations, link })
  }

  let i = 0
  while (i < text.length) {
    const rest = text.slice(i)
    // 仅对明确可转义的 ASCII 标点消费反斜杠；其余反斜杠原样保留。
    if (rest[0] === '\\' && rest.length > 1 && ESCAPABLE_CHARS.has(rest[1])) {
      buffer += rest[1]
      i += 2
      continue
    }

    let match = /^!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)/.exec(rest)
    if (match) {
      const src = match[2]
      ctx.images.push({
        alt: match[1],
        src,
        title: match[3] || null,
        caption: null,
        line: ctx.line,
        remote: /^[a-z][a-z0-9+.-]*:\/\//i.test(src)
      })
      i += match[0].length
      continue
    }

    match = /^\[([^\]]+)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/.exec(rest)
    if (match) {
      ctx.links.push({ text: match[1], href: match[2], line: ctx.line })
      pushStyled(match[1], null, match[2])
      i += match[0].length
      continue
    }

    match = /^`([^`]+)`/.exec(rest)
    if (match) {
      pushStyled(match[1], { code: true })
      i += match[0].length
      continue
    }

    match = /^\*\*([^*]+)\*\*/.exec(rest) || /^__([^_]+)__/.exec(rest)
    if (match) {
      pushStyled(match[1], { bold: true })
      i += match[0].length
      continue
    }

    match = /^\*([^*\s][^*]*)\*/.exec(rest) || /^_([^_\s][^_]*)_/.exec(rest)
    if (match) {
      pushStyled(match[1], { italic: true })
      i += match[0].length
      continue
    }

    match = /^~~([^~]+)~~/.exec(rest)
    if (match) {
      pushStyled(match[1], { strikethrough: true })
      i += match[0].length
      continue
    }

    buffer += rest[0]
    i++
  }
  flush()
  return mergeSegments(segments)
}

function splitTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map(cell => cell.trim())
}

function isFenceClose(line, marker) {
  const match = /^(`{3,}|~{3,})\s*$/.exec(line)
  return Boolean(
    match && match[1][0] === marker[0] && match[1].length >= marker.length
  )
}

function isBlockStart(line, nextLine) {
  return (
    FENCE_RE.test(line) ||
    HEADING_RE.test(line) ||
    HR_RE.test(line) ||
    LIST_RE.test(line) ||
    QUOTE_RE.test(line) ||
    IMAGE_ONLY_RE.test(line.trim()) ||
    RAW_HTML_RE.test(line.trim()) ||
    FOOTNOTE_RE.test(line.trim()) ||
    TEMPLATE_RE.test(line.trim()) ||
    (line.includes('|') &&
      nextLine !== undefined &&
      TABLE_SEPARATOR_RE.test(nextLine))
  )
}

/**
 * @param {string} body 正文（不含 front matter）
 * @param {{ bodyStartLine?: number }} options
 */
function parseMarkdown(body, options = {}) {
  const bodyStartLine = options.bodyStartLine || 1
  const lines = String(body).replace(/\r\n/g, '\n').split('\n')
  const blocks = []
  const diagnostics = []
  const images = []
  const links = []
  const headings = []
  const listStack = []

  const lineNo = index => bodyStartLine + index
  const diagnostic = (severity, code, line, message, suggestion) =>
    diagnostics.push(
      createDiagnostic({
        severity,
        code,
        file: 'article.md',
        line: lineNo(line),
        message,
        suggestion
      })
    )

  const headingBlocks = level => (level <= 3 ? level : 3)
  const pushBlock = block => {
    blocks.push(block)
    listStack.length = 0
  }

  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    const trimmed = line.trim()
    if (trimmed === '') {
      i++
      continue
    }

    // fenced code (``` or ~~~)
    const fence = FENCE_RE.exec(line)
    if (fence) {
      const start = i
      const marker = fence[1]
      const language = fence[2] || 'plain text'
      const collected = []
      i++
      let closed = false
      while (i < lines.length) {
        if (isFenceClose(lines[i], marker)) {
          closed = true
          i++
          break
        }
        collected.push(lines[i])
        i++
      }
      if (!closed) {
        diagnostic(
          'error',
          'markdown.code-fence-unclosed',
          start,
          `代码块没有闭合的 ${marker} 围栏`,
          '补上结束围栏，避免后续正文被吞进代码块'
        )
      }
      pushBlock({
        type: 'code',
        language,
        rich_text: makeRichText([{ text: collected.join('\n') }]),
        line: lineNo(start)
      })
      continue
    }

    // heading
    const heading = HEADING_RE.exec(line)
    if (heading) {
      const level = heading[1].length
      const text = heading[2].trim()
      headings.push({ level, text, line: lineNo(i) })
      if (level > 3) {
        diagnostic(
          'warning',
          'markdown.heading-downgraded',
          i,
          `h${level} 在 Notion 中降级为 heading_3`,
          '建议正文只用 h2/h3'
        )
      }
      blocks.push({
        type: `heading_${headingBlocks(level)}`,
        level,
        rich_text: makeRichText(
          parseInline(text, { line: lineNo(i), images, links })
        ),
        line: lineNo(i)
      })
      listStack.length = 0
      i++
      continue
    }

    // divider
    if (HR_RE.test(line)) {
      pushBlock({ type: 'divider', line: lineNo(i) })
      i++
      continue
    }

    // quote
    if (QUOTE_RE.test(line)) {
      const start = i
      const content = []
      while (i < lines.length && QUOTE_RE.test(lines[i])) {
        const inner = QUOTE_RE.exec(lines[i])[1]
        if (inner.trim() !== '') content.push(inner)
        i++
      }
      blocks.push({
        type: 'quote',
        rich_text: makeRichText(
          parseInline(content.join(' '), {
            line: lineNo(start),
            images,
            links
          })
        ),
        line: lineNo(start)
      })
      listStack.length = 0
      continue
    }

    // list
    const listMatch = LIST_RE.exec(line)
    if (listMatch) {
      const indent = listMatch[1].length
      const depth = Math.floor(indent / 2)
      const ordered = /\d/.test(listMatch[2])
      if (indent % 2 !== 0) {
        diagnostic(
          'warning',
          'markdown.list-indent',
          i,
          '列表缩进不是 2 的倍数，已按最近层级处理',
          '使用 2 个空格表示一级嵌套'
        )
      }
      const task = TASK_RE.exec(listMatch[3])
      const type = task
        ? 'to_do'
        : ordered
          ? 'numbered_list_item'
          : 'bulleted_list_item'
      const block = {
        type,
        rich_text: makeRichText(
          parseInline(task ? task[2] : listMatch[3], {
            line: lineNo(i),
            images,
            links
          })
        ),
        line: lineNo(i)
      }
      if (task) block.checked = task[1].toLowerCase() === 'x'
      if (ordered) block.ordered = true
      i++

      let targetDepth = Math.min(depth, 1)
      if (depth > 1) {
        diagnostic(
          'warning',
          'markdown.list-depth',
          i - 1,
          '仅支持一层嵌套列表，更深层级已扁平化',
          '把更深层级改写成段落或拆成子章节'
        )
        targetDepth = 1
      }
      if (targetDepth === 0 || listStack.length === 0) {
        listStack.length = 0
        listStack.push(block)
        blocks.push(block)
      } else {
        const parent = listStack[targetDepth - 1]
        if (!parent) {
          blocks.push(block)
        } else {
          parent.children = parent.children || []
          parent.children.push(block)
        }
        listStack[targetDepth] = block
      }
      continue
    }

    // table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      TABLE_SEPARATOR_RE.test(lines[i + 1])
    ) {
      const start = i
      const rows = [splitTableRow(line)]
      i += 2
      while (
        i < lines.length &&
        lines[i].includes('|') &&
        lines[i].trim() !== ''
      ) {
        rows.push(splitTableRow(lines[i]))
        i++
      }
      const width = rows[0].length
      const mismatched = rows.filter(row => row.length !== width)
      if (mismatched.length > 0) {
        diagnostic(
          'warning',
          'markdown.table-cell-count',
          start,
          '表格行的单元格数量与表头不一致',
          '检查缺失的 "|" 分隔符'
        )
      }
      blocks.push({
        type: 'table',
        table_width: width,
        has_column_header: true,
        rows,
        line: lineNo(start)
      })
      listStack.length = 0
      continue
    }

    // standalone image (with optional caption on next line)
    const image = IMAGE_ONLY_RE.exec(trimmed)
    if (image) {
      const entry = {
        alt: image[1],
        src: image[2],
        title: image[3] || null,
        caption: null,
        line: lineNo(i),
        remote: /^[a-z][a-z0-9+.-]*:\/\//i.test(image[2])
      }
      const next = lines[i + 1] ? lines[i + 1].trim() : ''
      const caption = CAPTION_RE.exec(next)
      if (caption) {
        entry.caption = (caption[1] || caption[2] || '').trim()
        i++
      }
      images.push(entry)
      i++
      listStack.length = 0
      continue
    }

    // indented code block (4 spaces / tab) at a standalone position
    const indented = /^(?: {4,}|\t)/.test(line)
    if (indented && (i === 0 || lines[i - 1].trim() === '')) {
      const start = i
      const collected = []
      while (i < lines.length) {
        const current = lines[i]
        if (current.trim() === '') {
          collected.push('')
          i++
          continue
        }
        if (!/^(?: {4,}|\t)/.test(current)) break
        collected.push(current.replace(/^(?: {4}|\t)/, ''))
        i++
      }
      while (collected.length > 0 && collected[collected.length - 1] === '') {
        collected.pop()
      }
      diagnostic(
        'warning',
        'markdown.indented-code',
        start,
        '缩进代码块按纯文本代码块保留',
        '如非有意使用缩进代码，请改用 ``` 或 ~~~ 围栏'
      )
      pushBlock({
        type: 'code',
        language: 'plain text',
        rich_text: makeRichText([{ text: collected.join('\n') }]),
        line: lineNo(start)
      })
      continue
    }

    // indented text that is neither a list nor a code block: keep as paragraph but warn
    if (indented) {
      diagnostic(
        'warning',
        'markdown.indented-text',
        i,
        '缩进文本不属于列表或代码块，已按段落处理',
        '检查是否误用缩进，或改用围栏代码块'
      )
    }

    // unsupported constructs, keep raw text
    if (FOOTNOTE_RE.test(trimmed)) {
      diagnostic(
        'error',
        'markdown.footnote',
        i,
        '脚注定义不会被转换',
        '把脚注改写成正文段落或列表'
      )
    } else if (RAW_HTML_RE.test(trimmed)) {
      diagnostic(
        'error',
        'markdown.raw-html',
        i,
        '原始 HTML 不会被转换（可能被当作文本写入）',
        '改用 Markdown 结构，或在 Notion 中手工补充'
      )
    } else if (TEMPLATE_RE.test(trimmed)) {
      diagnostic(
        'warning',
        'markdown.unsupported-syntax',
        i,
        '模板/容器语法不会被转换，原文按段落保留',
        '删除或改写该结构'
      )
    }

    // paragraph
    const start = i
    const collected = []
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      (i === start ||
        (!isBlockStart(lines[i], lines[i + 1]) &&
          !/^(?: {4,}|\t)/.test(lines[i])))
    ) {
      collected.push(lines[i].trim())
      i++
    }
    if (collected.length === 0) {
      i++
      continue
    }
    const text = collected.join(' ')
    const richText = makeRichText(
      parseInline(text, { line: lineNo(start), images, links })
    )
    if (richText.length > 0) {
      pushBlock({ type: 'paragraph', rich_text: richText, line: lineNo(start) })
    }
  }

  return { blocks, diagnostics, images, links, headings }
}

function summarizeBlocks(blocks) {
  const counts = {}
  for (const block of blocks) {
    counts[block.type] = (counts[block.type] || 0) + 1
    for (const child of block.children || []) {
      counts[child.type] = (counts[child.type] || 0) + 1
    }
  }
  const paragraphs = blocks
    .filter(block => block.type === 'paragraph')
    .map(block => block.rich_text.map(item => item.text.content).join(''))
  return {
    total: blocks.length,
    counts,
    excerpt: paragraphs.slice(0, 3).join('\n').slice(0, 500)
  }
}

module.exports = { parseMarkdown, summarizeBlocks, parseInline }
