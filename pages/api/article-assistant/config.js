import fs from 'fs'
import path from 'path'
import { readConfig, writeConfig } from '@/lib/article-assistant/config-store'
import {
  guardApi,
  isJsonContentType,
  isPlainObject,
  sendJson
} from '@/lib/article-assistant/http'
import {
  ARTICLE_FILE,
  MAX_PATH_LENGTH,
  resolveExistingDirectory
} from '@/lib/article-assistant/path-safety'

const MAX_CONFIG_BODY_BYTES = 8 * 1024

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '8kb'
    }
  }
}

async function rejectArticleFolder(root) {
  try {
    const stat = await fs.promises.lstat(path.join(root, ARTICLE_FILE))
    return stat.isFile() || stat.isSymbolicLink()
  } catch (error) {
    if (error && error.code === 'ENOENT') return false
    return true
  }
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST')
    return sendJson(res, 405, {
      ok: false,
      error: 'method_not_allowed',
      message: '仅支持 GET, POST。'
    })
  }

  const isPost = req.method === 'POST'
  const guarded = guardApi(req, res, {
    method: req.method,
    allow: ['GET', 'POST'],
    requireSameOrigin: isPost,
    rateLimit: isPost ? 'configPost' : 'configGet'
  })
  if (!guarded.ok) return

  if (!isPost) {
    const current = await readConfig()
    return sendJson(res, 200, {
      ok: true,
      configured: Boolean(current.root),
      configInvalid: Boolean(current.invalid),
      root: current.root,
      note: current.invalid
        ? '本机配置文件无法读取，请重新保存待发布目录。'
        : '配置仅保存在本机 .state 目录，不含凭据。'
    })
  }

  if (!isJsonContentType(req.headers['content-type'])) {
    return sendJson(res, 415, {
      ok: false,
      error: 'unsupported_media_type',
      message: '请求体必须是 application/json。'
    })
  }

  const contentLength = Number(req.headers['content-length'] || 0)
  if (Number.isFinite(contentLength) && contentLength > MAX_CONFIG_BODY_BYTES) {
    return sendJson(res, 413, {
      ok: false,
      error: 'body_too_large',
      message: '配置请求体过大。'
    })
  }

  const body = req.body
  if (!isPlainObject(body)) {
    return sendJson(res, 400, {
      ok: false,
      error: 'invalid_body',
      message: '请求体必须是 JSON 对象。'
    })
  }

  const keys = Object.keys(body)
  if (keys.length !== 1 || keys[0] !== 'path') {
    return sendJson(res, 400, {
      ok: false,
      error: 'invalid_schema',
      message: '请求体只能包含 path 字段。'
    })
  }
  if (typeof body.path !== 'string') {
    return sendJson(res, 400, {
      ok: false,
      error: 'invalid_schema',
      message: 'path 必须是字符串。'
    })
  }
  if (body.path.length > MAX_PATH_LENGTH) {
    return sendJson(res, 400, {
      ok: false,
      error: 'path_too_long',
      message: '路径过长。'
    })
  }

  const clearing = body.path.trim() === ''
  let root = null

  if (!clearing) {
    const resolved = await resolveExistingDirectory(body.path)
    if (!resolved.ok) {
      return sendJson(res, 400, {
        ok: false,
        error: resolved.code,
        message: resolved.message
      })
    }

    if (await rejectArticleFolder(resolved.root)) {
      return sendJson(res, 400, {
        ok: false,
        error: 'root_is_article_dir',
        message: '请选择包含多篇文章子目录的待发布根目录，而不是单篇文章目录。'
      })
    }

    root = resolved.root
  }

  try {
    await writeConfig(root)
  } catch (error) {
    console.error(
      '[article-assistant] config write failed',
      error && error.code ? error.code : 'unknown'
    )
    return sendJson(res, 500, {
      ok: false,
      error: 'config_write_failed',
      message: '无法保存本机配置。'
    })
  }

  return sendJson(res, 200, {
    ok: true,
    configured: Boolean(root),
    configInvalid: false,
    root,
    note: clearing
      ? '已清除本机待发布目录配置。'
      : '已保存本机待发布目录配置，不含凭据。'
  })
}
