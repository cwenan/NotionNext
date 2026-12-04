import { readConfig } from '@/lib/article-assistant/config-store'
import { readArticle } from '@/lib/article-assistant/articles'
import { guardApi, sendJson } from '@/lib/article-assistant/http'
import {
  MAX_DIR_NAME_LENGTH,
  isSafeDirName,
  resolveExistingDirectory
} from '@/lib/article-assistant/path-safety'

function readDirQuery(req) {
  const raw = req.query && req.query.dir
  if (Array.isArray(raw)) return { ok: false, code: 'invalid_dir' }
  if (typeof raw === 'string') return { ok: true, dir: raw }
  return { ok: false, code: 'missing_dir' }
}

export default async function handler(req, res) {
  const guarded = guardApi(req, res, {
    method: 'GET',
    allow: ['GET'],
    rateLimit: 'preview'
  })
  if (!guarded.ok) return

  const query = readDirQuery(req)
  if (!query.ok) {
    return sendJson(res, 400, {
      ok: false,
      error: query.code,
      message: '缺少有效的 dir 参数。'
    })
  }
  if (query.dir.length > MAX_DIR_NAME_LENGTH || !isSafeDirName(query.dir)) {
    return sendJson(res, 400, {
      ok: false,
      error: 'invalid_dir',
      message: 'dir 必须是待发布根目录下的单级目录名。'
    })
  }

  const current = await readConfig()
  if (!current.root) {
    return sendJson(res, 409, {
      ok: false,
      error: 'not_configured',
      message: '尚未配置待发布根目录。'
    })
  }

  const resolved = await resolveExistingDirectory(current.root)
  if (!resolved.ok) {
    return sendJson(res, 409, {
      ok: false,
      error: 'root_unavailable',
      message: '配置的待发布目录当前不可用，请重新设置。'
    })
  }

  const result = await readArticle(resolved.root, query.dir)
  if (!result.ok) {
    if (result.code === 'invalid_dir') {
      return sendJson(res, 400, {
        ok: false,
        error: 'invalid_dir',
        message: 'dir 参数无效。'
      })
    }
    if (result.code === 'not_found') {
      return sendJson(res, 404, {
        ok: false,
        error: 'not_found',
        message: '未找到该文章目录。'
      })
    }
    if (result.code === 'unsafe_entry' || result.code === 'outside_root') {
      return sendJson(res, 404, {
        ok: false,
        error: 'not_found',
        message: '未找到可安全读取的文章。'
      })
    }
    if (result.code === 'article_too_large') {
      return sendJson(res, 413, {
        ok: false,
        error: 'article_too_large',
        message: 'article.md 超过 1 MB 上限。'
      })
    }
    if (result.code === 'frontmatter_invalid') {
      return sendJson(res, 422, {
        ok: false,
        error: 'frontmatter_invalid',
        message: 'article.md 的 front matter 无法解析。',
        detail: result.frontmatterError || null
      })
    }
    return sendJson(res, 500, {
      ok: false,
      error: 'read_failed',
      message: '无法读取 article.md。'
    })
  }

  return sendJson(res, 200, {
    ok: true,
    article: result.article,
    note: '正文仅来自本地 article.md。原始 HTML 不会执行，外部图片不会加载。'
  })
}
