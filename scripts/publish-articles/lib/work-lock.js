'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

/**
 * 工作文件（state / journal / queue）的物理身份锁。
 *
 * CLI 与 auto runner 共用同一路径、同一协议：锁文件是 `<file>.lock`，内容带唯一 nonce，
 * 释放只认本 owner。除词法/realpath 别名外，还按 dev/ino 识别真实文件别名（hardlink、
 * symlink、已存在的祖先目录别名、大小写不同的同一文件），以及「路径尚不存在但祖先
 * 目录是别名」的情况：无法安全绑定唯一物理文件时一律失败关闭，不猜测、不自动清旧锁。
 * 同一进程对同一工作文件再次取锁一律 `lock.conflict`（不继承、不重入）。
 */

// 本进程当前持有的锁（字面路径 → owner nonce）。唯一用途：同一进程再次获取同一物理锁时
// 立即判 `lock.conflict`（例如 CLI 先持 queue 锁、runner 又以同一队列启动），不依赖文件系统
// 在读写之间的可见性。跨进程竞争仍完全由锁文件 create(wx) 决定，此处从不用于「放行」。
const activeLocks = new Map()

class WorkLockError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'WorkLockError'
    this.code = code
  }
}

function normalize(p) {
  return path.resolve(p).toLowerCase()
}

function safeRealpath(target) {
  try {
    const real = fs.realpathSync.native
      ? fs.realpathSync.native(target)
      : fs.realpathSync(target)
    return path.resolve(real)
  } catch (_) {
    return null
  }
}

// 已打开 fd 的物理身份，仅用于确认「磁盘上的锁路径是否仍是本 owner 刚创建的同一个文件」。
function fdIdentity(fd) {
  try {
    const stat = fs.fstatSync(fd, { bigint: true })
    return { dev: stat.dev, ino: stat.ino, nlink: stat.nlink, isFile: stat.isFile(), real: null }
  } catch (_) {
    return null
  }
}

function sameDeviceInode(a, b) {
  return Boolean(a && b && a.isFile && b.isFile && a.dev === b.dev && a.ino === b.ino)
}

function statIdentity(file) {
  try {
    const stat = fs.statSync(file, { bigint: true })
    return {
      dev: stat.dev,
      ino: stat.ino,
      nlink: stat.nlink,
      isFile: stat.isFile(),
      // NTFS 上硬链接共享 inode；同一 inode 只可能通过这些路径访问，realpath 相同。
      real: safeRealpath(file)
    }
  } catch (_) {
    return null
  }
}

// 仅凭 ino 判断别名不可靠（Windows 上 ino 可被不同文件复用，甚至在读写间变化）：
// 真实文件别名 = 同一 ino 且同一 realpath，或硬链接计数 > 1（不同路径的普通文件恒为 1）。
function sameIdentity(a, b) {
  if (!a || !b) return false
  if (a.dev !== b.dev || a.ino !== b.ino) return false
  if (a.real && b.real) return normalize(a.real) === normalize(b.real)
  return a.nlink > 1n || b.nlink > 1n || false
}

function describe(file) {
  return path.resolve(file)
}

// 路径本身不存在时，验证最近的已存在祖先：realpath 必须与词法路径一致（fd 与 realpath
// 同源），否则该祖先是指向别处的目录别名，无法把「未来文件」安全绑到唯一物理位置。
// 已存在的文件也检查硬链接计数：多链接意味着真实文件被别处共享，写它会改到另一条目。
function assertNoAncestorAlias(file) {
  const abs = path.resolve(file)
  if (fs.existsSync(abs)) {
    const stat = statIdentity(abs)
    const real = safeRealpath(abs)
    if (!real || !stat) {
      throw new WorkLockError('work.lock-unsafe', `无法解析工作文件路径: ${describe(abs)}`)
    }
    if (normalize(real) !== normalize(abs)) {
      // symlink / 大小写别名：词法路径与真实文件不是同一个名字，写它会改到另一处登记。
      throw new WorkLockError(
        'work.lock-collision',
        `工作文件路径是真实文件 ${real} 的别名，拒绝使用: ${describe(abs)}`
      )
    }
    if (stat.nlink > 1n) {
      throw new WorkLockError(
        'work.lock-collision',
        `工作文件被多处硬链接共享，无法安全绑定: ${describe(abs)}`
      )
    }
    return
  }
  let cursor = abs
  for (;;) {
    const parent = path.dirname(cursor)
    if (parent === cursor) return
    cursor = parent
    if (!fs.existsSync(cursor)) continue
    const real = safeRealpath(cursor)
    if (!real || normalize(real) !== normalize(cursor)) {
      throw new WorkLockError(
        'work.lock-unsafe',
        `无法安全绑定工作文件（祖先目录是别名或不可解析）: ${describe(file)}`
      )
    }
    return
  }
}

