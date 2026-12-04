'use strict'

/**
 * 真实 Notion client 的惰性工厂。
 *
 * 安全门：
 * - 必须显式 live 模式；
 * - 必须有用户确认的 databaseId；
 * - 必须存在专用 NOTION_PUBLISH_TOKEN，且读取过程不抛错；
 * - 直到上述条件全部满足才 require('@notionhq/client')。
 *
 * 本模块不读取任何其它 env，不打印 token。固定版本的 @notionhq/client 没有
 * 自动 retry 选项；适配层也不会替 create/append 做隐式重试。
 */

class LiveClientError extends Error {
  constructor(code, message, details = []) {
    super(message)
    this.name = 'LiveClientError'
    this.code = code
    this.details = details
  }
}

function createLiveClient({
  mode,
  databaseId,
  env = process.env,
  requireFn = require
}) {
  if (mode !== 'live') {
    throw new LiveClientError(
      'live.mode-required',
      '真实 Notion client 只能在显式 live 模式下创建'
    )
  }
  if (!databaseId || !String(databaseId).trim()) {
    throw new LiveClientError(
      'live.database-required',
      'live 模式需要用户确认的目标 database id'
    )
  }
  let token
  try {
    token = env.NOTION_PUBLISH_TOKEN
  } catch (error) {
    throw new LiveClientError(
      'live.token-read-failed',
      `读取 NOTION_PUBLISH_TOKEN 失败: ${error.message}`
    )
  }
  if (typeof token !== 'string' || token.trim() === '') {
    throw new LiveClientError(
      'live.token-missing',
      'live 模式需要专用 NOTION_PUBLISH_TOKEN（不会回退到读 token）'
    )
  }
  let moduleRef
  try {
    moduleRef = requireFn('@notionhq/client')
  } catch (error) {
    throw new LiveClientError(
      'live.sdk-missing',
      `无法加载 @notionhq/client: ${error.message}`
    )
  }
  const Client = moduleRef && (moduleRef.Client || moduleRef.default)
  if (typeof Client !== 'function') {
    throw new LiveClientError(
      'live.sdk-invalid',
      '@notionhq/client 未导出 Client 构造函数'
    )
  }
  // 该 SDK 版本没有 client 级 retry 配置；不要在适配层增加重试。
  return new Client({ auth: token })
}

module.exports = { LiveClientError, createLiveClient }
