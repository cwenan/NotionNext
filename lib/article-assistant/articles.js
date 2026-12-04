'use strict'

const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const {
  parseFrontmatter,
  FrontmatterError
} = require('../../scripts/publish-articles/lib/frontmatter')
const {
  ARTICLE_FILE,
  MAX_ARTICLE_BYTES,
  MAX_ARTICLES,
  isSafeDirName,
  isStrictlyInside
} = require('./path-safety')

const MAX_SCAN_BYTES = 32 * 1024 * 1024
const MAX_TITLE = 200
const MAX_SUMMARY = 600
const MAX_SLUG = 300
const MAX_CATEGORY = 120
const MAX_DATE = 40
const MAX_COVER = 500
const MAX_ID = 200
const MAX_STATUS = 40
const MAX_TAG = 60
const MAX_TAGS = 20

const OPEN_FLAGS = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return null
  return value.length > maxLength ? value.slice(0, maxLength) : value
}

function cleanTags(value) {
  if (!Array.isArray(value)) return []
  return value
    .filter(tag => typeof tag === 'string' && tag.trim() !== '')
    .slice(0, MAX_TAGS)
    .map(tag => cleanText(tag, MAX_TAG))
}

function classifyStatus(value) {
  const raw = cleanText(value, MAX_STATUS)
  if (raw === null || raw.trim() === '') {
    return { category: 'unset', local: null }
  }
  if (raw === 'draft') return { category: 'draft', local: raw }
  if (raw === 'published') return { category: 'published', local: raw }
  return { category: 'other', local: raw }
}

function buildMetadata(dirName, frontmatter, stat) {
  return {
    dir: dirName,
    file: ARTICLE_FILE,
    previewAvailable: true,
    error: null,
    title: cleanText(frontmatter.title, MAX_TITLE),
    id: cleanText(frontmatter.id, MAX_ID),
    slug: cleanText(frontmatter.slug, MAX_SLUG),
    summary: cleanText(frontmatter.summary, MAX_SUMMARY),
    category: cleanText(frontmatter.category, MAX_CATEGORY),
    date: cleanText(frontmatter.date, MAX_DATE),
    cover: cleanText(frontmatter.cover, MAX_COVER),
    tags: cleanTags(frontmatter.tags),
    status: classifyStatus(frontmatter.status),
    size: stat.size,
    updatedAt: new Date(stat.mtimeMs).toISOString()
  }
}

function invalidArticle(dirName, code, extra = {}) {
  return {
    dir: dirName,
    file: ARTICLE_FILE,
    previewAvailable: false,
    title: dirName,
    id: null,
    slug: null,
    summary: null,
    category: null,
    date: null,
    cover: null,
    tags: [],
    status: { category: 'invalid', local: null },
    size: extra.size || null,
    updatedAt: extra.updatedAt || null,
    error: {
      code,
      message: extra.message || '本地 article.md 无法预览。',
      line: extra.line || null
    }
  }
}

async function readRegularArticleFile(root, dirPath, dirName) {
  const file = path.join(dirPath, ARTICLE_FILE)
  let before
  try {
    before = await fs.promises.lstat(file)
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return { ok: false, code: 'not_found' }
    }
    return { ok: false, code: 'read_error' }
  }

  if (!before.isFile() || before.isSymbolicLink()) {
    return { ok: false, code: 'unsafe_entry' }
  }
  if (before.size > MAX_ARTICLE_BYTES) {
    return {
      ok: false,
      code: 'article_too_large',
      size: before.size,
      mtimeMs: before.mtimeMs
    }
  }

  let realFile
  try {
    realFile = await fs.promises.realpath(file)
  } catch (error) {
    return { ok: false, code: 'read_error' }
  }
  if (!isStrictlyInside(root, realFile)) {
    return { ok: false, code: 'outside_root' }
  }

  let handle
  try {
    handle = await fs.promises.open(file, OPEN_FLAGS)
  } catch (error) {
    return { ok: false, code: 'read_error' }
  }

  try {
    const stat = await handle.stat()
    if (!stat.isFile() || stat.size > MAX_ARTICLE_BYTES) {
      return {
        ok: false,
        code:
          stat.size > MAX_ARTICLE_BYTES ? 'article_too_large' : 'unsafe_entry',
        size: stat.size,
        mtimeMs: stat.mtimeMs
      }
    }

    let afterReal
    try {
      afterReal = await fs.promises.realpath(file)
    } catch (error) {
      return { ok: false, code: 'read_error' }
    }
    if (!isStrictlyInside(root, afterReal)) {
      return { ok: false, code: 'outside_root' }
    }

    const buffer = await handle.readFile()
    if (buffer.length > MAX_ARTICLE_BYTES) {
      return {
        ok: false,
        code: 'article_too_large',
        size: buffer.length,
        mtimeMs: stat.mtimeMs
      }
    }
    return {
      ok: true,
      buffer,
      stat,
      dirName
    }
  } catch (error) {
    return { ok: false, code: 'read_error' }
  } finally {
    try {
      await handle.close()
    } catch (error) {
      // Ignore close errors after a read result has been determined.
    }
  }
}

