'use strict'

/**
 * 自动准备（v4-A）：扫描待发布根目录，做稳定性判定、可注入 AI 标签准备、
 * 缓存校验与文章副本校验，产出可直接交给后续 sync / publish 的 prepared article。
 *
 * 安全边界（见 _project-ai/PIPELINE/running/local-article-auto-v4.md）：
 * - 不读 env、不联网、不创建 Notion client、不启动常驻监听、不写数据库；
 * - 只读用户稿件：不删除、不移动、不覆写 article.md；
 * - 不构造默认真实状态文件，缓存与稳定性状态一律由调用方传入；
 * - 注入 tagger 不等于真实 AI 已接通：报告显式输出 providerConfigured=false、
 *   remoteVerified=false 等边界；
 * - 全部串行：扫描、hash、AI 调用都不使用 Promise.all / 并行池。
 *
 * 模块导出：scanRoot / scanArticle / readBoundFile / decideStability / runAutoPrepare / validateTags / hashText。
 */

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')

const { validateArticle } = require('./article')
const { parseFrontmatter } = require('./frontmatter')
const { parseMarkdown } = require('./markdown')
const { runSeoChecks } = require('./seo')
const { buildPreview } = require('./preview')
const { createDiagnostic } = require('./diagnostics')
const { resolveMetadata } = require('./auto-metadata')

const ARTICLE_FILE = 'article.md'
const ASSETS_DIR = 'assets'
const MAX_TAG_COUNT = 5
const MAX_TAG_CODE_POINTS = 30
const SCHEMA_VERSION = 1

const MAX_AI_INPUT_LENGTH = 100000

/**
 * 已准备但内容/身份/允许标签变化后需要人工复核的状态：
 * 不自动覆盖已准备（可能已发布）的文章，只把变化暴露给用户。
 */
const STATE = {
  UNSTABLE: 'unstable',
  READY: 'ready',
  UNCHANGED: 'unchanged',
  CHANGED_NEEDS_REVIEW: 'changed-needs-review',
  PENDING: 'pending-ai',
  BLOCKED: 'blocked'
}

// 本地「人工身份核对」分类：这是本地的候选↔已登记条目身份关联无法可靠建立（只读核对
// 对象），与远端写结果未知（needs-reconciliation）严格区分，也不得读作普通可重试 blocked。
//   - manual.unbound-identity：存在缺 dir 的旧登记条目，但该候选目录/ID 无法与之可靠关联；
//   - manual.directory-id-changed：目录此前已绑定到另一（或冲突）已登记 ID。

/**
 * 把一个「人工身份核对」候选映射为 boundary.manualIdentityReview 条目。
 * sourceId 可为 null（目录内 ID 读不清或与已登记 ID 冲突）；带明确 reason/message，
 * 机器可区分，不冒充 needs-reconciliation，也不放行重试。
 */
function manualIdentityReview(item) {
  const isUnbound = item.reason === 'directory-id-changed' &&
    Array.isArray(item.diagnostics) &&
    item.diagnostics.some(diag => diag && diag.code === 'auto.legacy-dirless-unbound')
  return {
    sourceId: typeof item.id === 'string' && item.id !== '' ? item.id : null,
    dir: item.dir || null,
    reason: isUnbound ? 'manual.unbound-identity' : 'manual.directory-id-changed',
    message: isUnbound
      ? '存在缺目录的旧登记条目，该候选目录无法与已登记 source ID 可靠关联；需人工核对身份，未自动迁移/放行'
      : '目录此前已绑定到另一/冲突的已登记 source ID；需人工核对身份，未自动迁移/放行'
  }
}

function sha256Hex(data) {
  return crypto.createHash('sha256').update(data).digest('hex')
}

function hashText(value) {
  return sha256Hex(String(value))
}

/**
 * 与 article.js canonicalContent 一致的正文规范化（trim + 去行尾空白 + CRLF→LF），
 * 避免「仅换行符/行尾空格差异」被判成内容变化。
 */
function normalizeBody(body) {
  return String(body)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .trim()
}

function textToHashInput(frontmatter, body) {
  const keys = Object.keys(frontmatter || {}).sort()
  const front = keys
    .map(key => `${key}=${JSON.stringify(frontmatter[key])}`)
    .join('\n')
  return `${front}\n---\n${normalizeBody(body)}`
}

function isInside(baseDir, target) {
  const relative = path.relative(baseDir, target)
  return (
    relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
  )
}

function toPosix(p) {
  return String(p).split(path.sep).join('/')
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function hasOwn(target, key) {
  return Object.prototype.hasOwnProperty.call(target, key)
}

function isSymlinkOrJunction(absPath) {
  try {
    if (fs.lstatSync(absPath).isSymbolicLink()) return true
  } catch (error) {
    // lstat 失败：让后续读取路径决定，不在此处误判。
    return false
  }
  // Windows junction 是目录 reparse point，lstat 不暴露 isJunction：
  // 通过 realpath 解出的真实路径与词法路径不同来识别（同时覆盖 symlink 到别处的目录）。
  let real
  try {
    real = fs.realpathSync.native
      ? fs.realpathSync.native(absPath)
      : fs.realpathSync(absPath)
  } catch (error) {
    // realpath 失败 → 无法验证边界，按逃逸处理（失败关闭）。
    return true
  }
  return path.resolve(real).toLowerCase() !== path.resolve(absPath).toLowerCase()
}

function safeRealpath(target) {
  try {
    const real = fs.realpathSync.native
      ? fs.realpathSync.native(target)
      : fs.realpathSync(target)
    return { ok: true, path: real }
  } catch (error) {
    return { ok: false, error }
  }
}

function identity(target) {
  const stat = fs.lstatSync(target)
  if (stat.isSymbolicLink()) throw new Error('unsafe path')
  const real = safeRealpath(target)
  if (!real.ok || path.resolve(real.path) !== path.resolve(target)) {
    throw new Error('unverifiable path')
  }
  return `${stat.dev}:${stat.ino}:${stat.birthtimeMs}`
}

function verifyRoot(trust) {
  if (identity(trust.root) !== trust.identity) throw new Error('root changed')
}

function verifyTrust(trust, articleDir) {
  verifyRoot(trust)
  if (!isInside(trust.root, articleDir) ||
      path.dirname(articleDir) !== trust.root) throw new Error('unsafe article directory')
  identity(articleDir)
}

/**
 * 把待读文件解析成「词法上位于 articleDir 内」的绝对路径与逐段路径。
 * 先做纯词法校验，拒绝 ..、绝对逃逸与空段；之后的 identity/realpath/fd
 * 身份校验负责拦截 symlink/junction 与读取期间的替换。
 */
function resolveBoundTarget(articleDir, file) {
  if (typeof articleDir !== 'string' || typeof file !== 'string' || file === '') {
    throw new Error('invalid bound path')
  }
  const base = path.resolve(articleDir)
  const absolute = path.resolve(file)
  const relative = path.relative(base, absolute)
  if (relative === '' || path.isAbsolute(relative)) {
    throw new Error('path outside article dir')
  }
  const parts = relative.split(path.sep)
  if (parts.some(part => part === '' || part === '.' || part === '..')) {
    throw new Error('lexical path escape')
  }
  return { base, absolute, parts }
}

function readBoundFile(file, trust, articleDir) {
  const { base, absolute, parts } = resolveBoundTarget(articleDir, file)
  verifyTrust(trust, base)
  let current = base
  for (const part of parts) {
    current = path.join(current, part)
    identity(current)
  }
  const before = fs.lstatSync(absolute)
  if (before.isSymbolicLink() || !before.isFile()) {
    throw new Error('unsafe file')
  }
  const fd = fs.openSync(absolute, 'r')
  try {
    const opened = fs.fstatSync(fd)
    verifyTrust(trust, base)
    identity(absolute)
    if (
      !opened.isFile() ||
      String(opened.dev) !== String(before.dev) ||
      String(opened.ino) !== String(before.ino) ||
      opened.size !== before.size
    ) {
      throw new Error('file changed')
    }
    const bytes = fs.readFileSync(fd)
    const after = fs.fstatSync(fd)
    if (
      !after.isFile() ||
      String(after.dev) !== String(opened.dev) ||
      String(after.ino) !== String(opened.ino) ||
      after.size !== bytes.length
    ) {
      throw new Error('file changed during read')
    }
    return bytes
  } finally {
    fs.closeSync(fd)
  }
}

function safeDiagnostics(items) {
  return (items || []).map(item => ({
    severity: item.severity,
    code: item.code,
    message: `Local validation: ${item.code}`
  }))
}

function diag(severity, code, message, extra = {}) {
  return createDiagnostic({ severity, code, message, ...extra })
}

function hasErrors(diagnostics) {
  return (diagnostics || []).some(item => item.severity === 'error')
}

/* ------------------------------------------------------------------ */
/* 根目录与单篇目录扫描（只读）                                        */
/* ------------------------------------------------------------------ */

/**
 * 列出 root 下的一级子目录（逐项 lstat，不跟随 symlink/junction）。
 * @param {string} root
 * @returns {{ root: string, candidates: Array<{ name: string, absolute: string, hasArticle: boolean }>, diagnostics: object[] }}
 */
function scanRoot(root) {
  const diagnostics = []
  if (typeof root !== 'string' || root.trim() === '') {
    return {
      root: null,
      candidates: [],
      diagnostics: [
        diag('error', 'auto.root-missing', '必须显式提供 -root 待发布目录')
      ]
    }
  }
  const absRoot = path.resolve(root)
  const realRoot = safeRealpath(absRoot)
  if (!realRoot.ok) {
    const reason =
      (realRoot.error && (realRoot.error.code || realRoot.error.message)) ||
      '未知错误'
    return {
      root: absRoot,
      candidates: [],
      diagnostics: [
        diag(
          'error',
          'auto.root-unverifiable',
          `无法解析待发布目录（realpath 失败）: ${absRoot}（${reason}）`
        )
      ]
    }
  }
  try {
    const trust = { root: absRoot, identity: identity(absRoot) }
    const candidates = enumerateBoundRoot(trust, diagnostics, true).candidates
    return { root: trust.root, trust, candidates, diagnostics }
  } catch (error) {
    return {
      root: realRoot.path,
      trust: { root: absRoot, identity: null },
      candidates: [],
      diagnostics: [
        diag(
          'error',
          'auto.root-unreadable',
          `无法读取待发布目录: ${realRoot.path}（${error.code || error.message}）`
        )
      ]
    }
  }
}

function enumerateBoundRoot(trust, diagnostics, returnCandidates = false) {
  verifyRoot(trust)
  const entries = fs.readdirSync(trust.root, { withFileTypes: true })
  verifyRoot(trust)
  const candidates = []
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue
    const absolute = path.join(trust.root, entry.name)
    // Dirent 对 Windows junction 报告 isDirectory=false / isSymbolicLink=true，
    // 因此必须先于「不是目录就跳过」的判断检查逃逸。
    if (isSymlinkOrJunction(absolute)) {
      diagnostics.push(
        diag(
          'error',
          'auto.dir-symlink-skipped',
          `跳过符号链接/junction 子目录（不允许路径逃逸）: ${entry.name}`,
          { file: entry.name }
        )
      )
      continue
    }
    const articlePath = path.join(absolute, ARTICLE_FILE)
    let hasArticle = false
    try {
      const stat = fs.lstatSync(articlePath)
      hasArticle = stat.isFile() || stat.isSymbolicLink()
    } catch (error) {
      if (error.code !== 'ENOENT') {
        diagnostics.push(diag('error', 'auto.article-probe-failed', 'Cannot inspect article path'))
      }
    }
    candidates.push({ name: entry.name, absolute, hasArticle })
  }
  candidates.sort((a, b) => a.name.localeCompare(b.name))

  return returnCandidates ? { candidates, trust, root: trust.root, diagnostics } : candidates
}

