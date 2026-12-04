'use strict'

const fs = require('fs')
const path = require('path')
const crypto = require('crypto')
const { parseFrontmatter, FrontmatterError } = require('./frontmatter')
const { createDiagnostic } = require('./diagnostics')

/**
 * 本地文章目录约定（见 _project-ai/DELIVERABLES/local-article-format-proposal.md）：
 *   articles/<dir>/article.md
 *   articles/<dir>/assets/...
 *
 * 本模块只读取传入的单篇目录，不扫描仓库内其他文章。
 */

const ARTICLE_FILE = 'article.md'
// cover 不在必填列表里：缺省表示「这篇文章没有封面」，不写封面属性即可，
// 不是静默丢图。一旦写了 cover，就必须是 articleDir 内的真实文件；本地封面
// 在没有持久媒体上传能力时仍会被 planMedia 阻断（media.cover-upload-unsupported）。
const REQUIRED_FIELDS = [
  'id',
  'title',
  'slug',
  'summary',
  'category',
  'tags',
  'date',
  'status'
]
const ALLOWED_STATUSES = ['draft', 'published']

function toPosix(p) {
  return p.split(path.sep).join('/')
}

function resolveArticlePaths(input) {
  const abs = path.resolve(input)
  let stat
  try {
    stat = fs.statSync(abs)
  } catch (error) {
    return { articleDir: abs, articleFile: path.join(abs, ARTICLE_FILE) }
  }
  if (stat.isFile()) {
    return { articleDir: path.dirname(abs), articleFile: abs }
  }
  return { articleDir: abs, articleFile: path.join(abs, ARTICLE_FILE) }
}

function isInside(baseDir, target) {
  const relative = path.relative(baseDir, target)
  return (
    relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
  )
}

// 「相对文章目录」= 一级子目录名（不含分隔符、不是 . / ..）。state / journal / queue
// 的 dir 字段都只接受这种形态，不能写入绝对路径或扫描 root 相对身份。
function isSingleLevelDirName(value) {
  return (
    typeof value === 'string' &&
    value.trim() !== '' &&
    value !== '.' &&
    value !== '..' &&
    value === path.basename(value) &&
    !path.isAbsolute(value) &&
    !/[\\/]/.test(value)
  )
}

function isValidDate(value) {
  if (typeof value !== 'string') return false
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(Date.UTC(year, month - 1, day))
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  )
}

function canonicalContent(frontmatter, body) {
  const keys = Object.keys(frontmatter).sort()
  const front = keys
    .map(key => `${key}=${JSON.stringify(frontmatter[key])}`)
    .join('\n')
  const normalizedBody = body
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map(line => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .trim()
  return `${front}\n---\n${normalizedBody}`
}

function contentHash(frontmatter, body) {
  return crypto
    .createHash('sha256')
    .update(canonicalContent(frontmatter, body))
    .digest('hex')
}

function isEmpty(value) {
  if (value === null || value === undefined) return true
  if (typeof value === 'string') return value.trim() === ''
  if (Array.isArray(value)) return value.length === 0
  return false
}

function isHttpUrl(value) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(value)
}

