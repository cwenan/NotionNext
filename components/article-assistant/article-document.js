'use strict'

/**
 * 浏览器安全的 article.md front matter 读写辅助（纯函数）。
 *
 * - 只处理站点实际使用的七个可见字段：title / slug / summary / date /
 *   category / tags / cover；其余 front matter 行原样保留，避免保存正文时
 *   破坏 id、status 或用户自己的字段。
 * - 解析采用发布脚本同款最小子集：单行标量、块状列表 `  - 值`、空值、空列表
 *   `[]` 与整行注释。遇到嵌套 / 块标量 / flow 集合等结构时返回错误，不猜测、
 *   不静默重写。
 * - 生成的值一律用双引号标量，并清掉换行、制表符与控制字符，保证严格解析器
 *   可以重新读回。
 */

const FIELD_KEYS = [
  'title',
  'slug',
  'summary',
  'date',
  'category',
  'tags',
  'cover'
]

const KEY_RE = /^([A-Za-z_][A-Za-z0-9_-]*):(?:[ \t]+(.*))?$/
const CLOSE_RE = /^(---|\.\.\.)\s*$/
const LIST_ITEM_RE = /^ {2}- (.*)$/
const UNSUPPORTED_SCALAR_RE = /^[&*!%@`?|>]/

function knownSet() {
  return new Set(FIELD_KEYS)
}

function blank(value) {
  return value === undefined || value === null || String(value).trim() === ''
}

function sanitizeScalar(value) {
  return String(value)
    .replace(/[\u0000-\u001f\u007f]+/g, ' ')
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
}

function quoteScalar(value) {
  // JSON 双引号转义只产生 \\ 与 \"，正好是本项目严格 YAML 子集支持的两种
  // 双引号转义；其余控制字符已在上一步移除。
  return JSON.stringify(value)
}

function parseScalar(raw) {
  const value = String(raw).trim()
  if (value === '') return { ok: true, value: null }
  if (value === '[]') return { ok: true, value: [] }
  if (value.startsWith('"')) {
    let out = ''
    let closed = false
    for (let i = 1; i < value.length; i += 1) {
      const char = value[i]
      if (char === '\\') {
        const next = value[i + 1]
        if (next === '\\') {
          out += '\\'
          i += 1
        } else if (next === '"') {
          out += '"'
          i += 1
        } else {
          return { ok: false, reason: '双引号字段包含不支持的转义' }
        }
        continue
      }
      if (char === '"') {
        if (i !== value.length - 1) {
          return { ok: false, reason: '双引号字段闭合后仍有多余内容' }
        }
        closed = true
        break
      }
      out += char
    }
    if (!closed) return { ok: false, reason: '双引号字段未闭合' }
    return { ok: true, value: out }
  }
  if (value.startsWith("'")) {
    let out = ''
    let closed = false
    for (let i = 1; i < value.length; i += 1) {
      const char = value[i]
      if (char === "'") {
        if (value[i + 1] === "'") {
          out += "'"
          i += 1
          continue
        }
        if (i !== value.length - 1) {
          return { ok: false, reason: '单引号字段闭合后仍有多余内容' }
        }
        closed = true
        break
      }
      out += char
    }
    if (!closed) return { ok: false, reason: '单引号字段未闭合' }
    return { ok: true, value: out }
  }
  if (value.startsWith('[') || value.startsWith('{')) {
    return { ok: false, reason: '不支持 flow 集合' }
  }
  if (UNSUPPORTED_SCALAR_RE.test(value)) {
    return { ok: false, reason: '不支持锚点、标签或块标量' }
  }
  return { ok: true, value }
}

function parseChunkValue(chunk) {
  if (chunk.lines.length === 1) {
    const parsed = parseScalar(chunk.valueRaw)
    if (!parsed.ok) return parsed
    if (Array.isArray(parsed.value)) {
      return { ok: true, kind: 'list', value: [] }
    }
    return {
      ok: true,
      kind: parsed.value === null ? 'null' : 'scalar',
      value: parsed.value
    }
  }

  if (String(chunk.valueRaw).trim() !== '') {
    return { ok: false, reason: '字段既有行内值又有缩进行' }
  }

  const values = []
  for (const line of chunk.lines.slice(1)) {
    const item = LIST_ITEM_RE.exec(line)
    if (!item) {
      return { ok: false, reason: '只支持两个空格缩进的 "- " 列表项' }
    }
    const parsed = parseScalar(item[1])
    if (!parsed.ok) return parsed
    if (parsed.value === null || Array.isArray(parsed.value)) {
      return { ok: false, reason: '列表项必须是非空标量' }
    }
    values.push(parsed.value)
  }
  return { ok: true, kind: 'list', value: values }
}

function parseChunks(entries, start, end) {
  const chunks = []
  let current = null

  for (let i = start; i < end; i += 1) {
    const entry = entries[i]
    const raw = entry.text
    if (raw.trim() === '' || raw.trim().startsWith('#')) {
      chunks.push({ type: 'raw', entries: [entry], lines: [raw] })
      continue
    }

    if (/^[ \t]/.test(raw)) {
      if (!current) {
        return { ok: false, reason: '缩进行前面没有字段名' }
      }
      if (!LIST_ITEM_RE.test(raw)) {
        return { ok: false, reason: '只支持两个空格缩进的列表项' }
      }
      current.entries.push(entry)
      current.lines.push(raw)
      continue
    }

    const match = KEY_RE.exec(raw)
    if (!match) {
      return { ok: false, reason: `无法解析的 front matter 行：${raw}` }
    }

    current = {
      type: 'key',
      key: match[1],
      valueRaw: match[2] || '',
      entries: [entry],
      lines: [raw]
    }
    chunks.push(current)
  }

  return { ok: true, chunks }
}

// 把文本拆成 { text, eol } 行块，末行没有换行时 eol 为 ''，用于原样重建。
function splitLineEntries(text) {
  const entries = []
  let index = 0
  while (index < text.length) {
    const newline = text.indexOf('\n', index)
    if (newline === -1) {
      entries.push({ text: text.slice(index), eol: '' })
      break
    }
    if (newline > index && text[newline - 1] === '\r') {
      entries.push({ text: text.slice(index, newline - 1), eol: '\r\n' })
    } else {
      entries.push({ text: text.slice(index, newline), eol: '\n' })
    }
    index = newline + 1
  }
  return entries
}

function entriesToText(entries) {
  return entries.map(entry => entry.text + entry.eol).join('')
}

function detectDominantEol(text) {
  if (!text.includes('\r')) return '\n'
  const totalLf = (text.match(/\n/g) || []).length
  const crlf = (text.match(/\r\n/g) || []).length
  const lfOnly = totalLf - crlf
  return crlf > 0 && crlf >= lfOnly ? '\r\n' : '\n'
}

function toLf(text) {
  return text.replace(/\r\n/g, '\n')
}

function restoreEol(text, eol) {
  return eol === '\r\n' ? toLf(text).replace(/\n/g, '\r\n') : toLf(text)
}

/**
 * 解析 article.md。没有 front matter 时按纯正文处理，保存时会新建字段块。
 *
 * 解析结果同时保留原始行块（entries / bodyRaw）与主导换行，供 buildArticle
 * 在正文未变、字段未变时逐字回写，避免静默规范化 BOM、CRLF 或引号样式。
 *
 * @param {string} source
 * @returns {{ ok: true, mode: 'frontmatter'|'body', fields: object,
 *   body: string, bodyRaw: string, hasBom: boolean, eol: string,
 *   chunks?: Array, raw: string } | { ok: false, reason: string }}
 */
function parseArticle(source) {
  const original = String(source === undefined || source === null ? '' : source)
  const hasBom = original.startsWith('\uFEFF')
  const raw = hasBom ? original.slice(1) : original
  const eol = detectDominantEol(raw)
  const entries = splitLineEntries(raw)
  const lines = entries.map(entry => entry.text)

  if (!/^---\s*$/.test(lines[0] || '')) {
    return {
      ok: true,
      mode: 'body',
      fields: emptyFields(),
      body: toLf(raw),
      bodyRaw: raw,
      hasBom,
      eol,
      entries,
      raw
    }
  }

  let close = -1
  for (let i = 1; i < lines.length; i += 1) {
    if (CLOSE_RE.test(lines[i])) {
      close = i
      break
    }
  }
  if (close === -1) {
    return { ok: false, reason: 'front matter 缺少结束的 ---' }
  }

  const parsedChunks = parseChunks(entries, 1, close)
  if (!parsedChunks.ok) return parsedChunks

  const known = knownSet()
  const fields = emptyFields()
  const seen = new Set()

  for (const chunk of parsedChunks.chunks) {
    if (chunk.type !== 'key' || !known.has(chunk.key)) continue
    if (seen.has(chunk.key)) {
      return { ok: false, reason: `front matter 中字段 ${chunk.key} 重复` }
    }
    seen.add(chunk.key)

    const parsed = parseChunkValue(chunk)
    if (!parsed.ok) {
      return {
        ok: false,
        reason: `${chunk.key}：${parsed.reason || '无法解析'}`
      }
    }

    if (chunk.key === 'tags') {
      if (parsed.kind === 'scalar') {
        return { ok: false, reason: 'tags 必须是列表' }
      }
      fields.tags = parsed.kind === 'list' ? parsed.value : []
      continue
    }

    if (parsed.kind === 'list') {
      return { ok: false, reason: `${chunk.key} 不能是列表` }
    }
    fields[chunk.key] = parsed.value === null ? '' : parsed.value
  }

  const headerEntries = entries.slice(0, close + 1)
  const bodyRaw = raw.slice(entriesToText(headerEntries).length)

  return {
    ok: true,
    mode: 'frontmatter',
    fields,
    body: toLf(bodyRaw),
    bodyRaw,
    openEntry: entries[0],
    closeEntry: entries[close],
    hasBom,
    eol,
    chunks: parsedChunks.chunks,
    entries,
    raw
  }
}

function normalizeTags(value) {
  const list = Array.isArray(value)
    ? value
    : String(value || '')
        .split(/[,，]/)
        .map(item => item.trim())
  const result = []
  const seen = new Set()
  for (const item of list) {
    const tag = sanitizeScalar(item)
    if (!tag || seen.has(tag)) continue
    seen.add(tag)
    result.push(tag)
  }
  return result
}

function normalizeFields(fields = {}) {
  const result = {}
  for (const key of FIELD_KEYS) {
    if (key === 'tags') {
      result.tags = normalizeTags(fields.tags)
    } else {
      result[key] = sanitizeScalar(fields[key] || '')
    }
  }
  return result
}

function serializeField(key, value) {
  if (key === 'tags') {
    const tags = normalizeTags(value)
    if (tags.length === 0) return null
    return ['tags:', ...tags.map(tag => `  - ${quoteScalar(tag)}`)]
  }
  if (blank(value)) return null
  return [`${key}: ${quoteScalar(sanitizeScalar(value))}`]
}

function valuesEqual(key, left, right) {
  if (key === 'tags') {
    if (!Array.isArray(left) || !Array.isArray(right)) return false
    if (left.length !== right.length) return false
    return left.every((value, index) => value === right[index])
  }
  return (
    String(left === undefined || left === null ? '' : left) ===
    String(right === undefined || right === null ? '' : right)
  )
}

function serializeFieldBlock(key, value, eol) {
  const lines = serializeField(key, value)
  if (!lines) return ''
  return lines.map(line => line + eol).join('')
}

function detectScalarStyle(valueRaw) {
  const value = String(
    valueRaw === undefined || valueRaw === null ? '' : valueRaw
  ).trim()
  if (value.startsWith('"')) return 'double'
  if (value.startsWith("'")) return 'single'
  if (value === '') return null
  return 'plain'
}

// 与严格发布解析器一致的 plain scalar 安全判定；不安全时回退双引号，绝不产出非法 YAML。
function isSafePlainScalar(value) {
  if (value === '' || value === '[]') return false
  if (/^[&*!%@`?|>'"[\]]/.test(value)) return false
  if (/^-\s/.test(value)) return false
  if (value.includes(' #')) return false
  if (value.includes(': ') || value.endsWith(':')) return false
  return true
}