/**
 * 收集 assets 目录下的内容 hash（串行逐文件）。任何文件无法验证边界
 * （symlink 逃逸 / realpath 失败）都返回失败，而不是跳过。
 */
function collectAssets(articleDir, trust) {
  const assetsDir = path.join(articleDir, ASSETS_DIR)
  let stat
  try {
    stat = fs.lstatSync(assetsDir)
  } catch (error) {
    if (error && error.code === 'ENOENT') {
      return { ok: true, files: [], aggregate: sha256Hex('') }
    }
    return { ok: false, code: 'auto.assets-unreadable', error }
  }
  if (stat.isSymbolicLink()) {
    return { ok: false, code: 'auto.assets-outside', error: null }
  }
  if (!stat.isDirectory()) {
    return { ok: false, code: 'auto.assets-not-dir', error: null }
  }

  const realDir = safeRealpath(assetsDir)
  const realArticleDir = safeRealpath(articleDir)
  if (!realDir.ok || !realArticleDir.ok) {
    return { ok: false, code: 'auto.assets-unverifiable', error: null }
  }
  if (!isInside(realArticleDir.path, realDir.path)) {
    return { ok: false, code: 'auto.assets-unverifiable', error: null }
  }

  const files = []
  const walk = dir => {
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch (error) {
      return { ok: false, code: 'auto.assets-unreadable', error }
    }
    entries.sort((a, b) => a.name.localeCompare(b.name))
    for (const entry of entries) {
      const abs = path.join(dir, entry.name)
      const rel = toPosix(path.relative(realDir.path, abs))
      if (entry.isSymbolicLink()) {
        return { ok: false, code: 'auto.assets-symlink', error: null }
      }
      if (entry.isDirectory()) {
        const nested = walk(abs)
        if (!nested.ok) return nested
        continue
      }
      if (!entry.isFile()) continue
      const real = safeRealpath(abs)
      if (!real.ok) {
        return { ok: false, code: 'auto.assets-unverifiable', error: null }
      }
      if (!isInside(realDir.path, real.path)) {
        return { ok: false, code: 'auto.assets-outside', error: null }
      }
      let bytes
      try {
        bytes = readBoundFile(abs, trust, articleDir)
      } catch (error) {
        return { ok: false, code: 'auto.assets-unreadable', error }
      }
      files.push({ path: rel, bytes: bytes.length, sha256: sha256Hex(bytes) })
    }
    return { ok: true }
  }

  const walked = walk(realDir.path)
  if (!walked.ok) return walked

  files.sort((a, b) => a.path.localeCompare(b.path))
  const aggregate = sha256Hex(
    files.map(file => `${file.path}\0${file.sha256}\0${file.bytes}`).join('\n')
  )
  return { ok: true, files, aggregate }
}

/**
 * 扫描单篇文章目录：解析 frontmatter、计算正文/资源/合成 hash。
 * 返回 kind: 'ok' | 'blocked'，blocked 时 diagnostics 说明原因。
 *
 * @param {{ dirName: string, articleDir: string }} target
 */
function scanArticle({ dirName, articleDir, trust = null }) {
  trust = trust || { root: path.dirname(articleDir), identity: identity(path.dirname(articleDir)) }
  verifyTrust(trust, articleDir)
  const result = {
    kind: 'ok',
    dirName,
    articleDir,
    articleFile: path.join(articleDir, ARTICLE_FILE),
    frontmatter: null,
    body: '',
    bodyStartLine: 1,
    contentHash: null,
    assetsHash: null,
    articleSourceHash: null,
    assets: [],
    snapshotHash: null,
    cover: null,
    diagnostics: [],
    trust
  }

  const realDir = safeRealpath(articleDir)
  if (!realDir.ok) {
    const reason =
      (realDir.error && (realDir.error.code || realDir.error.message)) ||
      '未知错误'
    result.kind = 'blocked'
    result.diagnostics.push(
      diag(
        'error',
        'auto.article-realpath-unverifiable',
        `无法解析文章目录（realpath 失败）: ${dirName}（${reason}）`,
        { file: ARTICLE_FILE }
      )
    )
    return result
  }
  const articleFile = path.join(realDir.path, ARTICLE_FILE)
  const realFile = safeRealpath(articleFile)
  if (!realFile.ok) {
    result.kind = 'blocked'
    result.diagnostics.push(
      diag(
        'error',
        'auto.article-missing',
        `无法读取 ${ARTICLE_FILE}（不存在或 realpath 失败）: ${dirName}`,
        { file: ARTICLE_FILE }
      )
    )
    return result
  }
  if (!isInside(realDir.path, realFile.path)) {
    result.kind = 'blocked'
    result.diagnostics.push(
      diag(
        'error',
        'auto.article-symlink-outside',
        `${ARTICLE_FILE} 通过符号链接指向文章目录之外: ${dirName}`,
        { file: ARTICLE_FILE }
      )
    )
    return result
  }

  // 复用既有解析器：只读取 + 严格 front matter 解析，不写回、不改动文件。
  // sourceBytes 是本次解析的唯一来源：同一份原始字节既用于解析，也进入快照 hash，
  // 避免「规范化 hash 相同但原始字节已变」被复用。
  const sourceBytes = readBoundFile(articleFile, trust, articleDir)
  const articleSourceHash = sha256Hex(sourceBytes)
  const source = sourceBytes.toString('utf8')
  const parsed = parseFrontmatter(source)
  const loaded = {
    articleDir, articleFile, file: ARTICLE_FILE, frontmatter: parsed.data,
    fieldLines: parsed.fieldLines || {}, body: parsed.body,
    bodyStartLine: parsed.bodyStartLine, diagnostics: []
  }
  const eligible = loaded.frontmatter.tags == null ||
    (Array.isArray(loaded.frontmatter.tags) && loaded.frontmatter.tags.length === 0)
  // 缺失/空 slug 允许由稳定 id 生成，先注入占位值让本地 schema 校验通过；
  // 错误类型（数组/数字等）不注入，仍按既有校验阻断。summary 本来就不在必填硬校验里。
  const slugEligible = loaded.frontmatter.slug == null ||
    (typeof loaded.frontmatter.slug === 'string' &&
      loaded.frontmatter.slug.trim() === '')
  const local = validateArticle({ ...loaded,
    frontmatter: {
      ...loaded.frontmatter,
      ...(eligible ? { tags: ['Pending'] } : {}),
      ...(slugEligible ? { slug: 'pending-generated-slug' } : {})
    },
    diagnostics: []
  })
  result.diagnostics.push(...local.diagnostics)
  result.cover = local.cover || null
  result.articleDir = realDir.path
  result.articleFile = realFile.path
  result.fieldLines = loaded.fieldLines
  if (!loaded.frontmatter) {
    result.kind = 'blocked'
    result.diagnostics.push(
      ...(loaded.diagnostics.length > 0
        ? loaded.diagnostics
        : [
            diag(
              'error',
              'auto.parse-failed',
              `无法解析 front matter: ${dirName}`,
              { file: ARTICLE_FILE }
            )
          ])
    )
    return result
  }
  const scraped = {
    frontmatter: loaded.frontmatter,
    body: loaded.body,
    bodyStartLine: loaded.bodyStartLine
  }
  result.frontmatter = scraped.frontmatter
  result.body = scraped.body
  result.bodyStartLine = scraped.bodyStartLine

  const assets = collectAssets(realDir.path, trust)
  if (!assets.ok) {
    result.kind = 'blocked'
    result.assetsHash = null
    result.diagnostics.push(
      diag(
        'error',
        assets.code,
        `无法稳定读取 assets（${dirName}）：${
          (assets.error && (assets.error.code || assets.error.message)) ||
          '文件边界无法验证'
        }`,
        { file: 'assets' }
      )
    )
    return result
  }

  if (hasErrors(result.diagnostics)) result.kind = 'blocked'
  result.pathIdentity = [identity(articleDir), identity(articleFile),
    fs.existsSync(path.join(articleDir, ASSETS_DIR)) ? identity(path.join(articleDir, ASSETS_DIR)) : '',
    ...assets.files.map(file => identity(path.join(articleDir, ASSETS_DIR, file.path)))].join('|')

  // 与 article.js contentHash 同一规范化方式，保持一致。
  result.contentHash = hashText(
    textToHashInput(scraped.frontmatter, scraped.body)
  )
  result.assetsHash = assets.aggregate
  result.articleSourceHash = articleSourceHash
  result.assets = assets.files
  // snapshotHash 绑定原始 article.md 字节、规范化内容与 assets 原始字节。
  // contentHash 继续用于队列/缓存去重；原始字节变化即使规范化 hash 相同也不能复用。
  result.snapshotHash = sha256Hex(
    `${SCHEMA_VERSION}\n${result.contentHash}\n${result.assetsHash}\n${articleSourceHash}`
  )
  return result
}

/* ------------------------------------------------------------------ */
/* 稳定队列判定                                                        */
/* ------------------------------------------------------------------ */

/**
 * 比较上一次扫描快照与本次快照，决定稳定性状态。
 * @param {object} args
 * @param {object} args.pending 上次缓存的 pending 记录
 * @param {object} args.current 本次扫描结果（kind 必须为 ok）
 */
