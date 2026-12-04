'use strict'

const crypto = require('crypto')
const { createDiagnostic } = require('./diagnostics')

/**
 * 可注入的 Notion API 适配层。
 *
 * - 只做「本地 block 草案 → Notion API payload」的纯转换与只读回读，
 *   不 require @notionhq/client，不读取 token，不发起网络请求。
 * - 所有写入/读取都必须由调用方传入 SDK 形状的 client。
 * - 默认不重试：create/append 的结果不确定时由 sync 层失败关闭。
 */

const NOTION_MAX_CHILDREN = 100
const CODE_LANGUAGES = new Set([
  'abap',
  'arduino',
  'bash',
  'basic',
  'c',
  'c#',
  'c++',
  'clojure',
  'coffeescript',
  'css',
  'dart',
  'diff',
  'docker',
  'elixir',
  'elm',
  'erlang',
  'flow',
  'fortran',
  'f#',
  'gherkin',
  'glsl',
  'go',
  'graphql',
  'groovy',
  'haskell',
  'html',
  'java',
  'javascript',
  'json',
  'julia',
  'kotlin',
  'latex',
  'less',
  'lisp',
  'lua',
  'makefile',
  'markdown',
  'markup',
  'matlab',
  'mermaid',
  'nix',
  'objective-c',
  'ocaml',
  'pascal',
  'perl',
  'php',
  'plain text',
  'powershell',
  'prolog',
  'protobuf',
  'python',
  'r',
  'reason',
  'ruby',
  'rust',
  'sass',
  'scala',
  'scheme',
  'scss',
  'shell',
  'solidity',
  'sql',
  'swift',
  'typescript',
  'vb.net',
  'verilog',
  'vhdl',
  'visual basic',
  'webassembly',
  'xml',
  'yaml'
])
const LANGUAGE_ALIASES = {
  js: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  sh: 'shell',
  zsh: 'shell',
  py: 'python',
  rb: 'ruby',
  yml: 'yaml',
  md: 'markdown',
  text: 'plain text',
  plaintext: 'plain text',
  '': 'plain text'
}

class PayloadError extends Error {
  constructor(code, message, details = []) {
    super(message)
    this.name = 'PayloadError'
    this.code = code
    this.details = details
  }
}

/**
 * 以自有可枚举数据属性写入，绕过 `__proto__` 等动态键在普通对象赋值时
 * 触发的原型语义（`obj.__proto__ = x` 会改原型且不产生自有属性）。
 */
function defineOwnProperty(target, key, value) {
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true
  })
  return target
}

function cloneValue(value) {
  if (Array.isArray(value)) return value.map(cloneValue)
  if (value && typeof value === 'object') {
    const copy = {}
    for (const [key, inner] of Object.entries(value)) {
      defineOwnProperty(copy, key, cloneValue(inner))
    }
    return copy
  }
  return value
}

function normalizeId(id) {
  return String(id == null ? '' : id)
    .replace(/-/g, '')
    .toLowerCase()
}

function toNotionRichText(items) {
  return (items || [])
    .map(item => {
      const content = String(
        item && item.text && item.text.content != null
          ? item.text.content
          : ''
      )
      const linkUrl =
        (item && item.text && item.text.link && item.text.link.url) ||
        (item && item.href) ||
        null
      const out = { type: 'text', text: { content } }
      if (linkUrl) out.text.link = { url: linkUrl }
      if (item && item.annotations) {
        const annotations = {}
        for (const [key, value] of Object.entries(item.annotations)) {
          if (value) annotations[key] = true
        }
        if (Object.keys(annotations).length > 0) out.annotations = annotations
      }
      return out
    })
    .filter(item => item.text.content !== '')
}

function normalizeCodeLanguage(language) {
  const raw = String(language == null ? '' : language)
    .trim()
    .toLowerCase()
  const value = LANGUAGE_ALIASES[raw] || raw || 'plain text'
  if (CODE_LANGUAGES.has(value)) return { value, changed: value !== raw }
  return { value: 'plain text', changed: true, unsupported: raw }
}

