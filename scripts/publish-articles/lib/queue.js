'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const VERSION = 1
const HASH = /^[a-f0-9]{64}$/
const TERMINAL = new Set(['needs-reconciliation', 'published'])
const ALLOWED = new Set(['candidate', 'prepared', 'synced', 'publishing', 'published', 'needs-reconciliation', 'blocked', 'pending'])
const { acquireWriteLock, WorkLockError } = require('./work-lock')

// 锁失败统一转成 QueueError：占用、本进程重复获取、初始化失败、别名/根内绑定失败
// 都保留原 code（CLI 的 LOCK_CODES 与 runner 的兜底按 code 判定），文案只对 busy 简化。
const LOCK_MESSAGES = {
  'lock.busy': '队列锁已存在或无法创建',
  'lock.conflict': '本进程已持有该队列锁，拒绝重复获取',
  'lock.init-failed': '队列锁初始化失败，未取得锁'
}

class QueueError extends Error {
  constructor(code, message) { super(message); this.code = code }
}

function assertHashField(entry, field) {
  if (typeof entry[field] !== 'string' || !HASH.test(entry[field])) throw new QueueError('queue.invalid', `队列条目无效: ${field} 必须是 sha256 hex`)
}

// 相对文章目录：只允许单个非空一级目录名（不含分隔符、不是 . / ..）。
function isRelativeDir(value) {
  return typeof value === 'string' && value !== '' &&
    value !== '.' && value !== '..' &&
    !/[\\/]/.test(value) && path.basename(value) === value
}

function validate(data) {
  if (!data || data.version !== VERSION || !data.entries || typeof data.entries !== 'object' || Array.isArray(data.entries)) throw new QueueError('queue.invalid', '队列损坏或版本不支持')
  for (const [id, entry] of Object.entries(data.entries)) {
    if (!entry || typeof entry !== 'object' || entry.sourceId !== id) throw new QueueError('queue.invalid', '队列条目无效: sourceId 缺失或与键不一致')
    if (!ALLOWED.has(entry.stage)) throw new QueueError('queue.invalid', '队列条目无效: stage 非法')
    assertHashField(entry, 'snapshotHash')
    assertHashField(entry, 'contentHash')
    assertHashField(entry, 'assetsHash')
    if (entry.dir !== undefined && !isRelativeDir(entry.dir)) throw new QueueError('queue.invalid', '队列条目无效: dir 必须是相对一级目录名')
    for (const key of Object.keys(entry)) if (/body|token|response|secret|content/i.test(key) && !['contentHash'].includes(key)) throw new QueueError('queue.sensitive', '队列包含禁止字段')
    if (TERMINAL.has(entry.stage) && !entry.databaseId) throw new QueueError('queue.binding-missing', '终态条目绑定缺失')
  }
  return data
}

function atomicWrite(file, data, hooks = {}) {
  const dir = path.dirname(file)
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const temp = path.join(dir, `.${path.basename(file)}.${crypto.randomBytes(12).toString('hex')}.tmp`)
  let fd
  try {
    fd = fs.openSync(temp, 'wx', 0o600)
    fs.writeFileSync(fd, JSON.stringify(data, null, 2))
    fs.fsyncSync(fd)
    fs.closeSync(fd); fd = null
    if (hooks.beforeRename) hooks.beforeRename()
    fs.renameSync(temp, file)
    if (hooks.afterRename) hooks.afterRename()
    try { const dfd = fs.openSync(dir, 'r'); fs.fsyncSync(dfd); fs.closeSync(dfd) } catch (_) { /* directory fsync unsupported on some platforms */ }
  } catch (error) {
    if (fd !== null && fd !== undefined) try { fs.closeSync(fd) } catch (_) {}
    try { fs.unlinkSync(temp) } catch (_) {}
    throw error
  }
}

class QueueStore {
  constructor(file, hooks = {}) { this.file = path.resolve(file); this.hooks = hooks; this.data = { version: VERSION, entries: {} }; this.loaded = false }
  load() {
    if (!fs.existsSync(this.file)) { this.data = { version: VERSION, entries: {} }; this.loaded = true; return this.data }
    try { this.data = validate(JSON.parse(fs.readFileSync(this.file, 'utf8'))) } catch (e) { if (e instanceof QueueError) throw e; throw new QueueError('queue.corrupt', '队列损坏，拒绝重置') }
    this.loaded = true
    return this.data
  }
  get(id) { if (!this.loaded) this.load(); return this.data.entries[id] || null }
  set(entry) { if (!this.loaded) this.load(); this.data.entries[entry.sourceId] = entry; this.save() }
  save() { validate(this.data); atomicWrite(this.file, this.data, this.hooks) }
}

// queue 锁与 state/journal 锁同协议（lib/work-lock.js）：同一物理文件别名或无法安全
// 绑定时抛 QueueError；非 owner 释放返回 false，从不自动清旧锁。
function acquireQueueLock(file, options = {}) {
  try {
    return acquireWriteLock(file, options)
  } catch (error) {
    if (error instanceof WorkLockError) {
      throw new QueueError(error.code, LOCK_MESSAGES[error.code] || error.message)
    }
    throw error
  }
}

module.exports = { VERSION, QueueError, QueueStore, acquireQueueLock, atomicWrite, validate, isRelativeDir, WorkLockError }
