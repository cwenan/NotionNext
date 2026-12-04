#!/usr/bin/env node
'use strict'

/**
 * 本地自动排版：把「从网页/公众号复制来的纯文本」整理成可直接推送的
 * articles/<slug>/article.md。
 *
 * 只做保守的结构化，不改写你的措辞：
 *   1. 去掉复制带来的多余空行、行尾空格、不可见字符
 *   2. 已有空行分段直接保留；整段黏在一起时按句号/问号/叹号断段
 *   3. 识别明显的标题、列表、引用、代码块标记并规范成 Markdown
 *   4. 生成带 front matter 占位的文件，正文留给你微调
 *
 * 不做的事：不联网、不调 AI、不改字、不推送。排版完之后照常用
 * `yarn articles:push` 推到 Notion，正经排版由 markdown.js 转成 Notion 原生块。
 *
 *   node scripts/publish-articles/format.js <输入文件> --slug <slug> [选项]
 */

const fs = require('fs')
const path = require('path')

const SENTENCE_END = /[。！？!?]+["'」』）)]?$/
const HEADING_PATTERNS = [
  /^第[一二三四五六七八九十百零\d]+[章节篇部分][：:、.\s]?\s*(.*)$/,
  /^[一二三四五六七八九十]+[、.]\s*(.*)$/,
  /^\d+[.、]\s*(.*)$/,
  /^[（(]\d+[)）]\s*(.*)$/
]
const LIST_RE = /^\s*(?:[-*+•·]|\d+[.)、])\s+/
const QUOTE_RE = /^\s*[>》]\s?/
const FENCE_RE = /^\s*(`{3,}|~{3,})/
const SENTENCES_PER_PARAGRAPH = 3
const MAX_PARAGRAPH_CHARS = 320

function parseArgs(argv) {
  const flags = {
    slug: '',
    title: '',
    category: '技术分享',
    tags: '开发',
    date: new Date().toISOString().slice(0, 10),
    out: 'articles',
    help: false
  }
  const positional = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') flags.help = true
    else if (arg === '--slug') flags.slug = argv[++i]
    else if (arg === '--title') flags.title = argv[++i]
    else if (arg === '--category') flags.category = argv[++i]
    else if (arg === '--tags') flags.tags = argv[++i]
    else if (arg === '--date') flags.date = argv[++i]
    else if (arg === '--out') flags.out = argv[++i]
    else positional.push(arg)
  }
  flags.input = positional[0] || ''
  return flags
}

function usage() {
  console.log(`用法: node scripts/publish-articles/format.js <输入文件> --slug <slug> [选项]

把一篇复制来的纯文本整理成 articles/<slug>/article.md，再微调、推送。

选项:
  --slug <slug>       文章目录名与 URL slug（必填）
  --title <text>      标题；省略时用 slug
  --category <name>   Notion 分类选项，默认 技术分享
  --tags <a,b>        Notion 标签，逗号分隔，默认 开发
  --date <YYYY-MM-DD> 日期，默认今天
  --out <dir>         文章根目录，默认 ./articles

例:
  node scripts/publish-articles/format.js draft.txt --slug my-post --title "我的文章"
  yarn articles:push
`)
}

function cleanLines(raw) {
  return String(raw)
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/\u200b/g, '')
    .split('\n')
    .map(line => line.replace(/[ \t]+$/, ''))
}

function looksLikeHeading(line) {
  if (/^#{1,6}\s/.test(line)) return true
  return HEADING_PATTERNS.some(pattern => pattern.test(line))
}

function normalizeHeading(line) {
  const md = /^(#{1,6})\s+(.*)$/.exec(line)
  if (md) return line
  for (const pattern of HEADING_PATTERNS) {
    const match = pattern.exec(line)
    if (match) {
      const text = (match[1] || '').trim()
      return text ? `## ${text}` : `## ${line.trim()}`
    }
  }
  return line
}

/** 把一整段黏在一起的文字按句末标点断成多段，且不拆太碎 */
function splitLongParagraph(text) {
  const sentences = []
  let buffer = ''
  for (const char of text) {
    buffer += char
    if (SENTENCE_END.test(buffer)) {
      sentences.push(buffer.trim())
      buffer = ''
    }
  }
  if (buffer.trim()) sentences.push(buffer.trim())
  if (sentences.length <= 1) return [text]

  const paragraphs = []
  let current = ''
  let count = 0
  for (const sentence of sentences) {
    const tooMany = count >= SENTENCES_PER_PARAGRAPH
    const tooLong = current.length + sentence.length > MAX_PARAGRAPH_CHARS
    if (current && (tooMany || tooLong)) {
      paragraphs.push(current)
      current = ''
      count = 0
    }
    current += sentence
    count++
  }
  if (current) paragraphs.push(current)
  return paragraphs
}

