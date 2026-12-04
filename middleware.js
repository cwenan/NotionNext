import { NextResponse } from 'next/server'

/**
 * 文章发布助手的可选密码门。
 *
 * - 未设置 ARTICLE_ASSISTANT_PASSWORD 时不启用，本地开发照常用。
 * - 设置后：/article-assistant 及其所有 API 都要求 HTTP Basic Auth。
 *   浏览器会弹登录框，用户名随意填，密码填 ARTICLE_ASSISTANT_PASSWORD。
 * - 密码只从环境变量读，绝不写进代码或仓库；在 Vercel 项目设置里加即可。
 *
 * 这不替代 API 原有的「仅本机回环」限制，而是在它之外多一层公网密码门。
 */

const GUARD_PATHS = ['/article-assistant', '/api/article-assistant']

export function isProtectedPath(pathname) {
  if (typeof pathname !== 'string') return false
  return GUARD_PATHS.some(
    base => pathname === base || pathname.startsWith(`${base}/`)
  )
}

/** 从 Basic Auth 头里取密码；用户名不校验，随便填。 */
export function checkBasicAuth(header, password) {
  if (!password || typeof header !== 'string') return false
  if (!header.startsWith('Basic ')) return false
  let decoded
  try {
    decoded = atob(header.slice(6).trim())
  } catch {
    return false
  }
  const separator = decoded.indexOf(':')
  if (separator < 0) return false
  return decoded.slice(separator + 1) === password
}

export function middleware(request) {
  const password = process.env.ARTICLE_ASSISTANT_PASSWORD
  const pathname = request?.nextUrl?.pathname

  if (!password || !isProtectedPath(pathname)) return NextResponse.next()

  if (checkBasicAuth(request.headers?.get?.('authorization'), password)) {
    return NextResponse.next()
  }

  return new NextResponse('需要密码才能访问文章发布助手。', {
    status: 401,
    headers: {
      'WWW-Authenticate': 'Basic realm="Article Assistant", charset="UTF-8"',
      'Cache-Control': 'no-store'
    }
  })
}

export const config = {
  matcher: [
    '/article-assistant/:path*',
    '/api/article-assistant/:path*'
  ]
}
