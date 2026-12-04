'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

/**
 * 本地同步状态（source id → Notion page id + 上次内容 hash）。
 *
 * - 默认位于 scripts/publish-articles/.state/publish-state.json，已被模块内 .gitignore 忽略
 * - 只存 source id / page id / hash / slug / 时间，不含 token 等 secret
 * - 原子写入：同目录临时文件 + rename
 * - 冲突（同 page id 多个来源、slug 重复）在校验阶段 fail closed
 */

const STATE_VERSION = 1
const ENTRY_KEYS = [
  'pageId',
  'baseHash',
  'slug',
  'updatedAt',
  'databaseId',
  'remoteHash',
  // 相对文章目录（一级子目录名），用于 durable「目录 → 已登记 ID」关联；
  // 旧记录没有该字段，视为无目录关联。
  'dir'
]
const SECRET_PATTERN = /secret_|Bearer\s|NOTION_PUBLISH_TOKEN|api[_-]?key/i
const HASH_RE = /^[a-f0-9]{64}$/

class StateError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'StateError'
    this.code = code
  }
}

function defaultStatePath() {
  return path.join(__dirname, '..', '.state', 'publish-state.json')
}

function emptyState() {
  return { version: STATE_VERSION, articles: {} }
}

function validateState(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new StateError('state.invalid-shape', '状态文件必须是 JSON 对象')
  }
  if (raw.version !== STATE_VERSION) {
    throw new StateError(
      'state.unsupported-version',
      `状态文件 version 必须是 ${STATE_VERSION}`
    )
  }
  if (
    !raw.articles ||
    typeof raw.articles !== 'object' ||
    Array.isArray(raw.articles)
  ) {
    throw new StateError('state.invalid-shape', '状态文件缺少 articles 对象')
  }
  for (const [id, entry] of Object.entries(raw.articles)) {
    if (!id.trim()) {
      throw new StateError('state.entry-invalid', '状态文件存在空的 source id')
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new StateError('state.entry-invalid', `状态条目不是对象: ${id}`)
    }
    for (const key of Object.keys(entry)) {
      if (!ENTRY_KEYS.includes(key)) {
        throw new StateError(
          'state.entry-invalid',
          `状态条目包含未知字段 ${key}: ${id}`
        )
      }
    }
    if (typeof entry.pageId !== 'string' || !entry.pageId.trim()) {
      throw new StateError('state.entry-invalid', `状态条目缺少 pageId: ${id}`)
    }
    if (typeof entry.baseHash !== 'string' || !HASH_RE.test(entry.baseHash)) {
      throw new StateError(
        'state.entry-invalid',
        `状态条目 baseHash 必须是 sha256 hex: ${id}`
      )
    }
    if (entry.slug !== undefined && typeof entry.slug !== 'string') {
      throw new StateError(
        'state.entry-invalid',
        `状态条目 slug 必须是字符串: ${id}`
      )
    }
    if (
      entry.databaseId !== undefined &&
      (typeof entry.databaseId !== 'string' || !entry.databaseId.trim())
    ) {
      throw new StateError(
        'state.entry-invalid',
        `状态条目 databaseId 必须是非空字符串: ${id}`
      )
    }
    if (
      entry.remoteHash !== undefined &&
      (typeof entry.remoteHash !== 'string' || !HASH_RE.test(entry.remoteHash))
    ) {
      throw new StateError(
        'state.entry-invalid',
        `状态条目 remoteHash 必须是 sha256 hex: ${id}`
      )
    }
    if (
      entry.dir !== undefined &&
      (typeof entry.dir !== 'string' ||
        entry.dir.trim() === '' ||
        entry.dir !== path.basename(entry.dir) ||
        entry.dir === '.' ||
        entry.dir === '..')
    ) {
      throw new StateError(
        'state.entry-invalid',
        `状态条目 dir 必须是非空相对一级目录名: ${id}`
      )
    }
    for (const value of Object.values(entry)) {
      if (typeof value === 'string' && SECRET_PATTERN.test(value)) {
        throw new StateError(
          'state.suspicious-value',
          `状态条目疑似包含凭据，拒绝使用: ${id}`
        )
      }
    }
  }
  return raw
}

class StateStore {
  constructor(filePath) {
    this.filePath = path.resolve(filePath || defaultStatePath())
    this.state = emptyState()
    this.exists = false
  }

  load() {
    let source
    try {
      source = fs.readFileSync(this.filePath, 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT') {
        this.state = emptyState()
        this.exists = false
        return this
      }
      throw new StateError(
        'state.read-failed',
        `无法读取状态文件: ${error.message}`
      )
    }
    let parsed
    try {
      parsed = JSON.parse(source)
    } catch (error) {
      throw new StateError(
        'state.invalid-json',
        `状态文件不是合法 JSON: ${this.filePath}`
      )
    }
    this.state = validateState(parsed)
    this.exists = true
    return this
  }

  get(sourceId) {
    return this.state.articles[sourceId] || null
  }

