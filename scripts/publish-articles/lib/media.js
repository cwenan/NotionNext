'use strict'

const path = require('path')
const fs = require('fs')
const crypto = require('crypto')
const { isInside, safeRealpath } = require('./article')
const { createDiagnostic } = require('./diagnostics')

/**
 * 媒体计划。
 *
 * 本批没有真实图片上传能力：
 * - 远程图片可以按 external URL 保留（明确 warning）；
 * - 本地图片 / 封面必须由调用方注入 resolver 证明得到持久 URL；
 * - 没有 resolver 时在写入前 fail closed，绝不丢图后宣告同步成功。
 */

class MediaBlockedError extends Error {
  constructor(code, message, details = []) {
    super(message)
    this.name = 'MediaBlockedError'
    this.code = code
    this.details = details
  }
}

function isRemote(src) {
  return /^[a-z][a-z0-9+.-]*:\/\//i.test(src)
}

async function resolveWith(resolver, item) {
  const result = await resolver(item)
  if (!result || typeof result.url !== 'string' || !result.url.trim()) {
    throw new MediaBlockedError(
      'media.resolver-invalid',
      `媒体 resolver 未返回 URL: ${item.src || item.path}`
    )
  }
  if (result.persistent !== true) {
    throw new MediaBlockedError(
      'media.not-persistent',
      `媒体 resolver 未证明持久化: ${item.src || item.path}`
    )
  }
  const type = result.type || 'external'
  if (type !== 'external') {
    throw new MediaBlockedError(
      'media.type-unsupported',
      `暂不支持媒体类型 ${type}（只允许 external URL）: ${item.src || item.path}`
    )
  }
  return { url: result.url, type }
}

/**
 * 把媒体清单里的 URL 解析成「无凭据、无签名参数」的 HTTPS URL。
 * 清单只声明 URL 与本地内容 hash 的绑定，不能离线证明远程可用，也不代表已上传。
 */
function parseManifestUrl(value, label) {
  let url
  try {
    url = new URL(value)
  } catch (_) {
    throw new MediaBlockedError(
      'media.manifest-url-invalid',
      `媒体 URL 无效: ${label}`
    )
  }
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new MediaBlockedError(
      'media.manifest-url-invalid',
      `媒体 URL 必须是无凭据、无签名查询、无 fragment 的 HTTPS URL: ${label}`
    )
  }
  return url
}

function normalizeManifestPath(value) {
  return String(value).replace(/\\/g, '/')
}

function createManifestResolver({ article, manifest }) {
  if (
    !manifest ||
    manifest.version !== 1 ||
    !article ||
    !article.frontmatter ||
    manifest.sourceId !== article.frontmatter.id ||
    !Array.isArray(manifest.assets)
  ) {
    throw new MediaBlockedError(
      'media.manifest-invalid',
      '媒体清单版本、sourceId 或 assets 格式无效'
    )
  }
  const entries = new Map()
  for (const asset of manifest.assets) {
    if (
      !asset ||
      typeof asset.path !== 'string' ||
      !asset.path.trim() ||
      typeof asset.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(asset.sha256) ||
      typeof asset.url !== 'string' ||
      !asset.url.trim()
    ) {
      throw new MediaBlockedError(
        'media.manifest-entry-invalid',
        '媒体清单条目需要 path、sha256(64 hex) 与 url'
      )
    }
    const key = normalizeManifestPath(asset.path)
    if (entries.has(key)) {
      throw new MediaBlockedError(
        'media.manifest-duplicate',
        `媒体清单路径重复: ${asset.path}`
      )
    }
    parseManifestUrl(asset.url, asset.path)
    entries.set(key, { ...asset, sha256: asset.sha256.toLowerCase() })
  }

  const resolver = item => {
    const relative = item.src
    if (typeof relative !== 'string' || !relative.trim()) {
      throw new MediaBlockedError('media.manifest-missing', '媒体清单缺少路径')
    }
    const absolute = path.resolve(article.articleDir, relative)
    if (path.isAbsolute(relative) || !isInside(article.articleDir, absolute)) {
      throw new MediaBlockedError(
        'media.manifest-path-outside',
        `媒体路径越界: ${relative}`
      )
    }
    const root = safeRealpath(article.articleDir)
    const target = safeRealpath(absolute)
    if (!root.ok || !target.ok || !isInside(root.path, target.path)) {
      throw new MediaBlockedError(
        'media.manifest-path-outside',
        `媒体真实路径越界: ${relative}`
      )
    }
    const asset = entries.get(normalizeManifestPath(relative))
    if (!asset) {
      throw new MediaBlockedError(
        'media.manifest-missing',
        `媒体清单缺少路径: ${relative}`
      )
    }
    const hash = crypto
      .createHash('sha256')
      .update(fs.readFileSync(target.path))
      .digest('hex')
    if (hash !== asset.sha256) {
      throw new MediaBlockedError(
        'media.manifest-hash-mismatch',
        `媒体内容 hash 已变化: ${relative}`
      )
    }
    return { url: asset.url, persistent: true, type: 'external' }
  }
  // planMedia 据此报告：清单 URL 是人工声明，未做远程验证，也没有执行上传。
  resolver.unverifiedRemote = true
  return resolver
}