function formatScalar(value, style) {
  const text = sanitizeScalar(value)
  if (style === 'single') {
    return `'${text.replace(/'/g, "''")}'`
  }
  if (style === 'plain' && isSafePlainScalar(text)) {
    return text
  }
  return quoteScalar(text)
}

// 变更字段的最小替换：沿用原始标量引号风格；行数与原始行块一致时沿用每行
// 原换行，结构变化（如 tags 数量增减）才回退到主导换行。
function serializeFieldChunk(key, value, eol, chunk) {
  const entries = chunk && Array.isArray(chunk.entries) ? chunk.entries : []
  let lines

  if (key === 'tags') {
    const tags = normalizeTags(value)
    if (tags.length === 0) return ''
    lines = ['tags:']
    tags.forEach((tag, index) => {
      const itemEntry = entries[index + 1]
      const itemMatch = itemEntry ? LIST_ITEM_RE.exec(itemEntry.text) : null
      const style = itemMatch ? detectScalarStyle(itemMatch[1]) : 'double'
      lines.push(`  - ${formatScalar(tag, style)}`)
    })
  } else {
    if (blank(value)) return ''
    const style = detectScalarStyle(chunk ? chunk.valueRaw : '')
    lines = [`${key}: ${formatScalar(value, style)}`]
  }

  if (entries.length === lines.length) {
    return lines.map((line, index) => line + entries[index].eol).join('')
  }
  return lines.map(line => line + eol).join('')
}

