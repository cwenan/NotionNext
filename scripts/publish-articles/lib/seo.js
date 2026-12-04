'use strict'

const fs = require('fs')
const path = require('path')
const { createDiagnostic } = require('./diagnostics')
const { isInside, toPosix, safeRealpath } = require('./article')

/**
 * 离线 SEO 诊断：只检查作者提供的真实内容。
 *
 * 不做 AI 补写、不自动编辑正文、不计算关键词密度、不承诺排名。
 * 每条诊断带 severity / code / 相对文件 / 行号 / 建议。
 *
 * slug 索引（用于重复检测与站内链接校验）来自本地状态文件或调用方显式传入，
 * 不会扫描仓库内其他文章。
 */

const SLUG_SAFE_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

function isRemote(href) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(href) || href.startsWith('//')
}

function isSkippableLink(href) {
  return (
    href.startsWith('#') ||
    /^(mailto|tel):/i.test(href) ||
    isRemote(href) ||
    href === ''
  )
}

function resolveAsset(articleDir, src) {
  if (/^[A-Za-z]:[\\/]/.test(src) || path.isAbsolute(src)) {
    return { kind: 'absolute' }
  }
  const absolute = path.resolve(articleDir, src)
  if (!isInside(articleDir, absolute) && absolute !== articleDir) {
    return { kind: 'outside' }
  }
  let stat
  try {
    stat = fs.statSync(absolute)
  } catch (error) {
    return { kind: 'missing', absolute }
  }
  if (!stat.isFile()) return { kind: 'not-file', absolute }
  // 词法边界不足以拦截 symlink：realpath 后仍需位于文章目录内。
  const realArticleDir = safeRealpath(articleDir)
  const realTarget = safeRealpath(absolute)
  // B3: stat 成功但 realpath 失败时无法验证 symlink 边界，必须失败关闭。
  if (!realArticleDir.ok || !realTarget.ok) {
    return { kind: 'realpath-unverifiable', absolute }
  }
  if (!isInside(realArticleDir.path, realTarget.path)) {
    return { kind: 'symlink-outside', absolute: realTarget.path }
  }
  return { kind: 'file', absolute: realTarget.path }
}

function buildSlugIndex(slugIndex) {
  const index = new Map()
  if (!slugIndex) return index
  for (const [slug, ids] of Object.entries(slugIndex)) {
    index.set(slug, new Set(ids))
  }
  return index
}

/**
 * @param {object} article loadArticle() 的返回值
 * @param {object} parsed parseMarkdown() 的返回值
 * @param {{ slugIndex?: Record<string, string[]>, file?: string }} options
 */