function assertSamePhysicalFile(candidate, canonical, label) {
  // 词法相同就是同一个路径，不是「另一个工作文件 / 另一把锁」：集合校验中必须显式拒绝，
  // 不能因为 normalize 相等就静默放行（典型：queue 的锁路径恰好等于 state 工作文件，
  // 加锁时会把 state 文件写成锁内容，随后 state.save 又覆盖锁）。
  if (normalize(candidate) === normalize(canonical)) {
    throw new WorkLockError(
      'work.lock-collision',
      `工作文件路径与 ${label} 重复（同一路径），拒绝使用: ${describe(candidate)}`
    )
  }
  // 词法不同但落在同一已存在文件（hardlink/symlink/大小写别名）：不是同一个物理锁。
  if (sameIdentity(statIdentity(candidate), statIdentity(canonical))) {
    throw new WorkLockError(
      'work.lock-collision',
      `工作文件路径与 ${label} 是同一物理文件的不同别名，拒绝使用: ${describe(candidate)}`
    )
  }
}

// 采集工作文件的主锁路径。aliases 中的路径若与主锁是同一物理文件则拒绝，而不是静默共用。
function createWorkLock({ file, aliases = [], directions = [] } = {}) {
  if (typeof file !== 'string' || file.trim() === '') {
    throw new WorkLockError('work.path-invalid', '工作文件路径缺失')
  }
  const canonical = path.resolve(file)
  assertNoAncestorAlias(canonical)
  for (const [candidate, label] of aliases.map((p, i) => [p, directions[i] || '工作文件'])) {
    if (typeof candidate !== 'string' || candidate.trim() === '') continue
    assertSamePhysicalFile(path.resolve(candidate), canonical, label)
    assertNoAncestorAlias(path.resolve(candidate))
  }
  const lockPath = `${canonical}.lock`
  if (normalize(lockPath) === normalize(canonical)) {
    throw new WorkLockError('work.lock-collision', `锁路径与工作文件相同: ${describe(file)}`)
  }
  // 工作文件与锁也不能是同一物理文件（例如工作文件本身是某锁的 hardlink）。
  if (sameIdentity(statIdentity(lockPath), statIdentity(canonical))) {
    throw new WorkLockError('work.lock-collision', `锁与工作文件是同一物理文件: ${describe(file)}`)
  }
  return { file: canonical, lockPath }
}