/**
 * 用当前表单字段与正文生成 article.md 文本。
 *
 * 采用 source-reconcile 思路：正文未变时原样回写 bodyRaw；未编辑的 known
 * front matter 行块、未知字段、注释与空行逐字保留；只有值确实变化的字段才
 * 重新序列化。缺失原始行信息则失败关闭，绝不静默规范化整篇文档。
 *
 * @param {{ parsed: object, fields: object, body: string }} input
 * @returns {{ ok: true, markdown: string } | { ok: false, reason: string }}
 */
function buildArticle({ parsed, fields, body }) {
  if (!parsed || parsed.ok !== true) {
    return { ok: false, reason: '文章尚未成功解析，不能生成保存内容' }
  }

  const normalized = normalizeFields(fields)
  const bodyText = String(body === undefined || body === null ? '' : body)
  const bom = parsed.hasBom ? '\uFEFF' : ''
  const eol = parsed.eol === '\r\n' ? '\r\n' : '\n'
  const bodyUnchanged = bodyText === parsed.body
  const bodyRaw = bodyUnchanged
    ? String(
        parsed.bodyRaw === undefined || parsed.bodyRaw === null
          ? ''
          : parsed.bodyRaw
      )
    : restoreEol(bodyText, eol)

  if (parsed.mode === 'body') {
    if (!Array.isArray(parsed.entries)) {
      return { ok: false, reason: '无法安全重建文章：缺少原始正文行信息' }
    }
    const block = FIELD_KEYS.map(key =>
      serializeFieldBlock(key, normalized[key], eol)
    )
      .filter(Boolean)
      .join('')
    if (!block) return { ok: true, markdown: bom + bodyRaw }
    return {
      ok: true,
      markdown: `${bom}---${eol}${block}---${eol}${bodyRaw}`
    }
  }

  if (
    !Array.isArray(parsed.chunks) ||
    !parsed.openEntry ||
    !parsed.closeEntry
  ) {
    return {
      ok: false,
      reason: '无法安全重建文章：缺少 front matter 原始行信息'
    }
  }

  const originalNormalized = normalizeFields(parsed.fields)
  const known = knownSet()
  const touched = new Set()
  let block = ''

  for (const chunk of parsed.chunks) {
    if (chunk.type === 'raw' || !known.has(chunk.key)) {
      block += entriesToText(chunk.entries)
      continue
    }
    touched.add(chunk.key)
    if (
      valuesEqual(
        chunk.key,
        originalNormalized[chunk.key],
        normalized[chunk.key]
      )
    ) {
      block += entriesToText(chunk.entries)
      continue
    }
    block += serializeFieldChunk(chunk.key, normalized[chunk.key], eol, chunk)
  }

  for (const key of FIELD_KEYS) {
    if (touched.has(key)) continue
    block += serializeFieldBlock(key, normalized[key], eol)
  }

  if (!block) return { ok: true, markdown: bom + bodyRaw }

  const open = parsed.openEntry.text + parsed.openEntry.eol
  const close = parsed.closeEntry.text + parsed.closeEntry.eol
  return { ok: true, markdown: bom + open + block + close + bodyRaw }
}

function emptyFields() {
  return {
    title: '',
    slug: '',
    summary: '',
    date: '',
    category: '',
    tags: [],
    cover: ''
  }
}

function isValidDate(value) {
  if (blank(value)) return true
  const text = String(value).trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
  const [year, month, day] = text.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

export {
  FIELD_KEYS,
  buildArticle,
  emptyFields,
  isValidDate,
  normalizeFields,
  normalizeTags,
  parseArticle,
  sanitizeScalar
}