function decideStability({ pending, current, existing = null }) {
  const hasPending =
    pending &&
    isPlainObject(pending) &&
    typeof pending.pendingHash === 'string' &&
    typeof pending.contentHash === 'string' &&
    typeof pending.assetsHash === 'string'

  if (!hasPending) {
    // 没有 pending 基线时，用已成功准备的缓存条目判断：hash 完全一致
    // 说明自那次成功准备以来内容/资源没变，视为稳定（后续会走 unchanged）。
    const hasExisting =
      existing &&
      isPlainObject(existing) &&
      existing.status === 'ready' &&
      typeof existing.contentHash === 'string' &&
      typeof existing.assetsHash === 'string'
    if (hasExisting) {
      if (
        existing.contentHash === current.contentHash &&
        existing.assetsHash === current.assetsHash &&
        existing.snapshotHash === current.snapshotHash
      ) {
        return { stable: true, reason: 'existing-cache-match' }
      }
      return { stable: false, reason: 'existing-cache-changed', reset: true }
    }
    return { stable: false, reason: 'no-prior-scan' }
  }

  const contentChanged = pending.contentHash !== current.contentHash
  const assetsChanged = pending.assetsHash !== current.assetsHash
  const snapshotChanged = pending.pendingHash !== current.snapshotHash

  if (contentChanged || assetsChanged || snapshotChanged) {
    // 内容/资源发生变化：重置基线，等待再次扫描确认稳定。
    const reasons = []
    if (contentChanged) reasons.push('content-changed')
    if (assetsChanged) reasons.push('assets-changed')
    if (snapshotChanged && !contentChanged && !assetsChanged) reasons.push('snapshot-changed')
    return { stable: false, reason: reasons.join('+'), reset: true }
  }

  return { stable: true, reason: 'hash-equal' }
}

/* ------------------------------------------------------------------ */
/* 标签校验                                                            */
/* ------------------------------------------------------------------ */

