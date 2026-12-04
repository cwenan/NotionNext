/**
 * 网页端「自动排版」纯函数。
 *
 * 输入：从公众号/网页复制来的正文（常是一整段黏在一起、样式丢失）。
 * 输出：保守整理后的 Markdown —— 不改措辞，只补结构：
 *   - 去掉多余空行/行尾空格/不可见字符
 *   - 已有空行分段直接保留；黏在一起的长段按句末标点断段
 *   - 识别「第一章 / 一、/ 1. / (1)」作为标题
 *   - 保留列表、引用、围栏代码块（代码块内部不动）
 *
 * 这是纯字符串处理，不联网、不调 AI、不写文件，浏览器里直接跑。
 */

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
  if (/^#{1,6}\s/.test(line)) return line
  for (const pattern of HEADING_PATTERNS) {
    const match = pattern.exec(line)
    if (match) {
      const text = (match[1] || '').trim()
      return text ? `## ${text}` : `## ${line.trim()}`
    }
  }
  return line
}

/** 把一整段黏在一起的文字按句末标点断段，且不拆太碎；保证内容无损 */
export function splitLongParagraph(text) {
  const sentences = []
  let buffer = ''
  for (const char of String(text)) {
    buffer += char
    if (SENTENCE_END.test(buffer)) {
      sentences.push(buffer.trim())
      buffer = ''
    }
  }
  if (buffer.trim()) sentences.push(buffer.trim())
  if (sentences.length <= 1) return [String(text)]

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
 * @returns {{ body: string, changed: boolean,
 *   stats: { paragraphs:number, headings:number, lists:number, quotes:number, codeBlocks:number } }}
 */
export function formatArticleText(raw) {
  const source = String(raw || '')
  const lines = cleanLines(source)
  const out = []
  const stats = {
    paragraphs: 0,
    headings: 0,
    lists: 0,
    quotes: 0,
    codeBlocks: 0
  }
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
      if (!inFence) {
        out.push('')
        stats.codeBlocks++
      }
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
      out.push(`> ${trimmed.replace(/^[>》]\s?/, '')}`)
      stats.quotes++
      continue
    }
    paragraph.push(trimmed)
  }
  flushParagraph()

  while (out.length > 0 && out[out.length - 1] === '') out.pop()
  const body = out.length > 0 ? out.join('\n') + '\n' : ''
  return { body, changed: body !== source, stats }
}

export default formatArticleText