function validateCover(articleDir, cover, diagnostics, file, line) {
  if (isEmpty(cover)) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'article.cover-missing',
        file,
        line,
        message: 'cover 为空，无法生成页面封面草案',
        suggestion: '填写 articleDir 内的相对路径，例如 assets/cover.jpg'
      })
    )
    return null
  }
  if (typeof cover !== 'string') {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'article.cover-invalid-type',
        file,
        line,
        message: 'cover 必须是字符串路径'
      })
    )
    return null
  }
  if (isHttpUrl(cover)) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'article.cover-remote',
        file,
        line,
        message: `远程封面不会被上传，也不会冒充已持久化媒体: ${cover}`,
        suggestion: '把封面放到 articleDir/assets/ 下并用相对路径引用'
      })
    )
    return null
  }
  if (path.isAbsolute(cover) || /^[A-Za-z]:[\\/]/.test(cover)) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'article.cover-absolute',
        file,
        line,
        message: `cover 必须是相对路径: ${cover}`,
        suggestion: '使用相对 article.md 的路径，例如 assets/cover.jpg'
      })
    )
    return null
  }
  const coverPath = path.resolve(articleDir, cover)
  if (!isInside(articleDir, coverPath)) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'article.cover-outside',
        file,
        line,
        message: `cover 路径逃出了文章目录: ${cover}`,
        suggestion: '封面和正文资源必须位于 articleDir 内'
      })
    )
    return null
  }
  let stat = null
  try {
    stat = fs.statSync(coverPath)
  } catch (error) {
    stat = null
  }
  if (!stat || !stat.isFile()) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'article.cover-not-found',
        file,
        line,
        message: `cover 文件不存在: ${toPosix(cover)}`,
        suggestion: '检查路径大小写与 assets 目录'
      })
    )
    return null
  }
  // 词法边界不足以拦截 symlink：用 realpath 确认最终目标仍在文章目录内。
  const realArticleDir = safeRealpath(articleDir)
  const realCoverPath = safeRealpath(coverPath)
  // B3: stat 成功但 realpath 失败（例如 EACCES）时无法验证 symlink 边界，
  // 必须失败关闭，不能默认当成合法文件继续。
  if (!realArticleDir.ok || !realCoverPath.ok) {
    const failure = realArticleDir.ok ? realCoverPath : realArticleDir
    const reason =
      (failure.error && (failure.error.code || failure.error.message)) ||
      '未知错误'
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'article.cover-realpath-unverifiable',
        file,
        line,
        message: `无法用 realpath 验证 cover 边界: ${cover}（${reason}）`,
        suggestion:
          '确认进程有权限解析该路径；无法验证 symlink 边界时必须阻断，不能当作合法文件'
      })
    )
    return null
  }
  if (!isInside(realArticleDir.path, realCoverPath.path)) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'article.cover-realpath-outside',
        file,
        line,
        message: `cover 通过符号链接指向文章目录之外: ${cover}`,
        suggestion: '把真实文件放到 articleDir 内，避免 symlink 指向外部路径'
      })
    )
    return null
  }
  return { path: toPosix(cover), absolutePath: coverPath, bytes: stat.size }
}

function safeRealpath(target) {
  try {
    return { ok: true, path: fs.realpathSync(target) }
  } catch (error) {
    return { ok: false, error }
  }
}

/**
 * 载入并校验单篇本地文章。
 * @param {string} input 文章目录或 article.md 路径
 * @returns {object} { articleDir, articleFile, file, frontmatter, body, bodyStartLine, hash, cover, diagnostics }
 */
function loadArticle(input) {
  const { articleDir, articleFile } = resolveArticlePaths(input)
  const file = toPosix(path.relative(articleDir, articleFile)) || ARTICLE_FILE
  const diagnostics = []
  const result = {
    articleDir,
    articleFile,
    file,
    frontmatter: null,
    fieldLines: {},
    body: '',
    bodyStartLine: 1,
    hash: null,
    cover: null,
    diagnostics
  }

  let source
  try {
    source = fs.readFileSync(articleFile, 'utf8')
  } catch (error) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'article.file-missing',
        file,
        message: `无法读取文章文件: ${articleFile}`,
        suggestion: `确认目录中存在 ${ARTICLE_FILE}（UTF-8 编码）`
      })
    )
    return result
  }

  let parsed
  try {
    parsed = parseFrontmatter(source)
  } catch (error) {
    if (error instanceof FrontmatterError) {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: error.code,
          file,
          line: error.line,
          message: error.message,
          suggestion:
            '见 scripts/publish-articles/README.md 的 front matter 子集说明'
        })
      )
      return result
    }
    throw error
  }

  result.frontmatter = parsed.data
  result.fieldLines = parsed.fieldLines || {}
  result.body = parsed.body
  result.bodyStartLine = parsed.bodyStartLine
  result.hash = contentHash(parsed.data, parsed.body)
  // CLI loadArticle 路径（sync / push --write）同样需要「来源文章所在的相对一级目录」，
  // 作为 state/journal 新增记录的 durable 目录关联；否则新记录会缺 dir，被下一次
  // runOnce 当成 legacy 缺 dir 旧登记而永久失败关闭。只接受单级目录名，目录路径本身
  // 无法权威推出时保持 undefined（不伪造扫描 root 相对身份），由写入层 fail closed。
  if (isSingleLevelDirName(path.basename(articleDir))) {
    result.relativeDir = path.basename(articleDir)
  }

  return validateArticle(result)
}

