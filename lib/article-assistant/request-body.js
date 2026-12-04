'use strict'

/**
 * 受限 JSON 请求体读取（供新 API 在 guard 之后调用）。
 * 与 draft.js 同款做法：自己读原始流，带字节上限与 UTF-8 合法性校验。
 */

async function readBoundedBody(req, maxBytes) {
  let total = 0
  const chunks = []
  try {
    for await (const chunk of req) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buffer.length
      if (total > maxBytes) return { ok: false, code: 'body_too_large' }
      chunks.push(buffer)
    }
  } catch (error) {
    return { ok: false, code: 'invalid_body' }
  }
  return { ok: true, buffer: Buffer.concat(chunks) }
}

function isJsonContentType(value) {
  if (typeof value !== 'string') return false
  return /^application\/json(?:\s*;.*)?$/i.test(value.trim())
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

async function readJsonBody(req, maxBytes) {
  const read = await readBoundedBody(req, maxBytes)
  if (!read.ok) return read
  if (read.buffer.length === 0) return { ok: false, code: 'invalid_body' }
  const text = read.buffer.toString('utf8')
  if (!Buffer.from(text, 'utf8').equals(read.buffer)) {
    return { ok: false, code: 'invalid_body' }
  }
  try {
    const body = JSON.parse(text)
    if (!isPlainObject(body)) return { ok: false, code: 'invalid_body' }
    return { ok: true, body }
  } catch (error) {
    return { ok: false, code: 'invalid_body' }
  }
}

module.exports = {
  isJsonContentType,
  isPlainObject,
  readJsonBody
}