  upsert({ id, pageId, baseHash, slug, updatedAt, databaseId, remoteHash, dir }) {
    if (!id) throw new StateError('state.entry-invalid', '缺少 source id')
    if (!pageId) throw new StateError('state.entry-invalid', '缺少 pageId')
    if (!HASH_RE.test(baseHash || '')) {
      throw new StateError('state.entry-invalid', 'baseHash 必须是 sha256 hex')
    }
    if (remoteHash !== undefined && !HASH_RE.test(remoteHash || '')) {
      throw new StateError(
        'state.entry-invalid',
        'remoteHash 必须是 sha256 hex'
      )
    }
    const entry = {
      pageId: String(pageId),
      baseHash,
      slug: slug || '',
      updatedAt: updatedAt || new Date().toISOString()
    }
    if (databaseId) entry.databaseId = String(databaseId)
    if (remoteHash) entry.remoteHash = remoteHash
    // 只有在提供合法相对目录时才写入；否则沿用该来源此前已记录的目录关联。
    if (dir !== undefined && dir !== null) {
      if (typeof dir !== 'string' || dir.trim() === '' || dir !== path.basename(dir) || dir === '.' || dir === '..') {
        throw new StateError('state.entry-invalid', 'dir 必须是非空相对一级目录名')
      }
      entry.dir = dir
    } else {
      const prior = this.state.articles[id]
      if (prior && typeof prior.dir === 'string') entry.dir = prior.dir
    }
    this.state.articles[id] = entry
  }

  slugIndex() {
    const index = {}
    for (const [id, entry] of Object.entries(this.state.articles)) {
      if (!entry.slug) continue
      index[entry.slug] = index[entry.slug] || []
      index[entry.slug].push(id)
    }
    return index
  }

  save() {
    const dir = path.dirname(this.filePath)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const data = JSON.stringify(this.state, null, 2) + '\n'
    const tmp = path.join(
      dir,
      `.${path.basename(this.filePath)}.${process.pid}.${crypto
        .randomBytes(4)
        .toString('hex')}.tmp`
    )
    fs.writeFileSync(tmp, data, { encoding: 'utf8', mode: 0o600 })
    try {
      fs.renameSync(tmp, this.filePath)
    } catch (error) {
      // 不删除原状态文件：rename 失败时保留旧文件并报错，临时文件自行清理。
      try {
        fs.unlinkSync(tmp)
      } catch (cleanupError) {
        // 临时文件可能已不存在
      }
      throw new StateError(
        'state.save-failed',
        `无法原子保存状态文件（${error.message}）；已保留原文件，未删除任何已有状态`
      )
    }
    this.exists = true
    return this
  }
}

/**
 * mock 写入使用隔离的状态命名空间，避免把 mock page id 记进真实同步状态。
 * 例如 publish-state.json → publish-state.mock.json。
 */
function mockStatePath(basePath = defaultStatePath()) {
  const resolved = path.resolve(basePath)
  const ext = path.extname(resolved)
  if (ext) {
    return `${resolved.slice(0, -ext.length)}.mock${ext}`
  }
  return `${resolved}.mock`
}

function validateEntryAgainstArticle(store, article) {
  const diagnostics = []
  const data = article.frontmatter || {}
  const entry = store.get(data.id)
  if (!entry) return diagnostics
  if (entry.slug && data.slug && entry.slug !== data.slug) {
    diagnostics.push({
      severity: 'error',
      code: 'state.slug-changed',
      file: 'article.md',
      line: null,
      message: `已登记 slug (${entry.slug}) 与文章当前 slug (${data.slug}) 不一致`,
      suggestion: '不擅自迁移旧 URL；确认后手工更新状态文件或恢复 slug'
    })
  }
  return diagnostics
}

function findStateConflicts(store, article) {
  const diagnostics = []
  const data = article.frontmatter || {}
  const entries = store.state.articles
  const pageOwners = new Map()
  const slugOwners = new Map()
  for (const [id, entry] of Object.entries(entries)) {
    if (pageOwners.has(entry.pageId)) {
      diagnostics.push({
        severity: 'error',
        code: 'state.page-id-duplicate',
        file: 'publish-state.json',
        line: null,
        message: `page id ${entry.pageId} 同时映射到 ${pageOwners.get(
          entry.pageId
        )} 与 ${id}`,
        suggestion: '人工确认哪条映射正确，删除错误条目后再 push'
      })
    } else {
      pageOwners.set(entry.pageId, id)
    }
    if (entry.slug) {
      slugOwners.set(entry.slug, [...(slugOwners.get(entry.slug) || []), id])
    }
  }
  if (
    data.slug &&
    Array.isArray(slugOwners.get(data.slug)) &&
    slugOwners.get(data.slug).filter(id => id !== data.id).length > 0
  ) {
    diagnostics.push({
      severity: 'error',
      code: 'state.slug-conflict',
      file: 'publish-state.json',
      line: null,
      message: `slug ${data.slug} 已登记在源 id ${slugOwners
        .get(data.slug)
        .filter(id => id !== data.id)
        .join(', ')} 下`,
      suggestion: '不按标题/slug 自动覆盖已有文章；换 slug 或清理错误登记'
    })
  }
  return diagnostics
}

module.exports = {
  StateStore,
  StateError,
  defaultStatePath,
  mockStatePath,
  validateState,
  findStateConflicts,
  validateEntryAgainstArticle,
  STATE_VERSION
}