function acquireWriteLock(file, options = {}) {
  const target = createWorkLock({ file, ...options })
  const key = normalize(target.file)
  // 同一进程已持有同一物理工作文件的锁：不再 write/open，直接冲突关闭。绝不「继承」——
  // 继承会让两个入口（CLI 与 runner）以为自己都拥有同一把锁，之后任一方的释放都会在另一方
  // 仍在运行时删掉磁盘锁。
  if (activeLocks.has(key)) {
    throw new WorkLockError(
      'lock.conflict',
      `本进程已持有该工作文件的锁，拒绝重复获取: ${target.lockPath}`
    )
  }
  fs.mkdirSync(path.dirname(target.lockPath), { recursive: true, mode: 0o700 })
  // 创建锁前复核：锁路径的祖先目录不能被换成本地另一处（别名逃逸）。
  assertNoAncestorAlias(target.lockPath)
  const nonce = crypto.randomBytes(24).toString('hex')
  let fd
  let created = false
  let ownIdentity = null
  try {
    fd = fs.openSync(target.lockPath, 'wx', 0o600)
    // 从此刻起锁文件是本 owner 创建的（create 独占，不可能是旧/异主锁）。
    created = true
    // 记下刚创建文件的物理身份：清理前必须同时满足「路径仍是这个文件」且「内容带本
    // nonce」。仅凭「内容为空」认领会误删并发窗口里刚被他人 create、尚未写入 nonce 的锁。
    ownIdentity = fdIdentity(fd)
    fs.writeFileSync(fd, JSON.stringify({ nonce, pid: process.pid }))
    // 内容必须先持久化再算「拿到锁」：fsync/写入失败时若残留锁文件，后续竞争者会被
    // 永久 busy，而本进程其实从未持有锁。
    fs.fsyncSync(fd)
    fs.closeSync(fd)
    fd = null
  } catch (error) {
    if (fd !== undefined && fd !== null) {
      if (!ownIdentity) ownIdentity = fdIdentity(fd)
      try { fs.closeSync(fd) } catch (_) {}
      fd = null
    }
    let retained = false
    if (created) {
      // 清理只在「锁文件仍是本 owner 本次创建的那个物理文件，且内容带本次 nonce」时进行。
      // 空内容不再视为可认领：无法确证归属时保留并提示人工核对，绝不删异主/不明空锁。
      let removable = false
      const pathIdentity = statIdentity(target.lockPath)
      if (sameDeviceInode(pathIdentity, ownIdentity)) {
        try {
          const owner = JSON.parse(fs.readFileSync(target.lockPath, 'utf8'))
          removable = Boolean(owner && owner.nonce === nonce)
        } catch (_) { removable = false }
      }
      if (removable) {
        try { fs.unlinkSync(target.lockPath) } catch (_) { retained = fs.existsSync(target.lockPath) }
      } else {
        retained = Boolean(pathIdentity)
      }
    }
    // 初始化失败并已确认是本次残留 → init-failed 且可立即重试；无法确证时保留锁文件，
    // 明确提示人工核对，绝不自动清旧锁或改状态。
    const code = created ? 'lock.init-failed' : 'lock.busy'
    const retainedNote = retained
      ? `；锁文件无法确证归属，已保留待人工核对: ${target.lockPath}`
      : ''
    throw new WorkLockError(code, created
      ? `写入锁初始化失败（未能持久化 owner），未取得锁: ${target.lockPath}${retainedNote}`
      : `写入锁已存在或无法创建: ${target.lockPath}`)
  }
  // nlink > 1 在获得锁后才有意义：记录仅用于诊断，不再用于重入（重入已统一冲突关闭）。
  const selfStat = statIdentity(target.file)
  activeLocks.set(key, { nonce, lockPath: path.resolve(target.lockPath), shared: Boolean(selfStat && selfStat.nlink > 1n) })
  const handle = () => {
    let owner
    try { owner = JSON.parse(fs.readFileSync(target.lockPath, 'utf8')) } catch (_) { return false }
    if (!owner || owner.nonce !== nonce) return false
    try { fs.unlinkSync(target.lockPath) } catch (_) { return false }
    const record = activeLocks.get(key)
    if (record && record.nonce === nonce) activeLocks.delete(key)
    return true
  }
  // 同时是可直接调用的释放函数，并保留 { release, path } 形状的调用方。
  handle.release = handle
  handle.path = target.lockPath
  return handle
}

/**
 * 校验工作文件不混入待发布扫描根：既不能在根内，也不能与根是同一物理目录。
 * 失败关闭（无法解析根 → 拒绝）。
 */
function assertOutsideRoot(file, root) {
  if (typeof root !== 'string' || root.trim() === '') {
    throw new WorkLockError('root.invalid', '待发布目录缺失')
  }
  const absRoot = path.resolve(root)
  const realRoot = safeRealpath(absRoot)
  if (!realRoot) {
    throw new WorkLockError('root.unresolved', `无法解析待发布目录: ${absRoot}`)
  }
  const absFile = path.resolve(file)
  // 词法路径与（若存在）realpath 都必须落在词法根 / 真实根之外。
  const candidates = [absFile]
  const realFile = safeRealpath(absFile)
  if (realFile) candidates.push(realFile)
  const roots = [absRoot, realRoot]
  for (const candidate of candidates) {
    for (const rootPath of roots) {
      if (isWithin(candidate, rootPath)) {
        throw new WorkLockError(
          'work.path-inside-root',
          `工作文件不能位于待发布扫描根内: ${absFile}`
        )
      }
    }
  }
}

