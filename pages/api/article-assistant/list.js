import { readConfig } from '@/lib/article-assistant/config-store'
import { scanArticles } from '@/lib/article-assistant/articles'
import { guardApi, sendJson } from '@/lib/article-assistant/http'
import { resolveExistingDirectory } from '@/lib/article-assistant/path-safety'

export default async function handler(req, res) {
  const guarded = guardApi(req, res, {
    method: 'GET',
    allow: ['GET'],
    rateLimit: 'list'
  })
  if (!guarded.ok) return

  const current = await readConfig()
  if (!current.root) {
    return sendJson(res, 200, {
      ok: true,
      configured: false,
      configInvalid: Boolean(current.invalid),
      root: null,
      articles: [],
      counts: {
        total: 0,
        draft: 0,
        published: 0,
        unset: 0,
        other: 0,
        invalid: 0
      },
      truncated: false,
      limit: 200,
      scannedAt: new Date().toISOString(),
      note: '尚未配置待发布根目录。只读取显式配置的目录，不扫描项目。'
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

  const scan = await scanArticles(resolved.root)
  if (!scan.ok) {
    return sendJson(res, 409, {
      ok: false,
      error: scan.code || 'scan_failed',
      message: '无法读取待发布目录。'
    })
  }

  return sendJson(res, 200, {
    ok: true,
    configured: true,
    configInvalid: false,
    root: resolved.root,
    articles: scan.articles,
    counts: scan.counts,
    truncated: scan.truncated,
    limit: scan.limit,
    maxArticleBytes: scan.maxArticleBytes,
    scannedAt: new Date().toISOString(),
    note: '状态仅来自本地 article.md front matter，未查询 Notion 或远端发布状态。'
  })
}
