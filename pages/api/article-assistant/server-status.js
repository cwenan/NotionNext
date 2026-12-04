import { sendJson } from '@/lib/article-assistant/http'
import { guardRemoteApi } from '@/lib/article-assistant/remote-guard'
import { readServerStatus } from '@/lib/article-assistant/server-credentials'

/**
 * GET /api/article-assistant/server-status
 *
 * 返回服务端环境变量的脱敏配置状态，供页面决定「AI 填表 / 发布」按钮是否可用。
 * 只回布尔值与非敏感字段（endpoint/model/databaseId），绝不回传 key/token。
 * 走 remote guard：本机放行；公网需密码门开启；只读故不要求 same-origin。
 */
export const config = {
  api: {
    bodyParser: false
  }
}

export default async function handler(req, res) {
  const guarded = guardRemoteApi(req, res, {
    method: 'GET',
    allow: ['GET'],
    requireSameOrigin: false,
    rateLimit: 'configGet'
  })
  if (!guarded.ok) return

  return sendJson(res, 200, readServerStatus())
}