function runSeoChecks(article, parsed, options = {}) {
  const file = options.file || 'article.md'
  const articleDir = article.articleDir
  const diagnostics = []
  const data = article.frontmatter || {}
  const slugIndex = buildSlugIndex(options.slugIndex)
  const fieldLine = key =>
    article.fieldLines && article.fieldLines[key]
      ? article.fieldLines[key]
      : null

  if (
    data.summary === null ||
    data.summary === undefined ||
    String(data.summary).trim() === ''
  ) {
    diagnostics.push(
      createDiagnostic({
        severity: 'warning',
        code: 'seo.summary-missing',
        file,
        line: fieldLine('summary'),
        message: 'summary 缺失，列表页与社交摘要会退化为正文截断',
        suggestion: '补一段 1-3 句的 summary（草稿可不阻断）'
      })
    )
  }

  if (typeof data.slug === 'string' && data.slug.trim() !== '') {
    const slug = data.slug.trim()
    if (!SLUG_SAFE_RE.test(slug)) {
      const hasUppercase = /[A-Z]/.test(slug)
      const onlyUppercaseIssue =
        hasUppercase &&
        SLUG_SAFE_RE.test(slug.replace(/[A-Z]/g, char => char.toLowerCase()))
      diagnostics.push(
        createDiagnostic({
          severity: onlyUppercaseIssue ? 'warning' : 'error',
          code: onlyUppercaseIssue ? 'seo.slug-uppercase' : 'seo.slug-unsafe',
          file,
          line: fieldLine('slug'),
          message: onlyUppercaseIssue
            ? `slug 含大写字母: ${slug}`
            : `slug 含危险字符（只允许小写字母/数字/连字符）: ${slug}`,
          suggestion: onlyUppercaseIssue
            ? '改成全小写，避免大小写不一致的重复 URL'
            : '改成例如 marketing-or-technology 的 ASCII 短横线写法'
        })
      )
    }
    const owners = slugIndex.get(slug)
    if (owners) {
      const otherIds = [...owners].filter(id => id !== data.id)
      if (otherIds.length > 0) {
        diagnostics.push(
          createDiagnostic({
            severity: 'error',
            code: 'seo.slug-duplicate',
            file,
            line: fieldLine('slug'),
            message: `slug 已被其他源 id 使用: ${slug} (${otherIds.join(
              ', '
            )})`,
            suggestion: '为这篇内容换一个 slug，不擅自迁移旧文章 URL'
          })
        )
      }
    }
  }

  for (const image of parsed.images || []) {
    if (!image.alt || image.alt.trim() === '') {
      diagnostics.push(
        createDiagnostic({
          severity: 'warning',
          code: 'seo.image-alt-missing',
          file,
          line: image.line,
          message: `图片缺少 alt 文本: ${image.src}`,
          suggestion: '用 ![](…) 的第一段写清楚图片内容'
        })
      )
    }
    if (!image.caption) {
      diagnostics.push(
        createDiagnostic({
          severity: 'warning',
          code: 'seo.image-caption-missing',
          file,
          line: image.line,
          message: `图片缺少 caption: ${image.src}`,
          suggestion: '在图片下一行写 *说明文字*（与 Notion 图注对应）'
        })
      )
    }
    if (image.remote) {
      diagnostics.push(
        createDiagnostic({
          severity: 'warning',
          code: 'seo.image-remote',
          file,
          line: image.line,
          message: `远程图片不会被上传，原链接可能失效: ${image.src}`,
          suggestion: '把图片下载到 articleDir/assets/ 后改为相对路径'
        })
      )
      continue
    }
    const resolved = resolveAsset(articleDir, image.src)
    if (resolved.kind === 'absolute') {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'seo.image-path-invalid',
          file,
          line: image.line,
          message: `图片必须是相对路径: ${image.src}`,
          suggestion: '改为 assets/xxx.png'
        })
      )
    } else if (resolved.kind === 'outside') {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'seo.image-path-outside',
          file,
          line: image.line,
          message: `图片路径逃出了文章目录: ${image.src}`,
          suggestion: '资源必须位于 articleDir 内'
        })
      )
    } else if (resolved.kind === 'symlink-outside') {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'seo.image-realpath-outside',
          file,
          line: image.line,
          message: `图片通过符号链接指向文章目录之外: ${image.src}`,
          suggestion: '把真实文件放到 articleDir 内，避免 symlink 指向外部路径'
        })
      )
    } else if (resolved.kind === 'realpath-unverifiable') {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'seo.image-realpath-unverifiable',
          file,
          line: image.line,
          message: `无法用 realpath 验证图片边界: ${image.src}`,
          suggestion:
            '确认进程有权限解析该路径；无法验证 symlink 边界时必须阻断'
        })
      )
    } else if (resolved.kind !== 'file') {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'seo.image-file-missing',
          file,
          line: image.line,
          message: `图片文件不存在: ${toPosix(image.src)}`,
          suggestion: '确认文件已放入 assets/，注意大小写'
        })
      )
    }
  }

  for (const link of parsed.links || []) {
    const href = link.href
    if (isSkippableLink(href)) continue
    if (href.startsWith('/')) {
      const target = href.replace(/^\/+/, '').replace(/\/+$/, '')
      if (slugIndex.size === 0) {
        diagnostics.push(
          createDiagnostic({
            severity: 'info',
            code: 'seo.link-unverified',
            file,
            line: link.line,
            message: `站内链接未校验（没有本地 slug 索引）: ${href}`,
            suggestion: '提供 --slug-index 或在状态文件登记已有 slug'
          })
        )
        continue
      }
      const known = [...slugIndex.keys()].some(
        slug => target === slug || target.endsWith(`/${slug}`)
      )
      if (!known) {
        diagnostics.push(
          createDiagnostic({
            severity: 'warning',
            code: 'seo.link-target-unknown',
            file,
            line: link.line,
            message: `站内链接目标不在本地 slug 索引中: ${href}`,
            suggestion: '确认目标文章存在；本工具不扫描全仓其他文章'
          })
        )
      }
      continue
    }
    const resolved = resolveAsset(articleDir, href)
    if (resolved.kind === 'absolute' || resolved.kind === 'outside') {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'seo.link-path-invalid',
          file,
          line: link.line,
          message: `链接必须是相对文章目录的路径: ${href}`,
          suggestion: '改为 ./other.md 或 /slug 形式'
        })
      )
    } else if (resolved.kind === 'symlink-outside') {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'seo.link-realpath-outside',
          file,
          line: link.line,
          message: `链接通过符号链接指向文章目录之外: ${href}`,
          suggestion: '确认目标文件确实位于 articleDir 内'
        })
      )
    } else if (resolved.kind === 'realpath-unverifiable') {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'seo.link-realpath-unverifiable',
          file,
          line: link.line,
          message: `无法用 realpath 验证链接边界: ${href}`,
          suggestion:
            '确认进程有权限解析该路径；无法验证 symlink 边界时必须阻断'
        })
      )
    } else if (resolved.kind !== 'file') {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'seo.link-file-missing',
          file,
          line: link.line,
          message: `相对链接指向的文件不存在: ${href}`,
          suggestion: '检查路径与拼写'
        })
      )
    }
  }

  const headings = parsed.headings || []
  const h1s = headings.filter(heading => heading.level === 1)
  if (h1s.length === 1) {
    diagnostics.push(
      createDiagnostic({
        severity: 'warning',
        code: 'seo.body-h1',
        file,
        line: h1s[0].line,
        message: '正文出现 H1：标题已在 Notion 的 title 属性中',
        suggestion: '删除正文 H1，从 H2 开始分节'
      })
    )
  } else if (h1s.length > 1) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'seo.multiple-h1',
        file,
        line: h1s[0].line,
        message: `正文出现 ${h1s.length} 个 H1，只能有一个文档标题`,
        suggestion: '只保留 title 属性，正文删除所有 H1'
      })
    )
  }
  if (headings.length > 0 && h1s.length === 0 && headings[0].level > 2) {
    diagnostics.push(
      createDiagnostic({
        severity: 'info',
        code: 'seo.heading-start',
        file,
        line: headings[0].line,
        message: `正文第一个标题是 h${headings[0].level}，通常从 h2 开始`,
        suggestion: '检查标题层级是否符合文章结构'
      })
    )
  }
  let previous = null
  for (const heading of headings) {
    if (previous && heading.level > previous.level + 1) {
      diagnostics.push(
        createDiagnostic({
          severity: 'warning',
          code: 'seo.heading-level-skip',
          file,
          line: heading.line,
          message: `标题层级从 h${previous.level} 跳到 h${heading.level}`,
          suggestion: '补一个中间层级或调整结构'
        })
      )
    }
    previous = heading
  }

  return diagnostics
}

module.exports = { runSeoChecks, SLUG_SAFE_RE, resolveAsset }