/**
 * Read exactly one direct child article directory. Never follows a symlinked
 * article directory or a symlinked article.md outside the configured root.
 */
async function readArticle(root, dirName) {
  if (!isSafeDirName(dirName)) {
    return { ok: false, code: 'invalid_dir' }
  }

  const dirPath = path.join(root, dirName)
  let dirStat
  try {
    dirStat = await fs.promises.lstat(dirPath)
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return { ok: false, code: 'not_found' }
    }
    return { ok: false, code: 'read_error' }
  }
  if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) {
    return { ok: false, code: 'unsafe_entry' }
  }

  let dirReal
  try {
    dirReal = await fs.promises.realpath(dirPath)
  } catch (error) {
    return { ok: false, code: 'read_error' }
  }
  if (!isStrictlyInside(root, dirReal)) {
    return { ok: false, code: 'outside_root' }
  }

  const read = await readRegularArticleFile(root, dirReal, dirName)
  if (!read.ok) return read

  let parsed
  try {
    parsed = parseFrontmatter(read.buffer.toString('utf8'))
  } catch (error) {
    if (error instanceof FrontmatterError) {
      return {
        ok: false,
        code: 'frontmatter_invalid',
        size: read.stat.size,
        mtimeMs: read.stat.mtimeMs,
        frontmatterError: {
          code: error.code,
          line: error.line,
          message: error.message
        }
      }
    }
    return { ok: false, code: 'read_error' }
  }

  const metadata = buildMetadata(dirName, parsed.data, read.stat)
  return {
    ok: true,
    article: {
      ...metadata,
      body: parsed.body,
      bodyBytes: Buffer.byteLength(parsed.body, 'utf8')
    }
  }
}

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

/**
 * Resolve exactly one direct child article directory without following links.
 */
async function resolveArticleDirectory(root, dirName) {
  if (!isSafeDirName(dirName)) {
    return { ok: false, code: 'invalid_dir' }
  }

  const dirPath = path.join(root, dirName)
  if (path.dirname(dirPath) !== root) {
    return { ok: false, code: 'invalid_dir' }
  }

  let dirStat
  try {
    dirStat = await fs.promises.lstat(dirPath)
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return { ok: false, code: 'not_found' }
    }
    return { ok: false, code: 'read_error' }
  }
  if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) {
    return { ok: false, code: 'unsafe_entry' }
  }

  let dirReal
  try {
    dirReal = await fs.promises.realpath(dirPath)
  } catch (error) {
    return { ok: false, code: 'read_error' }
  }
  if (!isStrictlyInside(root, dirReal)) {
    return { ok: false, code: 'outside_root' }
  }

  return { ok: true, dir: dirName, dirReal }
}

function utf8RoundTrips(buffer) {
  return buffer.equals(Buffer.from(buffer.toString('utf8'), 'utf8'))
}

/**
 * Return the raw article.md text plus the sha256 baseline used for saving.
 */
async function readArticleDocument(root, dirName) {
  const resolved = await resolveArticleDirectory(root, dirName)
  if (!resolved.ok) return resolved

  const read = await readRegularArticleFile(root, resolved.dirReal, dirName)
  if (!read.ok) return read

  if (!utf8RoundTrips(read.buffer)) {
    return { ok: false, code: 'invalid_encoding' }
  }

  return {
    ok: true,
    document: {
      dir: dirName,
      file: ARTICLE_FILE,
      markdown: read.buffer.toString('utf8'),
      hash: sha256Hex(read.buffer),
      size: read.buffer.length,
      updatedAt: new Date(read.stat.mtimeMs).toISOString(),
      maxArticleBytes: MAX_ARTICLE_BYTES
    }
  }
}

