'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

/**
 * 写入事务 journal。
 *
 * - 与 state 分离：state 只记录“已确认成功”的 pageId/hash；
 *   journal 记录 create/append/verify/update 的中间状态与恢复所需快照。
 * - 只存内容和 id，不存 token；原子写入。
 * - journal 丢失/损坏/未知状态时必须 fail closed，禁止再次 create。
 */

const JOURNAL_VERSION = 1
const HASH_RE = /^[a-f0-9]{64}$/
const SECRET_PATTERN = /secret_|Bearer\s|NOTION_PUBLISH_TOKEN|api[_-]?key/i
const MODES = ['mock', 'live']
const OPERATIONS = ['create', 'update']
const STATUSES = [
  'create-intent',
  'created',
  'appending',
  'verifying',
  'verified',
  'needs-recovery',
  'update-prepared',
  'update-appending',
  'update-appended',
  'update-archiving',
  'success',
  'failed'
]
const ENTRY_KEYS = [
  'mode',
  'operation',
  'status',
  'sourceId',
  'databaseId',
  'pageId',
  'targetHash',
  'remoteHash',
  'managedBlockIds',
  'batches',
  'batchHashes',
  'totalBatches',
  'currentBatch',
  'oldSnapshot',
  'oldManagedBlockIds',
  'archivedBlockIds',
  'newBatchHashes',
  'error',
  'createdAt',
  'updatedAt',
  // 相对文章目录（一级子目录名），durable「目录 → 已登记 ID」关联的兜底来源；
  // 旧记录没有该字段。
  'dir'
]

class JournalError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'JournalError'
    this.code = code
  }
}

function defaultJournalPath() {
  return path.join(__dirname, '..', '.state', 'publish-journal.json')
}

function mockJournalPath(basePath = defaultJournalPath()) {
  const resolved = path.resolve(basePath)
  const ext = path.extname(resolved)
  if (ext) return `${resolved.slice(0, -ext.length)}.mock${ext}`
  return `${resolved}.mock`
}

function emptyJournal() {
  return { version: JOURNAL_VERSION, entries: {} }
}

function validateEntry(id, entry) {
  if (!id || typeof id !== 'string' || !id.trim()) {
    throw new JournalError('journal.entry-invalid', 'journal 存在空 source id')
  }
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    throw new JournalError('journal.entry-invalid', `journal 条目不是对象: ${id}`)
  }
  for (const key of Object.keys(entry)) {
    if (!ENTRY_KEYS.includes(key)) {
      throw new JournalError(
        'journal.entry-invalid',
        `journal 条目包含未知字段 ${key}: ${id}`
      )
    }
  }
  if (!MODES.includes(entry.mode)) {
    throw new JournalError('journal.entry-invalid', `journal mode 非法: ${id}`)
  }
  if (!OPERATIONS.includes(entry.operation)) {
    throw new JournalError(
      'journal.entry-invalid',
      `journal operation 非法: ${id}`
    )
  }
  if (!STATUSES.includes(entry.status)) {
    throw new JournalError('journal.entry-invalid', `journal status 非法: ${id}`)
  }
  if (entry.sourceId !== id) {
    throw new JournalError(
      'journal.entry-invalid',
      `journal sourceId 与 key 不一致: ${id}`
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
    throw new JournalError(
      'journal.entry-invalid',
      `journal dir 必须是非空相对一级目录名: ${id}`
    )
  }
  if (typeof entry.databaseId !== 'string' || !entry.databaseId.trim()) {
    throw new JournalError(
      'journal.entry-invalid',
      `journal 缺少 databaseId: ${id}`
    )
  }
  if (entry.pageId !== null && typeof entry.pageId !== 'string') {
    throw new JournalError('journal.entry-invalid', `journal pageId 非法: ${id}`)
  }
  if (typeof entry.targetHash !== 'string' || !HASH_RE.test(entry.targetHash)) {
    throw new JournalError(
      'journal.entry-invalid',
      `journal targetHash 必须是 sha256 hex: ${id}`
    )
  }
  if (
    entry.remoteHash !== null &&
    (typeof entry.remoteHash !== 'string' || !HASH_RE.test(entry.remoteHash))
  ) {
    throw new JournalError(
      'journal.entry-invalid',
      `journal remoteHash 必须是 sha256 hex 或 null: ${id}`
    )
  }
  for (const key of [
    'managedBlockIds',
    'oldManagedBlockIds',
    'archivedBlockIds'
  ]) {
    if (!Array.isArray(entry[key])) {
      throw new JournalError(
        'journal.entry-invalid',
        `journal ${key} 必须是数组: ${id}`
      )
    }
  }
  if (!Array.isArray(entry.batches)) {
    throw new JournalError('journal.entry-invalid', `journal batches 非法: ${id}`)
  }
  if (entry.oldSnapshot !== null && !Array.isArray(entry.oldSnapshot)) {
    throw new JournalError(
      'journal.entry-invalid',
      `journal oldSnapshot 必须是数组或 null: ${id}`
    )
  }
  const scanned = { ...entry, oldSnapshot: undefined }
  if (SECRET_PATTERN.test(JSON.stringify(scanned))) {
    throw new JournalError(
      'journal.suspicious-value',
      `journal 条目疑似包含凭据，拒绝使用: ${id}`
    )
  }
}