/**
 * 保守排版：保留你已有的结构，只处理明显需要处理的行。
 * @returns {{ body: string, stats: {paragraphs:number, headings:number, lists:number, quotes:number, codeBlocks:number} }}
 */
function formatText(raw) {
  const lines = cleanLines(raw)
  const out = []
  const stats = { paragraphs: 0, headings: 0, lists: 0, quotes: 0, codeBlocks: 0 }
  let inFence = false
  let paragraph = []

  const flushParagraph = () => {
    if (paragraph.length === 0) return
    const joined = paragraph.join('').trim()
    paragraph = []
    if (!joined) return
    for (const piece of splitLongParagraph(joined)) {
      out.push(piece)
      out.push('')
      stats.paragraphs++
    }
  }

  for (const line of lines) {
    const trimmed = line.trim()

    if (FENCE_RE.test(trimmed)) {
      flushParagraph()
      inFence = !inFence
      out.push(trimmed)
      if (!inFence) out.push('')
      if (!inFence) stats.codeBlocks++
      continue
    }
    if (inFence) {
      out.push(line)
      continue
    }
    if (!trimmed) {
      flushParagraph()
      continue
    }
    if (looksLikeHeading(trimmed)) {
      flushParagraph()
      out.push(normalizeHeading(trimmed))
      out.push('')
      stats.headings++
      continue
    }
    if (LIST_RE.test(line)) {
      flushParagraph()
      out.push(trimmed)
      stats.lists++
      continue
    }
    if (QUOTE_RE.test(line)) {
      flushParagraph()
      const text = trimmed.replace(/^[>》]\s?/, '')
      out.push(`> ${text}`)
      stats.quotes++
      continue
    }
    paragraph.push(trimmed)
  }
  flushParagraph()

  while (out.length > 0 && out[out.length - 1] === '') out.pop()
  return { body: out.join('\n') + '\n', stats }
}

function yamlQuote(value) {
  return `'${String(value).replace(/'/g, "''")}'`
}

function buildArticle(flags, body) {
  const tags = String(flags.tags)
    .split(',')
    .map(tag => tag.trim())
    .filter(Boolean)
  const tagLines = tags.length > 0 ? tags.map(tag => `  - ${yamlQuote(tag)}`).join('\n') : '  - '
  const id = `${flags.slug}-${flags.date.replace(/-/g, '')}`

  return `---
id: ${yamlQuote(id)}
title: ${yamlQuote(flags.title || flags.slug)}
slug: ${yamlQuote(flags.slug)}
summary: ${yamlQuote('TODO: 写一句话摘要')}
category: ${yamlQuote(flags.category)}
tags:
${tagLines}
date: ${yamlQuote(flags.date)}
status: 'draft'
---

${body}`
}

function main() {
  const flags = parseArgs(process.argv.slice(2))
  if (flags.help || !flags.input || !flags.slug) {
    usage()
    process.exitCode = flags.help ? 0 : 1
    return
  }
  if (!/^[a-z0-9][a-z0-9-_]*$/i.test(flags.slug)) {
    console.error(`slug 不合法: ${flags.slug}（只能用字母、数字、横线、下划线）`)
    process.exitCode = 1
    return
  }

  let raw
  try {
    raw = fs.readFileSync(flags.input, 'utf8')
  } catch (error) {
    console.error(`读取失败: ${flags.input} — ${error.message}`)
    process.exitCode = 1
    return
  }

  const { body, stats } = formatText(raw)
  const dir = path.resolve(flags.out, flags.slug)
  const file = path.join(dir, 'article.md')
  if (fs.existsSync(file)) {
    console.error(`已存在，未覆盖: ${file}`)
    process.exitCode = 1
    return
  }
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(file, buildArticle(flags, body), 'utf8')

  console.log(`已生成: ${file}`)
  console.log(
    `自动排版: ${stats.paragraphs} 段 / ${stats.headings} 标题 / ${stats.lists} 列表 / ${stats.quotes} 引用 / ${stats.codeBlocks} 代码块`
  )
  console.log('下一步: 打开文件微调 front matter 与正文，然后 yarn articles:push')
}

if (require.main === module) main()

module.exports = { formatText, splitLongParagraph, buildArticle, parseArgs }