function validateArticle(result) {
  const { articleDir, file, diagnostics } = result
  const data = result.frontmatter
  const lineOf = field =>
    Object.prototype.hasOwnProperty.call(result.fieldLines, field)
      ? result.fieldLines[field]
      : null

  for (const field of REQUIRED_FIELDS) {
    if (field === 'summary') continue // 缺 summary 由 SEO 检查给出 warning
    if (!Object.prototype.hasOwnProperty.call(data, field)) {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'article.missing-field',
          file,
          message: `front matter 缺少必填字段: ${field}`,
          suggestion: `按 proposal schema 补充 ${field}`
        })
      )
      continue
    }
    if (isEmpty(data[field])) {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'article.empty-field',
          file,
          line: lineOf(field),
          message: `front matter 字段为空: ${field}`,
          suggestion: `为 ${field} 填写有效值`
        })
      )
    }
  }

  for (const field of ['id', 'title', 'slug', 'category']) {
    if (
      Object.prototype.hasOwnProperty.call(data, field) &&
      data[field] !== null &&
      typeof data[field] !== 'string'
    ) {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'article.invalid-type',
          file,
          line: lineOf(field),
          message: `${field} 必须是字符串`,
          suggestion: '不要把该字段写成列表'
        })
      )
    }
  }

  if (Array.isArray(data.tags)) {
    const invalidTags = data.tags.filter(
      tag => typeof tag !== 'string' || tag.trim() === ''
    )
    if (invalidTags.length > 0) {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'article.invalid-tags',
          file,
          line: lineOf('tags'),
          message: 'tags 列表中包含空值或非字符串项',
          suggestion: 'tags 每项写成 "- 标签"'
        })
      )
    }
  } else if (
    Object.prototype.hasOwnProperty.call(data, 'tags') &&
    data.tags !== null
  ) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'article.invalid-tags',
        file,
        line: lineOf('tags'),
        message: 'tags 必须是列表（使用 "  - 值" 写法）',
        suggestion: '把 tags 改成块状列表，不要把多个标签塞进一行'
      })
    )
  }

  if (
    Object.prototype.hasOwnProperty.call(data, 'date') &&
    !isEmpty(data.date) &&
    !isValidDate(data.date)
  ) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'article.invalid-date',
        file,
        line: lineOf('date'),
        message: `date 必须是 YYYY-MM-DD: ${String(data.date)}`,
        suggestion: '使用 "2026-11-29" 这样的日期字符串'
      })
    )
  }

  if (
    Object.prototype.hasOwnProperty.call(data, 'status') &&
    !isEmpty(data.status) &&
    !ALLOWED_STATUSES.includes(data.status)
  ) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'article.unknown-status',
        file,
        line: lineOf('status'),
        message: `未知的本地状态: ${String(data.status)}`,
        suggestion: `本地只允许 ${ALLOWED_STATUSES.join(' / ')}`
      })
    )
  }
  if (data.status === 'published') {
    diagnostics.push(
      createDiagnostic({
        severity: 'warning',
        code: 'article.status-published',
        file,
        line: lineOf('status'),
        message:
          '本地 status=published 不会让工具写 Notion Published；本工具不执行真实发布',
        suggestion: '真实发布需要另行授权的 publish 活动与已核验 schema'
      })
    )
  }

  if (Object.prototype.hasOwnProperty.call(data, 'cover')) {
    const cover = validateCover(
      articleDir,
      data.cover,
      diagnostics,
      file,
      lineOf('cover')
    )
    if (cover) result.cover = cover
  }

  return result
}

module.exports = {
  ARTICLE_FILE,
  REQUIRED_FIELDS,
  ALLOWED_STATUSES,
  loadArticle,
  validateArticle,
  resolveArticlePaths,
  contentHash,
  canonicalContent,
  isValidDate,
  toPosix,
  isInside,
  isSingleLevelDirName,
  safeRealpath
}