function toNotionBlock(block, options = {}) {
  const diagnostics = options.diagnostics || null
  const type = block.type
  const children = (block.children || []).map(child =>
    toNotionBlock(child, options)
  )
  const withChildren = payload =>
    children.length > 0 ? { ...payload, children } : payload

  if (type === 'paragraph') {
    return {
      object: 'block',
      type,
      paragraph: withChildren({
        rich_text: toNotionRichText(block.rich_text),
        color: 'default'
      })
    }
  }
  if (/^heading_[123]$/.test(type)) {
    return {
      object: 'block',
      type,
      [type]: withChildren({
        rich_text: toNotionRichText(block.rich_text),
        color: 'default',
        is_toggleable: false
      })
    }
  }
  if (type === 'bulleted_list_item' || type === 'numbered_list_item') {
    return {
      object: 'block',
      type,
      [type]: withChildren({
        rich_text: toNotionRichText(block.rich_text),
        color: 'default'
      })
    }
  }
  if (type === 'quote') {
    return {
      object: 'block',
      type,
      quote: withChildren({
        rich_text: toNotionRichText(block.rich_text),
        color: 'default'
      })
    }
  }
  if (type === 'to_do') {
    return {
      object: 'block',
      type,
      to_do: withChildren({
        rich_text: toNotionRichText(block.rich_text),
        checked: Boolean(block.checked),
        color: 'default'
      })
    }
  }
  if (type === 'code') {
    const language = normalizeCodeLanguage(block.language)
    if (language.changed && diagnostics) {
      diagnostics.push(
        createDiagnostic({
          severity: 'warning',
          code: language.unsupported
            ? 'adapter.code-language-unsupported'
            : 'adapter.code-language-normalized',
          file: 'article.md',
          line: block.line || null,
          message: language.unsupported
            ? `代码语言 "${language.unsupported}" 不在 Notion 支持列表，已按 plain text 写入`
            : `代码语言 ${block.language} 已规范化为 ${language.value}`,
          suggestion: language.unsupported
            ? '改用 Notion 支持的代码语言，避免高亮丢失'
            : null
        })
      )
    }
    return {
      object: 'block',
      type,
      code: {
        rich_text: toNotionRichText(block.rich_text),
        caption: [],
        language: language.value
      }
    }
  }
  if (type === 'divider') {
    return { object: 'block', type, divider: {} }
  }
  if (type === 'image') {
    if (!block.src) {
      throw new PayloadError('payload.image-src-missing', '图片块缺少已解析 URL')
    }
    if (block.mediaType && block.mediaType !== 'external') {
      throw new PayloadError(
        'payload.image-media-type-unsupported',
        `暂不支持图片媒体类型 ${block.mediaType}，只允许 external URL`
      )
    }
    const caption = block.caption
      ? toNotionRichText([{ text: { content: block.caption } }])
      : []
    return {
      object: 'block',
      type,
      image: {
        type: 'external',
        external: { url: block.src },
        caption
      }
    }
  }
  if (type === 'table') {
    const rows = Array.isArray(block.rows) ? block.rows : []
    const width = block.table_width
    if (!Number.isInteger(width) || width <= 0) {
      throw new PayloadError('payload.table-width-invalid', '表格缺少有效列数')
    }
    const mismatched = rows.findIndex(row => row.length !== width)
    if (mismatched >= 0) {
      throw new PayloadError(
        'payload.table-row-width',
        `表格第 ${mismatched + 1} 行的单元格数量与表头 (${width}) 不一致，未解析成 Notion 表格`
      )
    }
    return {
      object: 'block',
      type,
      table: {
        table_width: width,
        has_column_header: Boolean(block.has_column_header),
        has_row_header: Boolean(block.has_row_header),
        children: rows.map(row => ({
          object: 'block',
          type: 'table_row',
          table_row: {
            cells: row.map(cell =>
              toNotionRichText([{ text: { content: String(cell) } }])
            )
          }
        }))
      }
    }
  }
  throw new PayloadError(
    'payload.block-type-unsupported',
    `不支持的块类型: ${String(type)}`
  )
}

function buildPageProperties(properties) {
  const out = {}
  for (const [name, property] of Object.entries(properties || {})) {
    if (!property || !property.type) continue
    if (property.value === null || property.value === undefined) {
      if (property.type === 'date') defineOwnProperty(out, name, { date: null })
      continue
    }
    if (property.type === 'title' || property.type === 'rich_text') {
      defineOwnProperty(out, name, { [property.type]: property.value })
    } else if (property.type === 'select') {
      defineOwnProperty(out, name, { select: property.value })
    } else if (property.type === 'multi_select') {
      defineOwnProperty(out, name, { multi_select: property.value })
    } else if (property.type === 'date') {
      defineOwnProperty(out, name, { date: property.value })
    } else {
      throw new PayloadError(
        'payload.property-type-unsupported',
        `不支持的属性类型: ${property.type}（${name}）`
      )
    }
  }
  return out
}

function buildCoverPayload(cover) {
  if (!cover || !cover.url) return null
  if (cover.type && cover.type !== 'external') {
    throw new PayloadError(
      'payload.cover-type-unsupported',
      `暂不支持封面媒体类型 ${cover.type}，只允许 external URL`
    )
  }
  return { type: 'external', external: { url: cover.url } }
}