function validateJournal(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new JournalError('journal.invalid-shape', 'journal 必须是 JSON 对象')
  }
  if (raw.version !== JOURNAL_VERSION) {
    throw new JournalError(
      'journal.unsupported-version',
      `journal version 必须是 ${JOURNAL_VERSION}`
    )
  }
  if (
    !raw.entries ||
    typeof raw.entries !== 'object' ||
    Array.isArray(raw.entries)
  ) {
    throw new JournalError('journal.invalid-shape', 'journal 缺少 entries 对象')
  }
  for (const [id, entry] of Object.entries(raw.entries)) {
    validateEntry(id, entry)
  }
  return raw
}

class JournalStore {
  constructor(filePath) {
    this.filePath = path.resolve(filePath || defaultJournalPath())
    this.journal = emptyJournal()
    this.exists = false
  }

  load() {
    let source
    try {
      source = fs.readFileSync(this.filePath, 'utf8')
    } catch (error) {
      if (error.code === 'ENOENT') {
        this.journal = emptyJournal()
        this.exists = false
        return this
      }
      throw new JournalError(
        'journal.read-failed',
        `无法读取 journal: ${error.message}`
      )
    }
    let parsed
    try {
      parsed = JSON.parse(source)
    } catch (error) {
      throw new JournalError(
        'journal.invalid-json',
        `journal 不是合法 JSON: ${this.filePath}`
      )
    }
    this.journal = validateJournal(parsed)
    this.exists = true
    return this
  }

  get(sourceId) {
    return this.journal.entries[sourceId] || null
  }

  set(sourceId, entry) {
    validateEntry(sourceId, entry)
    this.journal.entries[sourceId] = entry
  }

  patch(sourceId, patch) {
    const current = this.get(sourceId)
    if (!current) {
      throw new JournalError(
        'journal.entry-missing',
        `journal 缺少条目，不能 patch: ${sourceId}`
      )
    }
    const next = { ...current, ...patch, updatedAt: new Date().toISOString() }
    validateEntry(sourceId, next)
    this.journal.entries[sourceId] = next
    return next
  }

  remove(sourceId) {
    delete this.journal.entries[sourceId]
  }

  save() {
    validateJournal(this.journal)
    const dir = path.dirname(this.filePath)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const data = JSON.stringify(this.journal, null, 2) + '\n'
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
      try {
        fs.unlinkSync(tmp)
      } catch (cleanupError) {
        // 临时文件可能已不存在
      }
      throw new JournalError(
        'journal.save-failed',
        `无法原子保存 journal（${error.message}）；已保留旧 journal，未删除任何已有记录`
      )
    }
    this.exists = true
    return this
  }
}

function publicJournalEntry(entry) {
  if (!entry) return null
  return {
    mode: entry.mode,
    operation: entry.operation,
    status: entry.status,
    pageId: entry.pageId,
    databaseId: entry.databaseId,
    targetHash: entry.targetHash,
    remoteHash: entry.remoteHash,
    managedBlockIds: entry.managedBlockIds,
    batches: entry.batches,
    archivedBlockIds: entry.archivedBlockIds,
    error: entry.error,
    updatedAt: entry.updatedAt
  }
}

module.exports = {
  JOURNAL_VERSION,
  JournalError,
  JournalStore,
  defaultJournalPath,
  mockJournalPath,
  validateJournal,
  publicJournalEntry
}