function documentUpdatedAt(stat) {
  return stat && Number.isFinite(stat.mtimeMs)
    ? new Date(stat.mtimeMs).toISOString()
    : null
}

const pendingArticleSaves = new Map()

function articleSaveLockKey(dirReal) {
  const key = path.join(dirReal, ARTICLE_FILE)
  return process.platform === 'win32' ? key.toLowerCase() : key
}

/**
 * Serialize in-process compare-and-swap saves for one article.md path.
 *
 * This only orders callers of saveArticleDocument inside this Node process so
 * two API requests cannot both pass the base-hash check and then rename. It is
 * not an OS-level lock: an external editor or a different process can still
 * change article.md between the final hash re-read and the rename. We therefore
 * do not claim an atomic filesystem CAS for those writers; the pre-rename
 * re-read only narrows the window.
 */
function runSerializedArticleSave(key, task) {
  const previous = pendingArticleSaves.get(key) || Promise.resolve()
  const result = previous.then(() => task())
  const settled = result.then(
    () => undefined,
    () => undefined
  )
  pendingArticleSaves.set(key, settled)
  settled.then(() => {
    if (pendingArticleSaves.get(key) === settled) {
      pendingArticleSaves.delete(key)
    }
  })
  return result
}

/**
 * Explicit compare-and-swap save of a single article.md.
 *
 * Writes only a temp file beside article.md and renames it into place after
 * re-reading the current file and confirming its sha256 still matches the
 * caller's baseline. Assets and other files in the directory are never touched.
 */
async function saveArticleDocument(root, dirName, markdown, baseHash) {
  if (!isSafeDirName(dirName)) {
    return { ok: false, code: 'invalid_dir' }
  }
  if (typeof markdown !== 'string') {
    return { ok: false, code: 'invalid_markdown' }
  }

  const buffer = Buffer.from(markdown, 'utf8')
  if (buffer.length > MAX_ARTICLE_BYTES) {
    return { ok: false, code: 'article_too_large', size: buffer.length }
  }

  const resolved = await resolveArticleDirectory(root, dirName)
  if (!resolved.ok) return resolved

  const expectedHash = String(baseHash).toLowerCase()
  const lockKey = articleSaveLockKey(resolved.dirReal)
  return runSerializedArticleSave(lockKey, () =>
    saveArticleDocumentLocked(root, resolved, dirName, buffer, expectedHash)
  )
}

async function saveArticleDocumentLocked(
  root,
  resolved,
  dirName,
  buffer,
  baseHash
) {
  const current = await readRegularArticleFile(root, resolved.dirReal, dirName)
  if (!current.ok) return current

  const currentHash = sha256Hex(current.buffer)
  if (currentHash !== baseHash) {
    return {
      ok: false,
      code: 'conflict',
      currentHash,
      size: current.stat.size,
      updatedAt: documentUpdatedAt(current.stat)
    }
  }

  const file = path.join(resolved.dirReal, ARTICLE_FILE)
  const temp = path.join(
    resolved.dirReal,
    `.${ARTICLE_FILE}.${process.pid}.${crypto
      .randomBytes(8)
      .toString('hex')}.tmp`
  )

  let handle = null
  let created = false
  let renamed = false
  try {
    const mode = current.stat.mode & 0o777
    handle = await fs.promises.open(temp, 'wx', mode || 0o600)
    created = true
    await handle.writeFile(buffer)
    await handle.sync()
    await handle.close()
    handle = null

    // Re-read immediately before the rename so a concurrent edit wins. This
    // narrows the window but, without an OS-level lock, cannot make the
    // read+rename atomic against external processes.
    const before = await readRegularArticleFile(root, resolved.dirReal, dirName)
    if (!before.ok) {
      return {
        ok: false,
        code: before.code === 'not_found' ? 'conflict' : before.code
      }
    }
    const beforeHash = sha256Hex(before.buffer)
    if (beforeHash !== currentHash) {
      return {
        ok: false,
        code: 'conflict',
        currentHash: beforeHash,
        size: before.stat.size,
        updatedAt: documentUpdatedAt(before.stat)
      }
    }

    await fs.promises.rename(temp, file)
    renamed = true

    let updatedAt = null
    try {
      const stat = await fs.promises.stat(file)
      updatedAt = documentUpdatedAt(stat)
    } catch (error) {
      // The rename already succeeded; report the new baseline without mtime.
    }

    return {
      ok: true,
      document: {
        dir: dirName,
        file: ARTICLE_FILE,
        hash: sha256Hex(buffer),
        size: buffer.length,
        updatedAt,
        maxArticleBytes: MAX_ARTICLE_BYTES
      }
    }
  } catch (error) {
    return { ok: false, code: 'write_failed' }
  } finally {
    if (handle) {
      try {
        await handle.close()
      } catch (error) {
        // Best-effort close; the write result is already determined.
      }
    }
    if (!renamed && created) {
      try {
        await fs.promises.unlink(temp)
      } catch (error) {
        if (!error || error.code !== 'ENOENT') {
          // Best-effort cleanup only; never mask the returned result.
        }
      }
    }
  }
}