// 按「路径段」逐级比较，而不是按字符串前缀或 path.relative 首段 `..` 判定：
//   - `..private` / `.foo` 在 Windows 上是根目录下真正以点开头的子目录，必须算根内
//     （若用 startsWith('..') 会把 `..private` 误判成「上溯」而放行，绕开扫描根保护）；
//   - `.`、`..` 这类单段特殊目录按误用保守判根内（fail closed，只多拒不放行）；
//   - `root/one/../b.json` 这类 `..` 往返由 path.resolve 先行解析，不在此函数出现；
//   - 大小写不敏感：Windows 上 `C:\Root` 与 `C:\root` 是同一目录。
function isWithin(target, root) {
  const targetParts = path.resolve(target).split(/[\\/]/).filter(Boolean)
  const rootParts = path.resolve(root).split(/[\\/]/).filter(Boolean)
  const same = (a, b) => a.toLowerCase() === b.toLowerCase()
  if (targetParts.length < rootParts.length) return false
  for (let i = 0; i < rootParts.length; i += 1) {
    if (!same(targetParts[i], rootParts[i])) return false
  }
  return true
}

/**
 * 校验一组工作文件两两不冲突：任意两个路径不能是同一物理文件（词法/realpath/硬链接/
 * 大小写别名），任一文件也不能与任一 `<文件>.lock` 是同一物理文件。CLI 与 runner 共用
 * 这一份判定，避免两边各写一套「别名放行」逻辑而漂移。
 */
function assertWorkFilesDisjoint(files) {
  const resolved = files
    .filter(file => typeof file === 'string' && file.trim() !== '')
    .map(file => path.resolve(file))
  const lockPaths = resolved.map(file => `${file}.lock`)
  for (let i = 0; i < resolved.length; i += 1) {
    for (let j = i + 1; j < resolved.length; j += 1) {
      assertSamePhysicalFile(resolved[j], resolved[i], '另一工作文件')
      // 两把锁也不能是同一物理文件：否则第二个工作文件会以为「已被占用」，
      // 或在释放时误删另一个仍在使用的工作文件的锁。
      assertSamePhysicalFile(lockPaths[j], lockPaths[i], '另一把锁')
    }
    for (const lockPath of lockPaths) {
      assertSamePhysicalFile(lockPath, resolved[i], '另一工作文件或其锁')
    }
  }
  return resolved
}

/**
 * 一次性收下一组工作文件的写锁（按给定顺序），全部拿到后调用方才可读取/写入，按逆序释放。
 *
 * 返回可直接调用的释放函数（同时带 `.release`）：只有全部锁的无主释放都成功才返回 true，
 * 任何一把被他人接管（nonce 不符）都会让该把保留给人工核对、整体返回 false。
 * 任一文件取锁失败会按逆序释放本次已取得的部分，再抛出原错误；绝不部分持有。
 */
function acquireWorkLocks(files) {
  const targets = (files || []).filter(file => typeof file === 'string' && file.trim() !== '')
  const acquired = []
  try {
    for (const file of targets) {
      acquired.push({ key: normalize(file), handle: acquireWriteLock(file) })
    }
  } catch (error) {
    for (let i = acquired.length - 1; i >= 0; i -= 1) {
      try { acquired[i].handle() } catch (_) {}
    }
    throw error
  }
  const release = () => {
    let allReleased = true
    for (let i = acquired.length - 1; i >= 0; i -= 1) {
      try {
        if (acquired[i].handle() === false) allReleased = false
      } catch (_) { allReleased = false }
    }
    return allReleased
  }
  release.release = release
  return release
}

module.exports = {
  assertWorkFilesDisjoint,
  WorkLockError,
  acquireWriteLock,
  acquireWorkLocks,
  assertOutsideRoot,
  createWorkLock
}