async function planMedia({ article, parsed, resolver = null }) {
  const diagnostics = []
  const images = []

  if (resolver && resolver.unverifiedRemote) {
    diagnostics.push(
      createDiagnostic({
        severity: 'info',
        code: 'media.manifest-unverified-remote',
        file: 'media-manifest.json',
        message:
          '媒体清单只绑定本地内容 SHA-256 与人工声明的 HTTPS URL；远程内容与长期可用性未验证，且本工具未执行上传',
        suggestion:
          '发布前人工确认 URL 可访问；不要把带签名/token 的 URL 提交进仓库'
      })
    )
  }

  for (const image of parsed.images || []) {
    if (image.remote || isRemote(image.src)) {
      images.push({
        ...image,
        url: image.src,
        mediaType: 'external',
        source: 'remote'
      })
      diagnostics.push(
        createDiagnostic({
          severity: 'warning',
          code: 'media.remote-external',
          file: 'article.md',
          line: image.line,
          message: `远程图片按 external URL 保留，未上传到持久媒体: ${image.src}`,
          suggestion: '如需长期稳定，先把图片放入 assets/ 并实现持久媒体上传'
        })
      )
      continue
    }
    if (!resolver) {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'media.upload-unsupported',
          file: 'article.md',
          line: image.line,
          message: `本地图片没有可用的持久媒体上传能力，拒绝写入后丢图: ${image.src}`,
          suggestion:
            '实现/注入媒体 resolver，并证明返回持久 URL；在此之前 live 写入必须阻断'
        })
      )
      continue
    }
    try {
      const resolved = await resolveWith(resolver, {
        kind: 'image',
        src: image.src,
        absolutePath: path.resolve(article.articleDir, image.src),
        articleDir: article.articleDir
      })
      images.push({
        ...image,
        url: resolved.url,
        mediaType: resolved.type,
        source: 'resolved'
      })
    } catch (error) {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code:
            error instanceof MediaBlockedError
              ? error.code
              : 'media.upload-failed',
          file: 'article.md',
          line: image.line,
          message: `图片媒体解析失败: ${image.src}（${error.message}）`,
          suggestion: '修正媒体 resolver 或先移除该图片'
        })
      )
    }
  }

  let cover = null
  if (article.cover) {
    if (!resolver) {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'media.cover-upload-unsupported',
          file: 'article.md',
          line:
            article.fieldLines && article.fieldLines.cover
              ? article.fieldLines.cover
              : null,
          message: `封面没有可用的持久媒体上传能力，拒绝写入后丢失封面: ${article.cover.path}`,
          suggestion:
            '实现/注入媒体 resolver；在此之前 live 写入必须阻断，不能只登记“待上传”就宣告成功'
        })
      )
    } else {
      try {
        cover = await resolveWith(resolver, {
          kind: 'cover',
          src: article.cover.path,
          absolutePath: article.cover.absolutePath,
          articleDir: article.articleDir
        })
      } catch (error) {
        diagnostics.push(
          createDiagnostic({
            severity: 'error',
            code:
              error instanceof MediaBlockedError
                ? error.code
                : 'media.cover-upload-failed',
            file: 'article.md',
            line:
              article.fieldLines && article.fieldLines.cover
                ? article.fieldLines.cover
                : null,
            message: `封面媒体解析失败: ${article.cover.path}（${error.message}）`,
            suggestion: '修正媒体 resolver 或先移除封面'
          })
        )
      }
    }
  }

  const errors = diagnostics.filter(item => item.severity === 'error')
  return {
    images,
    cover,
    diagnostics,
    blocked: errors.length > 0,
    blockerCodes: errors.map(item => item.code)
  }
}

/**
 * 把 parser 的 block 与图片清单按源码行号合并，保持图片不再被静默丢弃。
 */
function buildContentBlocks(parsed, media) {
  const byKey = new Map()
  for (const image of media.images || []) {
    byKey.set(`${image.line}:${image.src}`, image)
  }
  const entries = []
  for (const block of parsed.blocks || []) {
    entries.push({ line: block.line || 0, order: 0, block })
  }
  for (const image of parsed.images || []) {
    const resolved = byKey.get(`${image.line}:${image.src}`)
    if (!resolved) {
      throw new MediaBlockedError(
        'media.unresolved-image',
        `图片没有解析成可写入媒体，拒绝构造正文: ${image.src}`
      )
    }
    entries.push({
      line: image.line || 0,
      order: 1,
      block: {
        type: 'image',
        src: resolved.url,
        mediaType: resolved.mediaType,
        alt: image.alt || '',
        caption: image.caption || '',
        line: image.line
      }
    })
  }
  entries.sort((a, b) => a.line - b.line || a.order - b.order)
  return entries.map(entry => entry.block)
}

function publicMedia(media) {
  if (!media) return null
  return {
    blocked: media.blocked,
    blockerCodes: media.blockerCodes,
    images: media.images.map(image => ({
      src: image.src,
      url: image.url,
      mediaType: image.mediaType,
      source: image.source,
      caption: image.caption
    })),
    cover: media.cover
      ? { url: media.cover.url, type: media.cover.type }
      : null,
    diagnostics: media.diagnostics
  }
}

module.exports = {
  MediaBlockedError,
  planMedia,
  buildContentBlocks,
  publicMedia,
  resolveWith,
  createManifestResolver
}