/**
 * Scan only direct children of the configured articles root.
 */
async function scanArticles(root) {
  let entries
  try {
    entries = await fs.promises.readdir(root, { withFileTypes: true })
  } catch (error) {
    return { ok: false, code: 'root_unavailable' }
  }

  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

  const articles = []
  let truncated = false
  let scannedBytes = 0
  let examined = 0

  for (const entry of entries) {
    if (articles.length >= MAX_ARTICLES) {
      truncated = true
      break
    }
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue
    if (!isSafeDirName(entry.name)) continue
    examined += 1

    if (scannedBytes >= MAX_SCAN_BYTES) {
      truncated = true
      break
    }

    const result = await readArticle(root, entry.name)
    if (result.ok) {
      scannedBytes += result.article.size
      const metadata = { ...result.article }
      delete metadata.body
      delete metadata.bodyBytes
      articles.push(metadata)
      if (scannedBytes >= MAX_SCAN_BYTES) {
        truncated = true
        break
      }
      continue
    }

    if (result.code === 'not_found' || result.code === 'unsafe_entry') {
      continue
    }

    if (result.code === 'article_too_large') {
      scannedBytes += result.size || MAX_ARTICLE_BYTES
      articles.push(
        invalidArticle(entry.name, 'article_too_large', {
          size: result.size,
          updatedAt: result.mtimeMs
            ? new Date(result.mtimeMs).toISOString()
            : null,
          message: 'article.md 超过 1 MB 上限，未读取。'
        })
      )
      continue
    }

    if (result.code === 'frontmatter_invalid') {
      scannedBytes += result.size || 0
      articles.push(
        invalidArticle(entry.name, 'frontmatter_invalid', {
          size: result.size,
          updatedAt: result.mtimeMs
            ? new Date(result.mtimeMs).toISOString()
            : null,
          message: 'article.md 的 front matter 无法解析。',
          line: result.frontmatterError && result.frontmatterError.line
        })
      )
      continue
    }

    articles.push(
      invalidArticle(entry.name, result.code || 'read_error', {
        message: '无法安全读取 article.md。'
      })
    )
  }

  const counts = {
    total: articles.length,
    draft: 0,
    published: 0,
    unset: 0,
    other: 0,
    invalid: 0
  }
  for (const article of articles) {
    const category = article.status && article.status.category
    if (Object.prototype.hasOwnProperty.call(counts, category)) {
      counts[category] += 1
    }
  }

  return {
    ok: true,
    articles,
    counts,
    truncated,
    examined,
    limit: MAX_ARTICLES,
    maxArticleBytes: MAX_ARTICLE_BYTES
  }
}

module.exports = {
  MAX_ARTICLE_BYTES,
  MAX_ARTICLES,
  MAX_SCAN_BYTES,
  classifyStatus,
  readArticle,
  readArticleDocument,
  resolveArticleDirectory,
  saveArticleDocument,
  scanArticles,
  sha256Hex
}
