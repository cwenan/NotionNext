'use strict'

/**
 * 服务端 Notion client 工厂（实时写入专用，服务端专用）。
 *
 * 密钥来自注入的 env（默认 process.env），只从 NOTION_PUBLISH_TOKEN 读取。
 * 只有拿到 token 后才 require('@notionhq/client')，且惰性构造。
 * 本模块不打印 token，不回显原始异常；错误只给固定 code + 中文文案。
 */

const FAILURE_CODE = {
  token_missing: 'notion_client.token-missing',
  sdk_missing: 'notion_client.sdk-missing',
  sdk_invalid: 'notion_client.sdk-invalid'
}

const FAILURE_TEXT = {
  token_missing: 'Notion 发布令牌不可用，未创建客户端。',
  sdk_missing: '无法加载 Notion SDK，未创建客户端。',
  sdk_invalid: 'Notion SDK 形状不合法，未创建客户端。'
}

/**
 * @param {object} options
 * @param {string} options.token 从 server-credentials 读取的 token
 * @param {Function} [options.requireFn] 注入 require（测试用）
 */
function createNotionClient(options = {}) {
  const source = options || {}
  const token = typeof source.token === 'string' ? source.token.trim() : ''
  if (!token) {
    const error = new Error(FAILURE_TEXT.token_missing)
    error.code = FAILURE_CODE.token_missing
    throw error
  }
  const requireFn = typeof source.requireFn === 'function' ? source.requireFn : require
  let moduleRef
  try {
    moduleRef = requireFn('@notionhq/client')
  } catch (error) {
    const failure = new Error(FAILURE_TEXT.sdk_missing)
    failure.code = FAILURE_CODE.sdk_missing
    throw failure
  }
  const Client = moduleRef && (moduleRef.Client || moduleRef.default)
  if (typeof Client !== 'function') {
    const error = new Error(FAILURE_TEXT.sdk_invalid)
    error.code = FAILURE_CODE.sdk_invalid
    throw error
  }
  return new Client({ auth: token })
}

module.exports = {
  FAILURE_CODE,
  FAILURE_TEXT,
  createNotionClient
}