function buildCreatePayload({ databaseId, properties, children = [], cover }) {
  if (!databaseId || !String(databaseId).trim()) {
    throw new PayloadError('payload.database-id-missing', '缺少目标 databaseId')
  }
  const payload = {
    parent: { type: 'database_id', database_id: databaseId },
    properties: buildPageProperties(properties),
    children
  }
  const coverPayload = buildCoverPayload(cover)
  if (coverPayload) payload.cover = coverPayload
  return payload
}

function buildAppendPayload({ blockId, children }) {
  if (!blockId) throw new PayloadError('payload.block-id-missing', 'append 缺少 blockId')
  return { block_id: blockId, children }
}

function countBlockNodes(blocks) {
  let count = 0
  for (const block of blocks || []) {
    count++
    const type = block.type
    const payload = block[type] || {}
    if (Array.isArray(payload.children)) {
      count += countBlockNodes(payload.children)
    }
  }
  return count
}

function chunkBlocks(blocks, max = NOTION_MAX_CHILDREN) {
  const chunks = []
  let current = []
  let currentCount = 0
  for (const block of blocks || []) {
    const size = countBlockNodes([block])
    if (size > max) {
      throw new PayloadError(
        'payload.block-subtree-too-large',
        `单个块的嵌套节点数 ${size} 超过 Notion 单次上限 ${max}，无法安全拆分`
      )
    }
    if (current.length > 0 && currentCount + size > max) {
      chunks.push(current)
      current = []
      currentCount = 0
    }
    current.push(block)
    currentCount += size
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}

async function listAllChildren(client, blockId, pageSize = 100) {
  const results = []
  let cursor = null
  let guard = 0
  do {
    const args = { block_id: blockId, page_size: pageSize }
    if (cursor) args.start_cursor = cursor
    const response = await client.blocks.children.list(args)
    if (!response || !Array.isArray(response.results)) {
      throw new PayloadError(
        'adapter.list-invalid-response',
        `blocks.children.list 返回结构异常: ${blockId}`
      )
    }
    results.push(...response.results)
    if (response.has_more) {
      if (!response.next_cursor) {
        throw new PayloadError(
          'adapter.list-cursor-missing',
          `blocks.children.list 声称还有分页但缺少 next_cursor: ${blockId}`
        )
      }
      cursor = response.next_cursor
    } else {
      cursor = null
    }
    guard++
    if (guard > 1000) {
      throw new PayloadError(
        'adapter.list-too-many-pages',
        `分页超过 1000 页，停止读取: ${blockId}`
      )
    }
  } while (cursor)
  return results
}

async function readBlockTree(client, blockId, options = {}) {
  const pageSize = options.pageSize || 100
  const depth = options.depth || 0
  if (depth > 5) {
    throw new PayloadError(
      'adapter.nesting-too-deep',
      `块嵌套超过 5 层，停止读取: ${blockId}`
    )
  }
  const listed = await listAllChildren(client, blockId, pageSize)
  const blocks = []
  for (const raw of listed) {
    const block = cloneValue(raw)
    const type = block.type
    const payload = block[type] || {}
    const inlineChildren = Array.isArray(payload.children) ? payload.children : []
    // SDK 形状必须显式给出 has_children；缺失时无法判断是否还有子块，
    // 不能把它当作叶子块静默计算 hash。
    if (typeof block.has_children !== 'boolean') {
      throw new PayloadError(
        'adapter.has-children-missing',
        `readback 缺少 has_children 布尔值，无法确认子块是否完整: ${block.id}`
      )
    }
    if (!block.has_children && inlineChildren.length > 0) {
      throw new PayloadError(
        'adapter.children-declared-false',
        `readback 声明 has_children=false 却内联了子块，结构不一致: ${block.id}`
      )
    }
    const hasChildren = block.has_children || type === 'table'
    let children = inlineChildren
    if (hasChildren) {
      children = await readBlockTree(client, block.id, {
        pageSize,
        depth: depth + 1
      })
      // has_children=true 但分页返回空，属于未完整 hydrate 的 readback。
      // 继续计算会让嵌套内容被静默忽略，必须 fail closed。
      if (block.has_children && children.length === 0) {
        throw new PayloadError(
          'adapter.children-unhydrated',
          `readback 声明 has_children=true 但未返回任何子块，拒绝在内容不完整时计算 hash: ${block.id}`
        )
      }
    }
    if (children.length > 0) {
      block[type] = { ...payload, children }
    }
    blocks.push(block)
  }
  return blocks
}

function canonicalAnnotations(source) {
  const annotations = {}
  for (const key of [
    'bold',
    'italic',
    'strikethrough',
    'underline',
    'code'
  ]) {
    if (source && source[key]) annotations[key] = true
  }
  const color = source && source.color
  if (color && color !== 'default') annotations.color = color
  return annotations
}

function canonicalRichText(items) {
  const out = []
  for (const item of items || []) {
    if (!item || typeof item !== 'object') {
      throw new PayloadError(
        'adapter.rich-text-invalid',
        'rich_text 含空/非对象条目，无法生成稳定内容 hash'
      )
    }
    if (item.type === 'equation') {
      const annotations = canonicalAnnotations(item.annotations)
      out.push({
        type: 'equation',
        equation: {
          expression: String(
            (item.equation && item.equation.expression) || ''
          )
        },
        ...(Object.keys(annotations).length > 0 ? { annotations } : {})
      })
      continue
    }
    if (item.type !== 'text') {
      // mention 等类型在当前本地模型中没有对应语义。静默跳过会让
      // “原文 + mention” 与原文 hash 相同，从而误判远端未变；必须 fail closed。
      throw new PayloadError(
        'adapter.unknown-rich-text-type',
        `rich_text 含暂不支持的条目类型 ${String(item.type)}，拒绝按丢失语义计算 hash`
      )
    }
    const text = item.text || {}
    const content = String(text.content == null ? '' : text.content)
    if (content === '') continue
    const canonical = { type: 'text', text: { content } }
    const linkUrl =
      (text.link && text.link.url) || (item.href ? item.href : null)
    if (linkUrl) canonical.text.link = { url: linkUrl }
    const annotations = canonicalAnnotations(item.annotations)
    if (Object.keys(annotations).length > 0) {
      canonical.annotations = annotations
    }
    out.push(canonical)
  }
  return out
}

function canonicalPayload(type, payload) {
  if (
    type === 'paragraph' ||
    /^heading_[123]$/.test(type) ||
    type === 'bulleted_list_item' ||
    type === 'numbered_list_item' ||
    type === 'quote' ||
    type === 'to_do'
  ) {
    const value = {
      rich_text: canonicalRichText(payload.rich_text),
      color: payload.color && payload.color !== 'default' ? payload.color : 'default'
    }
    if (type === 'to_do') value.checked = Boolean(payload.checked)
    if (/^heading_[123]$/.test(type)) {
      value.is_toggleable = Boolean(payload.is_toggleable)
    }
    return value
  }
  if (type === 'code') {
    return {
      rich_text: canonicalRichText(payload.rich_text),
      language: String(payload.language || 'plain text'),
      caption: canonicalRichText(payload.caption)
    }
  }
  if (type === 'divider') return {}
  if (type === 'table') {
    return {
      table_width: payload.table_width,
      has_column_header: Boolean(payload.has_column_header),
      has_row_header: Boolean(payload.has_row_header)
    }
  }
  if (type === 'table_row') {
    return {
      cells: (payload.cells || []).map(cell => canonicalRichText(cell))
    }
  }
  if (type === 'image') {
    const source =
      (payload.external && payload.external.url) ||
      (payload.file && payload.file.url) ||
      null
    return {
      source,
      caption: canonicalRichText(payload.caption)
    }
  }
  throw new PayloadError(
    'adapter.unknown-remote-block-type',
    `无法为块类型 ${String(type)} 生成稳定内容 hash`
  )
}

function canonicalBlock(block) {
  const type = block.type
  const payload = block[type] || {}
  const value = canonicalPayload(type, payload)
  const children = Array.isArray(payload.children) ? payload.children : []
  if (block.has_children === true && children.length === 0) {
    throw new PayloadError(
      'adapter.children-unhydrated',
      `块声明 has_children=true 但没有已 hydrate 的子块，拒绝计算不完整 hash: ${block.id || '(no id)'}`
    )
  }
  return {
    type,
    value,
    ...(children.length > 0
      ? { children: children.map(child => canonicalBlock(child)) }
      : {})
  }
}

function canonicalBlockTree(blocks) {
  return (blocks || []).map(block => canonicalBlock(block))
}

function hashBlockTree(blocks) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(canonicalBlockTree(blocks)))
    .digest('hex')
}

module.exports = {
  NOTION_MAX_CHILDREN,
  PayloadError,
  cloneValue,
  normalizeId,
  toNotionRichText,
  normalizeCodeLanguage,
  toNotionBlock,
  buildPageProperties,
  buildCoverPayload,
  buildCreatePayload,
  buildAppendPayload,
  countBlockNodes,
  chunkBlocks,
  listAllChildren,
  readBlockTree,
  canonicalRichText,
  canonicalBlock,
  canonicalBlockTree,
  hashBlockTree
}