const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060\ufeff]/
const URL_RE = /(?:[a-z][a-z0-9+.-]*:\/\/|www\.)/i
const MARKDOWN_RE = /[`*_#[\]<>{}|~!]/
const HTML_RE = /<\/?[a-z][^>]*>/i

function describeInvalidTag(tag) {
  if (typeof tag !== 'string') return '类型不是字符串'
  if (tag.trim() === '') return '为空'
  if (tag !== tag.trim()) return '首尾包含空白'
  // eslint-disable-next-line no-control-regex
  if (CONTROL_RE.test(tag)) return '包含控制字符或零宽字符'
  if (HTML_RE.test(tag)) return '包含 HTML'
  if (URL_RE.test(tag)) return '包含 URL'
  if (MARKDOWN_RE.test(tag)) return '包含 markdown 语法字符'
  if (tag.includes('/') || tag.includes('\\')) return '包含路径分隔符'
  if (/[()"'=;:!?$%^&]/.test(tag)) return '包含不接受的标点'
  if ([...tag].length > MAX_TAG_CODE_POINTS) {
    return `超过 ${MAX_TAG_CODE_POINTS} 个码点`
  }
  return null
}

/**
 * 严格校验一组标签并规范化：1–5 个、唯一、非空纯文本、长度限制、无 markdown/HTML/URL/控制字符。
 * @returns {{ ok: boolean, tags?: string[], diagnostics: object[] }}
 */
function validateTags(input, { source = 'article', allowedTags = null } = {}) {
  const diagnostics = []
  if (!Array.isArray(input)) {
    diagnostics.push(
      diag(
        'error',
        'tags.not-array',
        `tags 必须是数组（来自 ${source}），收到: ${typeof input}`
      )
    )
    return { ok: false, diagnostics }
  }
  if (input.length < 1 || input.length > MAX_TAG_COUNT) {
    diagnostics.push(
      diag(
        'error',
        'tags.count',
        `tags 数量必须是 1–${MAX_TAG_COUNT}（来自 ${source}），收到 ${input.length}`
      )
    )
    return { ok: false, diagnostics }
  }

  if (Reflect.ownKeys(input).some(key => key !== 'length' &&
    (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= input.length))) {
    return { ok: false, diagnostics: [diag('error', 'tags.unknown-field', 'Unexpected tag array field')] }
  }
  const seen = new Set()
  const normalized = []
  for (const tag of input) {
    const problem = describeInvalidTag(tag)
    if (problem) {
      diagnostics.push(
        diag(
          'error',
          'tags.invalid-item',
          `非法标签（来自 ${source}）: ${problem}`
        )
      )
      continue
    }
    if (seen.has(tag)) {
      diagnostics.push(
        diag(
          'error',
          'tags.duplicate',
          `重复标签（来自 ${source}）: [redacted]`
        )
      )
      continue
    }
    seen.add(tag)
    normalized.push(tag)
  }

  if (diagnostics.length > 0) {
    return { ok: false, diagnostics }
  }

  if (allowedTags !== null && allowedTags !== undefined) {
    if (!Array.isArray(allowedTags)) {
      diagnostics.push(
        diag('error', 'tags.allowed-invalid', 'allowedTags 必须是字符串数组')
      )
      return { ok: false, diagnostics }
    }
    for (const tag of normalized) {
      if (!allowedTags.includes(tag)) {
        diagnostics.push(
          diag(
            'error',
            'tags.not-allowed',
            `标签 [redacted] 不在远端 allowedTags 中（不自动新增 schema 选项）`
          )
        )
      }
    }
    if (diagnostics.length > 0) return { ok: false, diagnostics }
  }

  return { ok: true, tags: normalized, diagnostics }
}

/* ------------------------------------------------------------------ */
/* 缓存                                                                */
/* ------------------------------------------------------------------ */

function fingerprintIdentity(taggerIdentity) {
  if (typeof taggerIdentity === 'string' && taggerIdentity.trim() !== '') {
    return taggerIdentity.trim()
  }
  return null
}

function fingerprintAllowedTags(allowedTags) {
  if (allowedTags === null || allowedTags === undefined) return null
  const list = Array.isArray(allowedTags) ? [...allowedTags] : null
  if (!list) return null
  return hashText(list.join('\0'))
}

/* ------------------------------------------------------------------ */
/* 准备单篇                                                            */
/* ------------------------------------------------------------------ */

function applyMetadata(frontmatter, metadata) {
  if (!metadata) return { ...frontmatter }
  const effective = { ...frontmatter }
  // 只把「生成」的字段并入有效 front matter；手填值本来就原样在 frontmatter 中，
  // 不 trim、不纠正类型/非法值，一切交给既有本地校验继续阻断。
  if (metadata.slugSource === 'generated' && metadata.slug) {
    effective.slug = metadata.slug
  }
  if (metadata.summarySource === 'generated' && metadata.summary) {
    effective.summary = metadata.summary
  }
  return effective
}

function metadataSourcesOf(metadata) {
  return {
    slug: metadata.slugSource || null,
    summary: metadata.summarySource || null
  }
}

function buildArticleCopy({ scan, tags, metadata }) {
  const frontmatter = applyMetadata(scan.frontmatter, metadata)
  if (tags !== undefined) frontmatter.tags = tags
  const body = scan.body
  return {
    frontmatter,
    body,
    bodyStartLine: scan.bodyStartLine,
    // tags 与生成的 slug/summary 参与 contentHash，并随副本一起进入本地/markdown/SEO 校验。
    contentHash: hashText(textToHashInput(frontmatter, body))
  }
}

function runCopyValidation(copy, articleDir) {
  const articleView = {
    articleDir,
    frontmatter: copy.frontmatter,
    fieldLines: {},
    body: copy.body,
    bodyStartLine: copy.bodyStartLine
  }
  const parsed = parseMarkdown(copy.body, {
    bodyStartLine: copy.bodyStartLine
  })
  const local = validateArticle({ ...articleView, file: ARTICLE_FILE, diagnostics: [] })
  const diagnostics = [...local.diagnostics, ...parsed.diagnostics]
  let seo
  try {
    seo = runSeoChecks(articleView, parsed, { file: ARTICLE_FILE })
  } catch (error) {
    seo = [
      diag(
        'error',
        'auto.seo-failed',
        `SEO 校验异常: ${error.code || error.message}`
      )
    ]
  }
  diagnostics.push(...seo)
  return {
    parsed,
    cover: local.cover || null,
    diagnostics,
    valid: !hasDiagnosticsErrors(diagnostics)
  }
}

function hasDiagnosticsErrors(diagnostics) {
  return (diagnostics || []).some(item => item.severity === 'error')
}

function describeUrl(preview) {
  if (!preview) return { url: null, urlStatus: 'unresolved', unresolved: [] }
  return {
    url: preview.url,
    urlStatus: preview.status === 'resolved' ? 'resolved' : 'unresolved',
    unresolved: preview.unresolved || []
  }
}

/**
 * 从当前快照重建副本，并独立校验顶层/内部元数据投影。内部 front matter
 * 持久化有效摘要；公共报告不含摘录。历史人工值可缺新证明，生成值不可缺。
 */
function cachedMetadataIssue(existing, metadata, scan = null, tags = null) {
  const prepared = isPlainObject(existing.prepared) ? existing.prepared : null
  const cachedFm = prepared && isPlainObject(prepared.frontmatter)
    ? prepared.frontmatter
    : null
  const owns = (value, key) => Object.prototype.hasOwnProperty.call(value, key)

  if (scan && Array.isArray(tags)) {
    const rebuilt = buildArticleCopy({ scan, tags, metadata })
    if (!prepared || !cachedFm ||
        existing.copyContentHash !== rebuilt.contentHash ||
        prepared.contentHash !== rebuilt.contentHash || prepared.hash !== rebuilt.contentHash ||
        cachedFm.slug !== rebuilt.frontmatter.slug || cachedFm.summary !== rebuilt.frontmatter.summary ||
        JSON.stringify(existing.tags) !== JSON.stringify(tags) ||
        JSON.stringify(prepared.tags) !== JSON.stringify(tags) ||
        JSON.stringify(cachedFm.tags) !== JSON.stringify(tags)) return 'cache-incomplete'
  }

  for (const projection of [existing, prepared]) {
    if (!projection) return 'metadata-changed'
    for (const [key, expected] of [
      ['metadataSources', metadataSourcesOf(metadata)],
      ['metadataAlgorithm', metadata.algorithm]
    ]) {
      if (owns(projection, key) && !isPlainObject(projection[key])) return 'metadata-changed'
      for (const field of ['slug', 'summary']) {
        const recorded = projection[key]
        const generated = metadata[`${field}Source`] === 'generated'
        if ((generated || recorded && owns(recorded, field)) &&
            (!recorded || recorded[field] !== expected[field])) return 'metadata-changed'
      }
    }
    if ((metadata.summarySource === 'generated' || owns(projection, 'summaryHash')) &&
        projection.summaryHash !== metadata.summaryHash) return 'metadata-changed'
    if (owns(projection, 'slug') && projection.slug !== metadata.slug) return 'metadata-changed'
  }
  if (metadata.slugSource === 'generated' && (!cachedFm || cachedFm.slug !== metadata.slug)) {
    return 'metadata-changed'
  }
  return null
}

/**
 * 准备单篇文章（不直接扫描 root）。仅当调用方明确传入 stable=true 才会调用 tagger。
 *
 * @param {object} args
 * @param {object} args.scan scanArticle() 的结果
 * @param {boolean} args.stable 两次扫描 hash 一致
 * @param {object} args.pending 上次 pending 记录
 * @param {object} args.cache 缓存对象（由调用方传入，可能为空/缺项）
 * @param {Function} [args.tagger] async tagger({title, body, allowedTags})
 * @param {string} [args.taggerIdentity] 注入 tagger 的身份（缓存键的一部分）
 * @param {string[]} [args.allowedTags] 远端允许的标签，可选
 * @param {object} [args.previewOptions] buildPreview 的参数（siteUrl 等）
 */
function snapshotMatches(scan) {
  try {
    const current = scanArticle({ dirName: scan.dirName, articleDir: scan.articleDir, trust: scan.trust })
    return current.kind === 'ok' && current.snapshotHash === scan.snapshotHash &&
      current.pathIdentity === scan.pathIdentity
  } catch (error) { return false }
}

function rejectSnapshot(report) {
  report.status = STATE.BLOCKED
  report.reason = 'snapshot-changed-or-unverifiable'
  report.prepared = null
  report.cacheUpdate = null
  report.diagnostics.push(diag('error', 'auto.snapshot-invalid', 'Snapshot changed or unverifiable'))
  return report
}

async function prepareArticle({
  scan,
  stable,
  pending,
  cache,
  tagger,
  taggerIdentity,
  allowedTags = null,
  previewOptions = {},
  retry = false
}) {
  const report = {
    id: scan.frontmatter && scan.frontmatter.id,
    dir: scan.dirName,
    status: STATE.UNSTABLE,
    reason: null,
    contentHash: scan.contentHash,
    assetsHash: scan.assetsHash,
    snapshotHash: scan.snapshotHash,
    tags: null,
    tagsSource: null,
    // 公共报告只暴露 slug 与来源，不暴露摘要文本（摘录属正文内容）。
    slug: null,
    slugSource: null,
    summarySource: null,
    url: null,
    urlStatus: 'unresolved',
    unresolved: [],
    diagnostics: [],
    prepared: null,
    cacheUpdate: null,
    aiCalled: false,
    moved: false
  }

  // 缺失元数据计划：纯本地、确定性、可重算。未稳定前不把生成值并入有效 front matter，
  // 也不据此产出预期 URL；稳定后才与 tags 一起进入副本、URL、校验与缓存。
  const metadata = resolveMetadata({
    frontmatter: scan.frontmatter || {},
    body: scan.body,
    hashText
  })

  const preview = buildPreview(
    {
      frontmatter: stable
        ? applyMetadata(scan.frontmatter, metadata)
        : scan.frontmatter,
      body: scan.body
    },
    previewOptions
  )
  const urlInfo = describeUrl(preview)
  report.url = urlInfo.url
  report.urlStatus = urlInfo.urlStatus
  report.unresolved = urlInfo.unresolved

  // 1) 稳定性：未稳定不调用 AI、不推进缓存到 ready。
  if (!stable) {
    report.status = STATE.UNSTABLE
    report.reason = pending && pending.reason ? pending.reason : 'not-stable'
    report.cacheUpdate = {
      type: 'pending',
      entry: {
        dir: scan.dirName,
        contentHash: scan.contentHash,
        assetsHash: scan.assetsHash,
        pendingHash: scan.snapshotHash,
        scannedAt: new Date().toISOString()
      }
    }
    return report
  }

  const metadataDiagnostics = [...metadata.diagnostics]
  const metadataSources = metadataSourcesOf(metadata)
  // 未生成摘要已有 summary-unavailable；其余情况校验将用于副本的有效值。
  if (metadata.summarySource !== 'missing' &&
      (typeof metadata.summary !== 'string' || metadata.summary.trim() === '')) {
    metadataDiagnostics.push(diag('error', 'metadata.summary-invalid', 'summary 必须是非空字符串'))
  }
  if (typeof scan.body !== 'string' || scan.body.trim() === '') {
    metadataDiagnostics.push(diag('error', 'metadata.body-empty', '正文不能为空'))
  }
  report.slug = metadata.slug
  report.slugSource = metadata.slugSource
  report.summarySource = metadata.summarySource
  if (hasDiagnosticsErrors(metadataDiagnostics)) {
    // 缺 id 或无可摘录正文：无法安全补字段，脱敏阻断，不编造。仍登记 pending 基线，
    // 修正后重新扫描可再次准备。
    report.status = STATE.BLOCKED
    report.reason = 'metadata-unavailable'
    report.diagnostics.push(...metadataDiagnostics)
    report.cacheUpdate = {
      type: 'pending',
      entry: {
        dir: scan.dirName,
        contentHash: scan.contentHash,
        assetsHash: scan.assetsHash,
        pendingHash: scan.snapshotHash,
        scannedAt: new Date().toISOString()
      }
    }
    return report
  }

  // 2) 已有文章（有成功缓存）再次扫描：同 hash 不重复 AI；有变更则需人工复核。
  const existingCacheSource =
    cache && isPlainObject(cache.articles) ? cache.articles : null
  const existing =
    existingCacheSource && report.id
      ? existingCacheSource[report.id]
      : null

  if (
    existing && isPlainObject(existing) &&
    isPlainObject(existing.metadataSources) &&
    Object.keys(metadataSources).some(field =>
      Object.prototype.hasOwnProperty.call(existing.metadataSources, field) &&
      existing.metadataSources[field] !== metadataSources[field])
  ) {
    report.status = STATE.CHANGED_NEEDS_REVIEW
    report.reason = 'metadata-changed'
    report.previous = {
      contentHash: existing.contentHash,
      assetsHash: existing.assetsHash,
      tags: existing.tags || null,
      url: existing.url || null
    }
    report.cacheUpdate = null
    return report
  }

  if (existing && isPlainObject(existing)) {
    const sameHash =
      existing.contentHash === scan.contentHash &&
      existing.assetsHash === scan.assetsHash &&
      existing.snapshotHash === scan.snapshotHash
    const sameIdentity =
      fingerprintIdentity(existing.taggerIdentity) ===
      fingerprintIdentity(taggerIdentity)
    const sameAllowed =
      existing.allowedTagsFingerprint ===
      fingerprintAllowedTags(allowedTags)

    if (sameHash && sameIdentity && sameAllowed && existing.status === 'ready') {
      if (!snapshotMatches(scan)) return rejectSnapshot(report)
      const manualTags = scan.frontmatter && scan.frontmatter.tags
      const hasManualTags = Array.isArray(manualTags) && manualTags.length > 0
      const validated = validateTags(hasManualTags ? manualTags : existing.tags, { source: 'article', allowedTags })
      const metadataIssue = !validated.ok ? 'cache-incomplete' : cachedMetadataIssue(existing, metadata, scan, validated.tags)
      if (metadataIssue) {
        report.status = STATE.CHANGED_NEEDS_REVIEW
        report.reason = metadataIssue
        report.previous = {
          contentHash: existing.contentHash,
          assetsHash: existing.assetsHash,
          tags: existing.tags || null,
          slug: existing.prepared && existing.prepared.slug
            ? existing.prepared.slug
            : null,
          url: existing.url || null
        }
        report.cacheUpdate = null
        return report
      }
      // 缓存命中也必须用「本次」预览重新确认 URL：previewOptions 变化/缺失时
      // 不能复用旧 URL 继续 unchanged（否则站点配置变化会被静默吞掉）。
      const currentUrlOk =
        report.urlStatus === 'resolved' &&
        typeof report.url === 'string' &&
        existing.urlStatus === 'resolved' &&
        report.url === existing.url
      if (!currentUrlOk) {
        report.status = STATE.CHANGED_NEEDS_REVIEW
        report.reason = 'url-changed'
        report.previous = {
          contentHash: existing.contentHash,
          assetsHash: existing.assetsHash,
          tags: existing.tags || null,
          url: existing.url || null
        }
        report.cacheUpdate = null
        return report
      }
      // prepared 必须仍带完整结构化 cover，否则无法交给 sync/publish 做媒体阻断。
      const cachedCover = existing.prepared && existing.prepared.cover
      const coverMatches =
        cachedCover &&
        scan.cover &&
        cachedCover.path === scan.cover.path &&
        path.resolve(cachedCover.absolutePath) === path.resolve(scan.cover.absolutePath) &&
        cachedCover.bytes === scan.cover.bytes
      if (!coverMatches) {
        report.status = STATE.CHANGED_NEEDS_REVIEW
        report.reason = 'cache-incomplete'
        report.previous = {
          contentHash: existing.contentHash,
          assetsHash: existing.assetsHash,
          tags: existing.tags || null
        }
        report.cacheUpdate = null
        return report
      }
      // 该来源上一轮写操作被确定性阻断（queue stage=blocked），调用方要求重试：
      // 复用缓存里已验证的 tags/prepared 重新走副本校验并产出 READY，让同一轮
      // 能再次 sync/publish，同时不重复调用 AI、不改动缓存语义。
      if (retry && Array.isArray(existing.tags) && existing.tags.length > 0) {
        return finalizePrepared({
          report,
          scan,
          tags: validated.tags,
          tagsSource: hasManualTags ? 'article' : existing.tagsSource || 'article',
          metadata,
          taggerIdentity,
          allowedTags
        })
      }

      report.status = STATE.UNCHANGED
      report.reason = 'cache-hit'
      report.tags = existing.tags || null
      report.tagsSource = existing.tagsSource || null
      report.prepared = existing.prepared || null
      // 使用本次预览结果，已验证与缓存 URL 完全一致。
      return report
    }

    // 已有成功项，但输入/身份/allowedTags 变化：不自动覆盖，标人工复核。
    const reasons = []
    if (!sameHash) reasons.push('content-or-assets-changed')
    if (!sameIdentity) reasons.push('tagger-identity-changed')
    if (!sameAllowed) reasons.push('allowed-tags-changed')
    report.status = STATE.CHANGED_NEEDS_REVIEW
    report.reason = reasons.join('+') || 'cache-invalid'
    report.previous = {
      contentHash: existing.contentHash,
      assetsHash: existing.assetsHash,
      tags: existing.tags || null
    }
    report.cacheUpdate = null
    return report
  }

  // 3) 处理 tags：非空原样保留，空才生成。
  const data = scan.frontmatter || {}
  const hasTags =
    Array.isArray(data.tags) && data.tags.length > 0

  let tags
  let tagsSource
  if (hasTags) {
    const validated = validateTags(data.tags, { source: 'article', allowedTags })
    if (!validated.ok) {
      report.status = STATE.BLOCKED
      report.reason = 'manual-tags-invalid'
      report.diagnostics.push(...validated.diagnostics)
      report.cacheUpdate = {
        type: 'pending',
        entry: {
          dir: scan.dirName,
          contentHash: scan.contentHash,
          assetsHash: scan.assetsHash,
          pendingHash: scan.snapshotHash,
          scannedAt: new Date().toISOString()
        }
      }
      return report
    }
    tags = validated.tags
    tagsSource = 'article'
  } else {
    if (typeof tagger !== 'function') {
      // 无法生成：保留未完成，不同步、不发布、不编造。
      report.status = STATE.PENDING
      report.reason = 'no-tagger-configured'
      report.diagnostics.push(
        diag(
          'info',
          'auto.tagger-missing',
          '未注入 tagger，tags 为空且不会生成；保留未完成，不编造标签'
        )
      )
      report.cacheUpdate = {
        type: 'pending',
        entry: {
          dir: scan.dirName,
          contentHash: scan.contentHash,
          assetsHash: scan.assetsHash,
          pendingHash: scan.snapshotHash,
          scannedAt: new Date().toISOString()
        }
      }
      return report
    }

    const title = typeof data.title === 'string' ? data.title : ''
    if (title.length + scan.body.length + JSON.stringify(allowedTags).length > MAX_AI_INPUT_LENGTH) {
      report.status = STATE.BLOCKED
      report.reason = 'ai-input-too-long'
      report.diagnostics.push(diag('error', 'auto.ai-input-too-long', 'AI input exceeds limit'))
      return report
    }
    let generated
    try {
      if (typeof tagger !== 'function') {
        throw new Error('tagger missing')
      }
      // 记录「本次真实调用了 tagger」，用于边界报告与缓存复用区分。
      report.aiCalled = true
      generated = await tagger({
        title,
        body: scan.body,
        allowedTags: Array.isArray(allowedTags) ? [...allowedTags] : null
      })
    } catch (error) {
      report.status = STATE.PENDING
      report.reason = 'tagger-failed'
      report.diagnostics.push(
        diag(
          'error',
          'auto.tagger-failed',
          'AI 标签生成失败，保留未完成'
        )
      )
      report.cacheUpdate = {
        type: 'pending',
        entry: {
          dir: scan.dirName,
          contentHash: scan.contentHash,
          assetsHash: scan.assetsHash,
          pendingHash: scan.snapshotHash,
          scannedAt: new Date().toISOString()
        }
      }
      return report
    }

    const validated = validateTags(generated, {
      source: 'tagger',
      allowedTags: Array.isArray(allowedTags) ? allowedTags : null
    })
    if (!validated.ok) {
      report.status = STATE.PENDING
      report.reason = 'tagger-invalid-output'
      report.diagnostics.push(...validated.diagnostics)
      report.cacheUpdate = {
        type: 'pending',
        entry: {
          dir: scan.dirName,
          contentHash: scan.contentHash,
          assetsHash: scan.assetsHash,
          pendingHash: scan.snapshotHash,
          scannedAt: new Date().toISOString()
        }
      }
      return report
    }
    tags = validated.tags
    tagsSource = 'tagger'
  }

  return finalizePrepared({
    report,
    scan,
    tags,
    tagsSource,
    metadata,
    taggerIdentity,
    allowedTags
  })
}

/**
 * 用已确定的 tags 产出 READY 的 prepared 与缓存更新。正常准备与 blocked 重试
 * 共用同一实现，保证两条路径的副本校验与产物完全一致。
 */
function finalizePrepared({
  report,
  scan,
  tags,
  tagsSource,
  metadata,
  taggerIdentity,
  allowedTags
}) {
  const data = scan.frontmatter || {}
  const metadataSources = metadataSourcesOf(metadata)

  report.tags = tags
  report.tagsSource = tagsSource

  // 4) 用带 tags 与生成元数据的副本重跑本地/markdown/SEO 校验。
  const copy = buildArticleCopy({ scan, tags, metadata })
  const validation = runCopyValidation(copy, scan.articleDir)
  report.diagnostics.push(...validation.diagnostics)

  const urlOk = report.urlStatus === 'resolved' && typeof report.url === 'string'
  if (!urlOk) {
    for (const reason of report.unresolved) {
      report.diagnostics.push(
        diag('error', 'auto.url-unresolved', `无法解析文章 URL: ${String(reason)}`)
      )
    }
  }

  if (!validation.valid || !urlOk) {
    report.status = STATE.BLOCKED
    report.reason = !validation.valid ? 'copy-invalid' : 'url-unresolved'
    report.cacheUpdate = {
      type: 'pending',
      entry: {
        dir: scan.dirName,
        contentHash: scan.contentHash,
        assetsHash: scan.assetsHash,
        pendingHash: scan.snapshotHash,
        scannedAt: new Date().toISOString()
      }
    }
    return report
  }

  if (!snapshotMatches(scan)) return rejectSnapshot(report)

  // 5) 产出 prepared article，供后续 sync / publish 共用。
  report.status = STATE.READY
  report.reason = 'stable-and-valid'
  const prepared = {
    hash: copy.contentHash,
    articleFile: scan.articleFile,
    file: ARTICLE_FILE,
    fieldLines: scan.fieldLines,
    diagnostics: validation.diagnostics,
    id: data.id,
    dirName: scan.dirName,
    articleDir: scan.articleDir,
    frontmatter: copy.frontmatter,
    body: copy.body,
    bodyStartLine: copy.bodyStartLine,
    contentHash: copy.contentHash,
    assetsHash: scan.assetsHash,
    assets: scan.assets,
    // 与 loadArticle()/validateArticle() 输出同形的结构化封面；
    // sync/publish 的 media 计划据此在无 resolver 时阻断，不能只保留 frontmatter 字符串。
    cover: validation.cover || scan.cover || null,
    sourceHash: scan.articleSourceHash,
    url: report.url,
    urlStatus: report.urlStatus,
    slug: copy.frontmatter.slug,
    category: data.category,
    tags,
    tagsSource,
    metadataSources,
    metadataAlgorithm: metadata.algorithm,
    summaryHash: metadata.summaryHash
  }
  report.prepared = prepared

  const cachedEntry = {
    id: data.id,
    dir: scan.dirName,
    status: 'ready',
    contentHash: scan.contentHash,
    assetsHash: scan.assetsHash,
    snapshotHash: scan.snapshotHash,
    copyContentHash: copy.contentHash,
    tags,
    tagsSource,
    metadataSources,
    metadataAlgorithm: metadata.algorithm,
    summaryHash: metadata.summaryHash,
    taggerIdentity: fingerprintIdentity(taggerIdentity),
    allowedTagsFingerprint: fingerprintAllowedTags(allowedTags),
    url: report.url,
    urlStatus: report.urlStatus,
    // 该 ready 缓存对应的相对文章目录（一级子目录名）。目录 → 已登记 ID 的持久
    // 绑定在 queue 丢失时也据此重建；旧缓存没有此字段，视为无目录关联。
    dir: scan.dirName,
    prepared: {
      id: prepared.id,
      dirName: prepared.dirName,
      frontmatter: {
        ...prepared.frontmatter
      },
      hash: prepared.hash,
      contentHash: prepared.contentHash,
      assetsHash: prepared.assetsHash,
      cover: prepared.cover ? { ...prepared.cover } : null,
      sourceHash: prepared.sourceHash,
      url: prepared.url,
      urlStatus: prepared.urlStatus,
      tags: prepared.tags,
      tagsSource: prepared.tagsSource,
      metadataSources: prepared.metadataSources,
      metadataAlgorithm: prepared.metadataAlgorithm,
      summaryHash: prepared.summaryHash
    },
    preparedAt: new Date().toISOString()
  }
  report.cacheUpdate = { type: 'ready', entry: cachedEntry }
  return report
}

/* ------------------------------------------------------------------ */
/* 一次扫描入口                                                        */
/* ------------------------------------------------------------------ */

function publicBoundary({ tagger, allowedTags }) {
  return {
    providerConfigured: false,
    taggerInjected: typeof tagger === 'function',
    remoteVerified: false,
    modelCalled: false,
    // 下面两项在每次真正调用后由 runAutoPrepare 汇总覆盖。
    taggerCalls: 0,
    networkUsed: false,
    allowedTagsProvided: Array.isArray(allowedTags)
  }
}

function publicTagsFor(preparedReport) {
  if (
    preparedReport.status === STATE.READY ||
    preparedReport.status === STATE.UNCHANGED
  ) {
    return preparedReport.tags || null
  }
  // 非成功项只允许保留用户手填 tags；tagger 生成值不得作为可信结果公开。
  if (preparedReport.tagsSource === 'article') {
    return preparedReport.tags || null
  }
  return null
}

function blockDuplicateReport(report, id, dirs) {
  report.status = STATE.BLOCKED
  report.reason = 'duplicate-source-id'
  report.prepared = null
  report.cacheUpdate = null
  report.tags = null
  report.tagsSource = null
  report.slug = null
  report.slugSource = null
  report.summarySource = null
  report.url = null
  report.urlStatus = 'unresolved'
  report.diagnostics = (report.diagnostics || []).filter(
    item => item.code !== 'auto.duplicate-source-id'
  )
  report.diagnostics.push(
    diag(
      'error',
      'auto.duplicate-source-id',
      `source id "${String(id)}" 在多个目录出现（${dirs.join(' / ')}），全部失败关闭`,
      { file: ARTICLE_FILE }
    )
  )
  return report
}

function blockDuplicateSlug(report, slug, dirs) {
  report.status = STATE.BLOCKED
  report.reason = 'duplicate-slug'
  report.prepared = null
  report.cacheUpdate = null
  report.tags = null
  report.tagsSource = null
  report.slug = null
  report.slugSource = null
  report.summarySource = null
  report.url = null
  report.urlStatus = 'unresolved'
  report.diagnostics = (report.diagnostics || []).filter(
    item => item.code !== 'auto.duplicate-slug'
  )
  report.diagnostics.push(
    diag(
      'error',
      'auto.duplicate-slug',
      `slug 冲突（${dirs.join(' / ')}），全部失败关闭`,
      { file: ARTICLE_FILE }
    )
  )
  return report
}

// 身份判定独立于重复冲突 reason：目录已有耐久绑定但与当前候选 ID 不符，或存在 legacy
// 缺 dir 旧登记且候选目录无法与当前 ID 可靠关联，都视为身份无法确认。返回 null 表示
// 身份可继续（重复冲突另行处理），否则返回失败关闭的 code/message。已登记 same-id 由
// readOnlyIds 只读处理，legacy 保护不得把它误拦。
function directoryIdentityRejection({ id, dir, boundDirs, readOnlyIds, requireDirBindingActive }) {
  const hasBinding = hasOwn(boundDirs, dir)
  const boundId = hasBinding ? boundDirs[dir] : null
  if (hasBinding && (typeof boundId !== 'string' || boundId === '' || id !== boundId)) {
    return {
      code: 'auto.directory-source-id-changed',
      message: `目录此前已绑定到 source id "${String(boundId)}"，当前候选不是该 ID，失败关闭（需人工核对，不自动迁移）`
    }
  }
  if (typeof id === 'string' && readOnlyIds.has(id)) return null
  if (requireDirBindingActive) {
    const reliablyBound = typeof boundId === 'string' && boundId !== '' && id === boundId
    if (!reliablyBound) {
      return {
        code: 'auto.legacy-dirless-unbound',
        message: `存在缺目录的旧登记条目，目录 "${dir}" 无法与已登记 source ID 可靠关联，失败关闭（需人工核对，不自动迁移）`
      }
    }
  }
  return null
}

// 身份无法确认的失败关闭项：显式 identityRejected 标记独立于 reason，供冲突 sweep 与
// runner 复用；绝不据此新增 dir 绑定、调用 tagger 或产出可写 prepared。
function pushIdentityRejectedArticle({ report, candidate, id, scanResult, rejection }) {
  const item = {
    id: typeof id === 'string' ? id : null,
    dir: candidate.name,
    status: STATE.BLOCKED,
    reason: 'directory-id-changed',
    contentHash: scanResult.contentHash,
    assetsHash: scanResult.assetsHash,
    url: null,
    urlStatus: 'unresolved',
    tags: null,
    slug: null,
    slugSource: null,
    summarySource: null,
    diagnostics: [diag('error', rejection.code, rejection.message, { file: ARTICLE_FILE })]
  }
  Object.defineProperty(item, 'identityRejected', { value: true })
  report.summary.blocked += 1
  report.articles.push(item)
}

function recountSummary(report) {
  const summary = report.summary
  summary.ready = 0
  summary.unstable = 0
  summary.unchanged = 0
  summary.changedNeedsReview = 0
  summary.pending = 0
  summary.blocked = 0
  for (const item of report.articles) bumpSummary(summary, item.status)
  summary.survived = summary.ready + summary.unchanged
}

/**
 * 最终复扫才出现的冲突目录只作为冲突证据登记，不进入本轮 tagger/准备。
 * 仍按同一受控 scanArticle 读取当前磁盘；读不成有效稿件的不伪造报告项。
 */
function appendConflictOnlyArticle({ report, candidate, trust, reason, key, dirs, identityRejectionFor }) {
  let source
  try {
    source = scanArticle({
      dirName: candidate.name,
      articleDir: candidate.absolute,
      trust
    })
  } catch (error) {
    return false
  }
  if (source.kind !== 'ok') return false
  report.summary.scanned += 1
  // 身份无法确认优先于重复冲突证据：该目录仍失败关闭，且绝不进入 tagger/缓存/绑定。
  const rejection = typeof identityRejectionFor === 'function'
    ? identityRejectionFor(candidate.name, source.frontmatter && source.frontmatter.id)
    : null
  if (rejection) {
    pushIdentityRejectedArticle({
      report,
      candidate,
      id: source.frontmatter && source.frontmatter.id,
      scanResult: source,
      rejection
    })
    return true
  }
  const isId = reason === 'duplicate-source-id'
  const code = isId ? 'auto.duplicate-source-id' : 'auto.duplicate-slug'
  const message = isId
    ? `source id "${String(key)}" 在多个目录出现（${dirs.join(' / ')}），全部失败关闭`
    : `slug 冲突（${dirs.join(' / ')}），全部失败关闭`
  report.articles.push({
    id: source.frontmatter && source.frontmatter.id,
    dir: candidate.name,
    status: STATE.BLOCKED,
    reason,
    contentHash: source.contentHash,
    assetsHash: source.assetsHash,
    tags: null,
    tagsSource: null,
    slug: null,
    slugSource: null,
    summarySource: null,
    url: null,
    urlStatus: 'unresolved',
    diagnostics: [diag('error', code, message, { file: ARTICLE_FILE })]
  })
  Object.defineProperty(report.articles[report.articles.length - 1], 'conflictOnly', { value: true })
  return true
}

/**
 * 最终重复 ID / slug 扫描：调用 tagger 期间别的候选可能被改成相同 source id 或 slug。
 * ready/unchanged 相关的 prepared 与成功缓存必须撤销，所有冲突项失败关闭。
 */
function applyFinalDuplicateSweep({
  report,
  candidates,
  trust,
  readyCacheEntries,
  preparedSlugs,
  preparedDirsBySlug,
  reportSlugs,
  nextPending,
  identityRejectionFor
}) {
  const conflicts = collectDuplicateKeys(candidates, trust)
  for (const [slug, dirs] of preparedDirsBySlug) {
    const allDirs = conflicts.slugs.get(slug) || []
    for (const dir of dirs) if (!allDirs.includes(dir)) allDirs.push(dir)
    for (const candidate of candidates) {
      if (!candidate.hasArticle || allDirs.includes(candidate.name)) continue
      try {
        const source = scanArticle({ dirName: candidate.name, articleDir: candidate.absolute, trust })
        if (source.kind !== 'ok') continue
        const metadata = resolveMetadata({ frontmatter: source.frontmatter || {}, body: source.body, hashText })
        if (metadata.slug === slug) allDirs.push(candidate.name)
      } catch (error) { /* invalid candidate is isolated */ }
    }
    if (allDirs.length > 1) conflicts.slugs.set(slug, allDirs)
  }
  const currentSlugs = new Map()
  for (const candidate of candidates) {
    if (!candidate.hasArticle) continue
    try {
      const source = scanArticle({ dirName: candidate.name, articleDir: candidate.absolute, trust })
      if (source.kind !== 'ok') continue
      const metadata = resolveMetadata({ frontmatter: source.frontmatter || {}, body: source.body, hashText })
      if (!metadata.slug) continue
      const dirs = currentSlugs.get(metadata.slug) || []
      dirs.push(candidate.name)
      currentSlugs.set(metadata.slug, dirs)
    } catch (error) { /* invalid candidate is isolated */ }
  }
  for (const [id, entry] of preparedSlugs) {
    const dirs = currentSlugs.get(entry.slug) || []
    for (const candidate of candidates) {
      if (candidate.name === entry.dir || !candidate.hasArticle) continue
      try {
        const source = scanArticle({ dirName: candidate.name, articleDir: candidate.absolute, trust })
        if (source.kind !== 'ok') continue
        const metadata = resolveMetadata({ frontmatter: source.frontmatter || {}, body: source.body, hashText })
        if (metadata.slug === entry.slug && !dirs.includes(candidate.name)) dirs.push(candidate.name)
      } catch (error) { /* invalid candidate is isolated */ }
    }
    if (!dirs.includes(entry.dir)) dirs.push(entry.dir)
    currentSlugs.set(entry.slug, dirs)
  }
  for (const [slug, dirs] of currentSlugs) {
    if (dirs.length > 1) conflicts.slugs.set(slug, dirs)
  }
  for (const diagnostic of report.diagnostics) {
    if (diagnostic.code === 'auto.root-unreadable' || diagnostic.code === 'auto.root-unverifiable') {
      for (const item of report.articles) {
        if (item.status === STATE.READY || item.status === STATE.UNCHANGED) {
          item.status = STATE.BLOCKED
          item.reason = 'snapshot-changed-or-unverifiable'
          item.prepared = null
          item.cacheUpdate = null
        }
      }
      if (report.preparedArticles) delete report.preparedArticles
      readyCacheEntries.clear()
      return conflicts
    }
  }
  const duplicateIds = conflicts.ids
  const duplicateSlugs = conflicts.slugs
  if (duplicateIds.size > 0) {
    if (report.preparedArticles) {
      report.preparedArticles = report.preparedArticles.filter(
        prepared => !(prepared.id && duplicateIds.has(prepared.id))
      )
    }
    for (const item of report.articles) {
      if (typeof item.id !== 'string' || !duplicateIds.has(item.id)) continue
      // 身份已失败关闭的项不因重复冲突改写 reason，避免把只读核对变成可绑定证据。
      if (item.identityRejected === true) continue
      const dirs = duplicateIds.get(item.id)
      if (item.status !== STATE.BLOCKED || item.reason !== 'duplicate-source-id') {
        blockDuplicateReport(item, item.id, dirs)
      }
      readyCacheEntries.delete(item.id)
    }
  }
  if (duplicateSlugs.size > 0) {
    for (const [slug, dirs] of duplicateSlugs) {
      for (const dir of dirs) {
        const article = report.articles.find(item => item.dir === dir)
        if (article) {
          const effective = reportSlugs.get(article.id) || article.slug
          if (effective === slug && article.reason !== 'snapshot-changed-or-unverifiable' && article.identityRejected !== true) {
            blockDuplicateSlug(article, slug, dirs)
          }
        }
      }
    }
    if (report.preparedArticles) {
      report.preparedArticles = report.preparedArticles.filter(
        prepared => !(typeof prepared.slug === 'string' && duplicateSlugs.has(prepared.slug))
      )
      if (report.preparedArticles.length === 0) delete report.preparedArticles
    }
    for (const item of report.articles) {
      const preparedSlug = preparedSlugs.get(item.id)
      const effectiveSlug = preparedSlug ? preparedSlug.slug : (reportSlugs.get(item.id) || item.slug)
      const reportedSlug = item.slug || reportSlugs.get(item.id)
      const conflictSlug = typeof effectiveSlug === 'string' && duplicateSlugs.has(effectiveSlug)
        ? effectiveSlug
        : reportedSlug
      if (typeof conflictSlug !== 'string' || !duplicateSlugs.has(conflictSlug)) continue
      if (item.identityRejected === true) continue
      const dirs = duplicateSlugs.get(conflictSlug)
      if (item.reason !== 'snapshot-changed-or-unverifiable') {
        blockDuplicateSlug(item, conflictSlug, dirs)
      }
      if (typeof item.id === 'string') readyCacheEntries.delete(item.id)
      if (preparedSlug) {
        for (const cacheId of dirs) {
          const candidate = candidates.find(value => value.name === cacheId)
          if (!candidate) continue
          try {
            const source = scanArticle({ dirName: candidate.name, articleDir: candidate.absolute, trust })
            const sourceId = source.frontmatter && source.frontmatter.id
            if (typeof sourceId === 'string') readyCacheEntries.delete(sourceId)
          } catch (error) { /* malformed source was already blocked */ }
        }
      }
    }
  }
  // 复扫期间新出现的目录不在本轮初始 report.articles 中；按最终冲突身份补登
  // conflictOnly 证据项，仍不调用 tagger、不产出 prepared/cache。
  const reportedDirs = new Set(report.articles.map(item => item.dir))
  for (const [id, dirs] of duplicateIds) {
    for (const dirName of dirs) {
      if (reportedDirs.has(dirName)) continue
      const candidate = candidates.find(item => item.name === dirName)
      if (!candidate) continue
      if (appendConflictOnlyArticle({
        report,
        candidate,
        trust,
        reason: 'duplicate-source-id',
        key: id,
        dirs,
        identityRejectionFor
      })) {
        reportedDirs.add(dirName)
      }
    }
  }
  for (const [slug, dirs] of duplicateSlugs) {
    for (const dirName of dirs) {
      if (reportedDirs.has(dirName)) continue
      const candidate = candidates.find(item => item.name === dirName)
      if (!candidate) continue
      if (appendConflictOnlyArticle({
        report,
        candidate,
        trust,
        reason: 'duplicate-slug',
        key: slug,
        dirs,
        identityRejectionFor
      })) {
        reportedDirs.add(dirName)
      }
    }
  }
  if (report.preparedArticles && report.preparedArticles.length === 0) {
    delete report.preparedArticles
  }
  // 本轮失败关闭但不是「重复冲突」的目录（例如目录已绑定到别的 ID）：不得把该新 ID
  // 写进 ready 缓存，也不得让本轮的 pending 基线覆盖既有值。
  for (const item of report.articles) {
    if (item.reason !== 'directory-id-changed') continue
    // 只保证本目录不新写 pending 基线即可（不调用 tagger、不产出 prepared）；
    // 删除 readyCacheEntries 里本轮可能为该 ID 新建的 ready，但既存 historical ready 缓存
    // 仍保留（nextCache.articles 已先拷贝进来，delete 只影响新增项）。
    if (typeof item.id === 'string') readyCacheEntries.delete(item.id)
    if (item.dir) delete nextPending[`dir:${item.dir}`]
  }
  return conflicts
}

/**
 * 串行扫描 root 下的一级子目录，逐篇准备；单项失败只 block 该项，其余继续。
 *
 * @param {object} args
 * @param {string} args.root 显式待发布根目录
 * @param {object} [args.cache] 调用方持有的缓存对象；不传则视为空缓存，绝不写默认文件
 * @param {Function} [args.tagger] async ({title, body, allowedTags}) => string[]
 * @param {string} [args.taggerIdentity]
 * @param {string[]} [args.allowedTags]
 * @param {object} [args.previewOptions] 传给 buildPreview（siteUrl / postUrlPrefix ...）
 * @param {Function} [args.onCache] 可选回调接收下一版缓存对象（由调用方决定持久化）
 */
async function runAutoPrepare({
  root,
  cache = null,
  tagger = null,
  taggerIdentity = null,
  allowedTags = null,
  previewOptions = {},
  onCache = null,
  invalidateSources = null,
  readOnlySourceIds = null,
  directorySourceIds = null,
  requireDirBinding = null
} = {}) {
  const startedAt = new Date().toISOString()
  const scan = scanRoot(root)
  const boundary = publicBoundary({ tagger, allowedTags })
  const report = {
    version: SCHEMA_VERSION,
    root: scan.root,
    scannedAt: startedAt,
    boundary,
    summary: {
      scanned: 0,
      ready: 0,
      unstable: 0,
      unchanged: 0,
      changedNeedsReview: 0,
      pending: 0,
      blocked: 0,
      survived: 0
    },
    articles: [],
    skipped: [],
    diagnostics: [...scan.diagnostics]
  }

  const nextPending =
    cache && isPlainObject(cache.pending) ? { ...cache.pending } : {}

  // 仅对调用方明确标记可重试的来源强制重新产出 READY；其余（含终态/正常项）
  // 保持既有 unchanged / changed-needs-review 语义。
  const retryIds =
    Array.isArray(invalidateSources) && invalidateSources.length > 0
      ? new Set(invalidateSources)
      : null
  const readOnlyIds = new Set(Array.isArray(readOnlySourceIds) ? readOnlySourceIds : [])
  // 目录 → 已登记 source ID 的持久关联。某目录此前绑定到 I，而现在候选的 ID 不是 I
  // （改 ID、缺 id 或读不清），该目录一律失败关闭：不调用 tagger、不写 pending/ready
  // 缓存、不产出可写 prepared。只针对「该目录本身」，新目录 / 同目录同 ID 正常放行。
  const boundDirs =
    directorySourceIds && isPlainObject(directorySourceIds)
      ? directorySourceIds
      : {}
  // legacy 缺 dir 的强保护（用户 2026-12-01 批准）：当调用方检测到 state/journal 存在缺 dir
  // 的旧登记条目并传入 requireDirBinding，则任何「候选目录 ↔ 已登记 ID 无法建立可靠关联」
  // 的候选都必须失败关闭。可靠关联仅指 boundDirs 中该目录已绑定到当前候选 ID（来自
  // queue/cache 的耐久目录关联）；候选 ID 属于已登记 ID 的由 readOnlyIds 只读放行，不算
  // 「无法关联」。其余候选不调用 tagger、不写 pending/ready 缓存、不产出可写 prepared。
  // 只要调用方给了 requireDirBinding 就必须执行本保护（缺省 / 非数组也不放行，方向是失败关闭）。
  const requireDirBindingActive = requireDirBinding != null && typeof requireDirBinding === 'object'

  const readyCacheEntries = new Map()
  const preparedSlugs = new Map()
  const preparedDirsBySlug = new Map()
  const reportSlugs = new Map()
  const initialConflicts = collectDuplicateKeys(scan.candidates, scan.trust)
  const duplicateIds = initialConflicts.ids
  const duplicateSlugs = initialConflicts.slugs

  for (const candidate of scan.candidates) {
    if (!candidate.hasArticle) {
      report.skipped.push({
        dir: candidate.name,
        reason: 'missing-article-md'
      })
      continue
    }
    report.summary.scanned += 1

    let scanResult
    try {
      scanResult = scanArticle({
        dirName: candidate.name,
        articleDir: candidate.absolute,
        trust: scan.trust
      })
    } catch (error) {
      scanResult = {
        kind: 'blocked',
        dirName: candidate.name,
        articleDir: candidate.absolute,
        frontmatter: null,
        contentHash: null,
        assetsHash: null,
        snapshotHash: null,
        diagnostics: [
          diag(
            'error',
            'auto.scan-failed',
            `扫描异常: ${error.code || error.message}`
          )
        ]
      }
    }

    if (scanResult.kind !== 'ok') {
      report.summary.blocked += 1
      report.articles.push({
        id: scanResult.frontmatter ? scanResult.frontmatter.id : null,
        dir: candidate.name,
        status: STATE.BLOCKED,
        reason: 'scan-blocked',
        contentHash: null,
        assetsHash: null,
        url: null,
        urlStatus: 'unresolved',
        tags: null,
        diagnostics: scanResult.diagnostics
      })
      continue
    }

    const id = scanResult.frontmatter && scanResult.frontmatter.id
    const sourceSlug = scanResult.frontmatter && scanResult.frontmatter.slug
    // 身份判定独立于重复冲突 reason：先确认目录↔已登记 ID 关联，再谈 slug/id 冲突。
    // 身份无法确认时直接失败关闭，绝不先落成普通重复冲突证据——否则 runner 会据其带 dir
    // 的 blocked 条目新增持久绑定，冲突解除后把身份不明的候选当成可信来源放行发布。
    const identityRejection = directoryIdentityRejection({
      id,
      dir: candidate.name,
      boundDirs,
      readOnlyIds,
      requireDirBindingActive
    })
    if (identityRejection) {
      pushIdentityRejectedArticle({ report, candidate, id, scanResult, rejection: identityRejection })
      continue
    }
    if (typeof id === 'string' && id.trim() !== '') {
      const dirsWithId = duplicateIds.get(id)
      if (dirsWithId) {
        // 重复 source ID：同 id 的所有目录都失败关闭，不猜哪一篇有效。
        report.summary.blocked += 1
        report.articles.push({
          id,
          dir: candidate.name,
          status: STATE.BLOCKED,
          reason: 'duplicate-source-id',
          contentHash: scanResult.contentHash,
          assetsHash: scanResult.assetsHash,
          url: null,
          urlStatus: 'unresolved',
          tags: null,
          slug: null,
          slugSource: null,
          summarySource: null,
          diagnostics: [
            diag(
              'error',
              'auto.duplicate-source-id',
              `source id "${String(id)}" 在多个目录出现（${dirsWithId.join(
                ' / '
              )}），全部失败关闭`,
              { file: ARTICLE_FILE }
            )
          ]
        })
        continue
      }
    }
    if (
      typeof sourceSlug === 'string' &&
      sourceSlug.trim() !== '' &&
      duplicateSlugs.has(sourceSlug)
    ) {
      report.summary.blocked += 1
      report.articles.push({
        id,
        dir: candidate.name,
        status: STATE.BLOCKED,
        reason: 'duplicate-slug',
        contentHash: scanResult.contentHash,
        assetsHash: scanResult.assetsHash,
        url: null,
        urlStatus: 'unresolved',
        tags: null,
        slug: null,
        slugSource: null,
        summarySource: null,
        diagnostics: [
          diag(
            'error',
            'auto.duplicate-slug',
            `slug 冲突（${duplicateSlugs.get(sourceSlug).join(' / ')}），全部失败关闭`,
            { file: ARTICLE_FILE }
          )
        ]
      })
      continue
    }
    // 已登记 source 在重复 ID/slug 检查之后立即只读略过，保留冲突证明；不触碰
    // pending/cache，不调用 tagger，也不生成可写 prepared 内容。
    if (typeof id === 'string' && readOnlyIds.has(id)) {
      report.summary.unchanged += 1
      report.articles.push({
        id,
        dir: candidate.name,
        status: STATE.UNCHANGED,
        reason: 'registered-read-only',
        contentHash: scanResult.contentHash,
        assetsHash: scanResult.assetsHash,
        url: null,
        urlStatus: 'unresolved',
        tags: null,
        diagnostics: []
      })
      continue
    }
    const pendingKey = `dir:${candidate.name}`
    const pendingEntry = nextPending[pendingKey] || null
    const existingEntryForStability =
      cache && isPlainObject(cache.articles) && typeof id === 'string'
        ? cache.articles[id]
        : null
    const stability = decideStability({
      pending: pendingEntry,
      current: scanResult,
      // 已成功准备（status=ready）且内容/资源 hash 与本次一致的缓存条目，
      // 本身就是「上次扫描内容相同」的证据——调用方即使只持久化了 nextCache
      // （成功后会清掉 pending 基线），也不应退回第一次扫描的 unstable。
      existing: existingEntryForStability
    })

    // 保留 await 前的拟写身份；即使副本校验先拒绝快照，最终扫描仍需追踪旧 slug。
    if (stability.stable) {
      const metadata = resolveMetadata({ frontmatter: scanResult.frontmatter, body: scanResult.body, hashText })
      preparedSlugs.set(id, { initialSourceId: id, slug: metadata.slug, dir: candidate.name })
    }

    let preparedReport
    try {
      preparedReport = await prepareArticle({
        scan: scanResult,
        stable: stability.stable,
        pending: pendingEntry
          ? { ...pendingEntry, reason: stability.reason }
          : { reason: stability.reason },
        cache: cache || null,
        tagger,
        taggerIdentity,
        allowedTags,
        previewOptions,
        metadataSources: metadataSourcesOf(
          resolveMetadata({ frontmatter: scanResult.frontmatter, body: scanResult.body, hashText })
        ),
        retry:
          Boolean(retryIds) && typeof id === 'string' && retryIds.has(id)
      })
    } catch (error) {
      // 未预期异常：单项 blocked，不吞错误为成功。
      preparedReport = {
        id,
        dir: candidate.name,
        status: STATE.BLOCKED,
        reason: 'prepare-failed',
        contentHash: scanResult.contentHash,
        assetsHash: scanResult.assetsHash,
        url: null,
        urlStatus: 'unresolved',
        tags: null,
        diagnostics: [
          diag(
            'error',
            'auto.prepare-failed',
            `准备过程异常: ${error.code || error.message}`
          )
        ],
        cacheUpdate: null
      }
    }

    // tagger await 期间别的候选可能被改成相同 source id 或 slug。任何 ready/unchanged
    // 输出前按当前磁盘重扫全部候选；发现冲突立即把本项失败关闭。
    if (
      preparedReport.status === STATE.READY ||
      preparedReport.status === STATE.UNCHANGED
    ) {
      const conflictsNow = collectDuplicateKeys(
        scan.candidates,
        scan.trust
      )
      if (
        typeof preparedReport.id === 'string' &&
        preparedReport.id.trim() !== ''
      ) {
        const dirs = conflictsNow.ids.get(preparedReport.id)
        if (dirs) {
          preparedReport = blockDuplicateReport(
            preparedReport,
            preparedReport.id,
            dirs
          )
        }
      }
      if (
        typeof preparedReport.slug === 'string' &&
        preparedReport.slug.trim() !== ''
      ) {
        const dirs = conflictsNow.slugs.get(preparedReport.slug)
        if (dirs) {
          preparedReport = blockDuplicateSlug(
            preparedReport,
            preparedReport.slug,
            dirs
          )
        }
      }
    }

    // 只有本次真正调用过 AI 才计入边界（缓存复用的 tags 不算新调用）。
    if (preparedReport.aiCalled === true) {
      boundary.taggerCalls += 1
    }

    // 更新 pending 基线（按目录名；不缓存正文）：
    // - 成功（ready/unchanged）后清掉基线；
    // - 其余情况都记录当前 hash 作为下一次稳定性比较的基线。
    if (
      preparedReport.status === STATE.READY ||
      preparedReport.status === STATE.UNCHANGED
    ) {
      delete nextPending[`dir:${candidate.name}`]
    } else {
      nextPending[`dir:${candidate.name}`] = {
        dir: candidate.name,
        contentHash: scanResult.contentHash,
        assetsHash: scanResult.assetsHash,
        pendingHash: scanResult.snapshotHash,
        scannedAt: new Date().toISOString()
      }
    }

    bumpSummary(report.summary, preparedReport.status)
    const reportId = preparedReport.id || id
    if (preparedReport.slug) reportSlugs.set(reportId, preparedReport.slug)
    report.articles.push({
      id: reportId,
      dir: candidate.name,
      status: preparedReport.status,
      reason: preparedReport.reason || null,
      contentHash: preparedReport.contentHash,
      assetsHash: preparedReport.assetsHash,
      tags: publicTagsFor(preparedReport),
      tagsSource:
        publicTagsFor(preparedReport) === null
          ? null
          : preparedReport.tagsSource || null,
      slug:
        preparedReport.status === STATE.READY ||
        preparedReport.status === STATE.UNCHANGED
          ? preparedReport.slug || null
          : null,
      slugSource:
        preparedReport.status === STATE.READY ||
        preparedReport.status === STATE.UNCHANGED
          ? preparedReport.slugSource || null
          : null,
      summarySource:
        preparedReport.status === STATE.READY ||
        preparedReport.status === STATE.UNCHANGED
          ? preparedReport.summarySource || null
          : null,
      url: preparedReport.url || null,
      urlStatus: preparedReport.urlStatus || 'unresolved',
      diagnostics: preparedReport.diagnostics || []
    })

    if (preparedReport.status === STATE.READY && preparedReport.prepared) {
      preparedSlugs.set(preparedReport.id || id, { initialSourceId: id, slug: preparedReport.prepared.slug, dir: candidate.name })
      if (preparedReport.prepared.slug) {
        const dirs = preparedDirsBySlug.get(preparedReport.prepared.slug) || []
        dirs.push(candidate.name)
        preparedDirsBySlug.set(preparedReport.prepared.slug, dirs)
      }
      if (!report.preparedArticles) report.preparedArticles = []
      report.preparedArticles.push(preparedReport.prepared)
      if (
        preparedReport.cacheUpdate &&
        preparedReport.cacheUpdate.entry
      ) {
        readyCacheEntries.set(
          preparedReport.id || id,
          preparedReport.cacheUpdate.entry
        )
      }
    }
  }

  // 最后一次重扫：tagger await 期间出现的重复 source ID 必须让所有相关项失败关闭，
  // 不能只依赖循环开始时的静态快照。随后按最终状态重算 summary。
  let finalCandidates
  try {
    verifyRoot(scan.trust)
    finalCandidates = enumerateBoundRoot(scan.trust, report.diagnostics, true).candidates
  } catch (error) {
    report.diagnostics.push(diag('error', 'auto.root-unreadable', 'Cannot rescan bound root'))
    finalCandidates = []
  }
  const finalCandidateNames = new Set(finalCandidates.map(candidate => candidate.name))
  for (const [id, preparedSlug] of preparedSlugs) {
    const article = report.articles.find(item => item.dir === preparedSlug.dir)
    let currentIdentity = null
    const candidate = finalCandidates.find(item => item.name === preparedSlug.dir)
    if (candidate && candidate.hasArticle) {
      try {
        const current = scanArticle({ dirName: candidate.name, articleDir: candidate.absolute, trust: scan.trust })
        if (current.kind === 'ok') {
          const metadata = resolveMetadata({ frontmatter: current.frontmatter || {}, body: current.body, hashText })
          currentIdentity = { sourceId: current.frontmatter && current.frontmatter.id, slug: metadata.slug }
        }
      } catch (error) { /* changed/unverifiable identity fails closed below */ }
    }
    if (!article || !finalCandidateNames.has(preparedSlug.dir) || !currentIdentity ||
        currentIdentity.sourceId !== preparedSlug.initialSourceId || currentIdentity.slug !== preparedSlug.slug) {
      readyCacheEntries.delete(preparedSlug.initialSourceId)
      readyCacheEntries.delete(id)
      if (article) {
        article.status = STATE.BLOCKED
        article.reason = 'snapshot-changed-or-unverifiable'
        article.tags = null
        article.tagsSource = null
        article.slug = null
        article.slugSource = null
        article.summarySource = null
        article.url = null
        article.urlStatus = 'unresolved'
      }
      if (report.preparedArticles) report.preparedArticles = report.preparedArticles.filter(item => item.id !== id)
      delete nextPending[`dir:${preparedSlug.dir}`]
    }
  }
  const conflictsFinal = applyFinalDuplicateSweep({
    report,
    candidates: finalCandidates,
    trust: scan.trust,
    readyCacheEntries,
    preparedSlugs,
    preparedDirsBySlug,
    reportSlugs,
    nextPending,
    identityRejectionFor: (dir, id) => directoryIdentityRejection({
      id,
      dir,
      boundDirs,
      readOnlyIds,
      requireDirBindingActive
    })
  })
  recountSummary(report)

  // 构造下一版缓存对象（调用方决定是否持久化；此处不写文件）。
  const nextCache = {
    version: SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    articles:
      cache && isPlainObject(cache.articles) ? { ...cache.articles } : {},
    pending: { ...nextPending }
  }
  for (const [idKey, entry] of readyCacheEntries.entries()) {
    // 保留旧的 dir 关联：缓存条目可能由旧版本或 runner 另存而不带 dir。
    const prior = nextCache.articles[idKey]
    const dir =
      entry.dir ||
      (isPlainObject(prior) && typeof prior.dir === 'string' ? prior.dir : null)
    nextCache.articles[idKey] = dir ? { ...entry, dir } : entry
  }
  for (const idKey of conflictsFinal.ids.keys()) {
    delete nextCache.articles[idKey]
  }
  // slug 冲突只撤销本轮新增 ready（已在 readyCacheEntries 处理）；既存有效历史
  // ready 缓存保留，冲突解除后仍可走 unchanged，不再重新调用 tagger。
  Object.defineProperty(report, 'nextCache', { value: nextCache, enumerable: false })
  if (report.preparedArticles) {
    Object.defineProperty(report, 'preparedArticles', { value: report.preparedArticles, enumerable: false })
  }
  report.diagnostics = safeDiagnostics(report.diagnostics)
  for (const item of report.articles) item.diagnostics = safeDiagnostics(item.diagnostics)

  if (typeof onCache === 'function') {
    onCache(nextCache)
  }

  return report
}

/**
 * 预扫描：找出在一级子目录间重复的 source id（只读，串行）。
 * 返回 Map<id, dirNames[]>，只包含出现 >1 次的 id。
 */
function collectDuplicateKeys(candidates, trust) {
  const byId = new Map()
  const bySlug = new Map()
  for (const candidate of candidates) {
    if (!candidate.hasArticle) continue
    let scan
    try {
      scan = scanArticle({
        dirName: candidate.name,
        articleDir: candidate.absolute,
        trust
      })
    } catch (error) {
      continue
    }
    if (scan.kind !== 'ok') continue
    if (!scan.frontmatter || scan.kind !== 'ok') continue
    const id = scan.frontmatter && scan.frontmatter.id
    if (typeof id === 'string' && id.trim() !== '') {
      const list = byId.get(id) || []
      list.push(candidate.name)
      byId.set(id, list)
    }
    const metadata = resolveMetadata({ frontmatter: scan.frontmatter || {}, body: scan.body, hashText })
    const slug = metadata.slug
    if (typeof slug === 'string' && slug.trim() !== '') {
      const list = bySlug.get(slug) || []
      list.push(candidate.name)
      bySlug.set(slug, list)
    }
  }
  const duplicates = map => {
    const result = new Map()
    for (const [key, dirs] of map.entries()) {
      if (dirs.length > 1) result.set(key, dirs)
    }
    return result
  }
  return { ids: duplicates(byId), slugs: duplicates(bySlug) }
}

/**
 * 预扫描：重复 source ID fail closed；返回 Map<id, dirNames[]>。
 */
function findDuplicateSourceIds(candidates, trust) {
  return collectDuplicateKeys(candidates, trust).ids
}

function bumpSummary(summary, status) {
  switch (status) {
    case STATE.READY:
      summary.ready += 1
      break
    case STATE.UNSTABLE:
      summary.unstable += 1
      break
    case STATE.UNCHANGED:
      summary.unchanged += 1
      break
    case STATE.CHANGED_NEEDS_REVIEW:
      summary.changedNeedsReview += 1
      break
    case STATE.PENDING:
      summary.pending += 1
      break
    case STATE.BLOCKED:
      summary.blocked += 1
      break
    default:
      break
  }
}

module.exports = {
  ARTICLE_FILE,
  STATE,
  MAX_AI_INPUT_LENGTH,
  MAX_TAG_COUNT,
  MAX_TAG_CODE_POINTS,
  SCHEMA_VERSION,
  scanRoot,
  scanArticle,
  readBoundFile,
  decideStability,
  prepareArticle,
  runAutoPrepare,
  validateTags,
  hashText,
  buildArticleCopy,
  runCopyValidation,
  cachedMetadataIssue,
  manualIdentityReview
}
