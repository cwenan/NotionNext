'use strict'

/**
 * 严格最小 YAML front matter 子集解析器（不引入依赖）。
 *
 * 支持：key: scalar（plain / 单引号 / 双引号）、日期字符串、块状列表（"- "，0 或 2 空格缩进）、
 * 空列表 "[]"、空值、整行注释（# 开头）、`---` 结束标记。
 *
 * 明确不支持并报错（不静默错解析）：嵌套 mapping、嵌套列表、flow mapping/sequence、
 * anchors/aliases/tags、块标量 | / >、多文档、tab 缩进、行内注释。
 */

const KEY_RE = /^([A-Za-z_][A-Za-z0-9_-]*):(?:[ \t]+(.*))?$/
const CLOSE_RE = /^(---|\.\.\.)\s*$/
const LIST_ITEM_RE = /^ {2}- (.*)$/

class FrontmatterError extends Error {
  constructor(code, line, message) {
    super(message)
    this.name = 'FrontmatterError'
    this.code = code
    this.line = line
  }
}

function fail(code, line, message) {
  throw new FrontmatterError(code, line, message)
}

function parseScalar(raw, line) {
  const value = raw.trim()
  if (value === '') return null

  if (value.startsWith('"')) {
    return parseDoubleQuoted(value, line)
  }

  if (value.startsWith("'")) {
    return parseSingleQuoted(value, line)
  }

  if (value === '[]') return []

  if (value.startsWith('[') || value.startsWith('{')) {
    fail(
      'frontmatter.flow-collection',
      line,
      `不支持 flow 集合，列表请用 "- " 块状写法: ${value}`
    )
  }
  if (/^[&*!%@`?|>]/.test(value)) {
    fail(
      'frontmatter.unsupported-scalar',
      line,
      `不支持的 YAML 结构（anchor/alias/tag/flow/block scalar 等）: ${value}`
    )
  }
  if (value.includes(' #')) {
    fail(
      'frontmatter.inline-comment',
      line,
      `不支持行内注释，请把注释单独放一行: ${value}`
    )
  }
  if (value.includes(': ') || value.endsWith(':')) {
    fail(
      'frontmatter.unsupported-nesting',
      line,
      `不支持嵌套 mapping，值中不能出现 ": ": ${value}`
    )
  }
  return value
}

function parseDoubleQuoted(value, line) {
  let out = ''
  let closed = false
  for (let i = 1; i < value.length; i++) {
    const ch = value[i]
    if (ch === '\\') {
      const next = value[i + 1]
      if (next === '\\') {
        out += '\\'
        i++
      } else if (next === '"') {
        out += '"'
        i++
      } else {
        fail(
          'frontmatter.unsupported-escape',
          line,
          `双引号字符串中包含不支持的转义: \\${next || ''}`
        )
      }
      continue
    }
    if (ch === '"') {
      if (i !== value.length - 1) {
        fail(
          'frontmatter.invalid-quoted-string',
          line,
          `双引号字符串在闭合后仍有多余内容: ${value}`
        )
      }
      closed = true
      break
    }
    out += ch
  }
  if (!closed) {
    fail(
      'frontmatter.unterminated-string',
      line,
      `双引号字符串未闭合: ${value}`
    )
  }
  return out
}

function parseSingleQuoted(value, line) {
  let out = ''
  let closed = false
  for (let i = 1; i < value.length; i++) {
    const ch = value[i]
    if (ch === "'") {
      if (value[i + 1] === "'") {
        out += "'"
        i++
        continue
      }
      if (i !== value.length - 1) {
        fail(
          'frontmatter.invalid-quoted-string',
          line,
          `单引号字符串在闭合后仍有多余内容: ${value}`
        )
      }
      closed = true
      break
    }
    out += ch
  }
  if (!closed) {
    fail(
      'frontmatter.unterminated-string',
      line,
      `单引号字符串未闭合: ${value}`
    )
  }
  return out
}

/**
 * 解析整篇文章（front matter + 正文）。
 * @param {string} source 文件内容
 * @returns {{ data: Record<string, string|string[]|null>, fieldLines: Record<string, number>, body: string, bodyStartLine: number, frontmatterEndLine: number }}
 */
function parseFrontmatter(source) {
  const normalized = String(source).replace(/^\uFEFF/, '')
  const lines = normalized.split('\n').map(line => line.replace(/\r$/, ''))

  if (lines.length === 0 || !/^---\s*$/.test(lines[0])) {
    fail(
      'frontmatter.missing',
      1,
      '文件必须以 "---" 开头并包含 YAML front matter'
    )
  }

  let closeIndex = -1
  for (let i = 1; i < lines.length; i++) {
    if (CLOSE_RE.test(lines[i])) {
      closeIndex = i
      break
    }
  }
  if (closeIndex === -1) {
    fail('frontmatter.unclosed', 1, 'front matter 缺少结束的 "---"')
  }

  const data = {}
  const fieldLines = {}
  const seen = new Set()
  let pendingListKey = null

  for (let i = 1; i < closeIndex; i++) {
    const lineNo = i + 1
    const rawLine = lines[i]
    if (rawLine.trim() === '') continue
    if (rawLine.trim().startsWith('#')) continue

    if (/\t/.test(rawLine)) {
      fail('frontmatter.tab', lineNo, 'front matter 中不允许 tab 字符')
    }
    if (CLOSE_RE.test(rawLine)) {
      fail(
        'frontmatter.multiple-documents',
        lineNo,
        '不支持 front matter 内出现文档分隔符/多文档'
      )
    }
    if (rawLine.startsWith('%')) {
      fail('frontmatter.directive', lineNo, '不支持 YAML 指令（% 开头）')
    }

    if (/^\s/.test(rawLine)) {
      const item = LIST_ITEM_RE.exec(rawLine)
      if (!item) {
        fail(
          'frontmatter.unsupported-nesting',
          lineNo,
          '不支持缩进结构；列表项必须是 "  - 值"（2 个空格）'
        )
      }
      if (!pendingListKey) {
        fail(
          'frontmatter.invalid-list',
          lineNo,
          '列表项前面没有以空值声明的 key'
        )
      }
      const itemValue = parseScalar(item[1], lineNo)
      if (itemValue === null) {
        fail('frontmatter.empty-list-item', lineNo, '列表项不能为空')
      }
      if (typeof itemValue === 'object') {
        fail(
          'frontmatter.unsupported-nesting',
          lineNo,
          '不支持嵌套列表或其他集合'
        )
      }
      data[pendingListKey].push(itemValue)
      continue
    }

    const match = KEY_RE.exec(rawLine)
    if (!match) {
      fail(
        'frontmatter.invalid-line',
        lineNo,
        `无法解析的 front matter 行（需要 "key: value"）: ${rawLine}`
      )
    }
    const key = match[1]
    if (seen.has(key)) {
      fail('frontmatter.duplicate-key', lineNo, `重复的字段: ${key}`)
    }
    seen.add(key)
    fieldLines[key] = lineNo

    const parsed = parseScalar(match[2] || '', lineNo)
    if (parsed === null) {
      const next = lines[i + 1]
      const nextIsItem = next !== undefined && LIST_ITEM_RE.test(next)
      if (nextIsItem) {
        data[key] = []
        pendingListKey = key
      } else {
        data[key] = null
        pendingListKey = null
      }
      continue
    }
    if (Array.isArray(parsed)) {
      data[key] = []
      pendingListKey = null
      continue
    }
    data[key] = parsed
    pendingListKey = null
  }

  const bodyLines = lines.slice(closeIndex + 1)
  return {
    data,
    fieldLines,
    body: bodyLines.join('\n'),
    bodyStartLine: closeIndex + 2,
    frontmatterEndLine: closeIndex + 1
  }
}

module.exports = { parseFrontmatter, FrontmatterError }
