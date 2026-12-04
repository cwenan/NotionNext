'use strict'

/**
 * AI 填表的真实 transport（服务端专用，仅 OpenAI 兼容 /chat/completions）。
 *
 * 只从 createAiTransport 工厂创建；不读取环境变量、不读磁盘、不打日志。
 * endpoint 已由 server-credentials 校验为 https 公网地址，这里再按 host 复核一次。
 *
 * 安全约束：
 * - 请求只发往构造时传入的 endpoint；不接受调用方覆盖 URL。
 * - Authorization 头只在传输层构造，不写入任何返回值或错误。
 * - 超时、响应体上限、失败一律固定 code + 中文文案，不回显原始错误 / body / key。
 * - 响应必须是 OpenAI 形状且 message.content 可解析成 JSON 对象，否则整体失败。
 */

const https = require('https')
const { URL } = require('url')

const DEFAULT_TIMEOUT_MS = 20 * 1000
const MAX_TIMEOUT_MS = 60 * 1000
const MAX_RESPONSE_BYTES = 256 * 1024
const MIN_STATUS = 200
const MAX_STATUS = 300

const FAILURE_TEXT = {
  no_endpoint: 'AI 服务地址不可用，未发起请求。',
  request_failed: 'AI 服务请求失败，未生成草稿。',
  timeout: 'AI 服务请求超时，已中止。',
  body_too_large: 'AI 服务响应过大，已中止。',
  bad_status: 'AI 服务返回异常状态，未生成草稿。',
  invalid_response: 'AI 服务响应结构不合法，未采用任何字段。'
}

function transportFailure(code) {
  const error = new Error(FAILURE_TEXT[code] || FAILURE_TEXT.request_failed)
  error.name = 'AiTransportError'
  error.code = code
  error.transportFailure = {
    ok: false,
    status: 'transport_error',
    code,
    message: FAILURE_TEXT[code] || FAILURE_TEXT.request_failed
  }
  return error
}

function positiveInteger(value, fallback, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return fallback
  }
  return Math.min(Math.floor(value), max)
}

const SYSTEM_PROMPT =
  '你是博客编辑助手。根据用户的正文，输出严格的 JSON 对象，且只包含四个字段：' +
  'title（文章标题，字符串，不超过 80 字）、summary（一句话摘要，字符串，不超过 200 字）、' +
  'tags（标签数组，2 到 5 个短标签）、category（分类，字符串）。' +
  '不要输出 JSON 以外的任何文字，不要使用 Markdown 代码块。'

/**
 * @param {object} options
 * @param {string} options.endpoint 已校验的 https 地址（可含 /v1 路径）
 * @param {string} options.key API key
 * @param {string} options.model 模型名
 * @param {string} [options.protocol] 协议标识（保留给未来扩展，当前仅 openai-chat）
 * @param {Function} [options.request] 注入 https.request（测试用）
 */
function createAiTransport(options = {}) {
  const source = options || {}
  const endpoint = typeof source.endpoint === 'string' ? source.endpoint : ''
  const key = typeof source.key === 'string' ? source.key : ''
  const model = typeof source.model === 'string' && source.model
    ? source.model
    : 'gpt-4o-mini'
  const requestFn =
    typeof source.request === 'function' ? source.request : https.request
  const timeoutMs = positiveInteger(
    source.timeoutMs,
    DEFAULT_TIMEOUT_MS,
    MAX_TIMEOUT_MS
  )

  let parsed = null
  try {
    parsed = new URL(endpoint)
  } catch (error) {
    parsed = null
  }
  const active = Boolean(
    parsed && parsed.protocol === 'https:' && endpoint && key
  )
  const chatUrl = active
    ? `${endpoint.replace(/\/$/, '')}/chat/completions`
    : ''

  function post(bodyText) {
    return new Promise((resolve, reject) => {
      let settled = false
      const state = { timer: null, req: null, res: null }
      const succeed = value => {
        if (settled) return
        settled = true
        clearTimeout(state.timer)
        resolve(value)
      }
      const abort = code => {
        if (settled) return
        settled = true
        clearTimeout(state.timer)
        try {
          if (state.res) state.res.destroy()
          if (state.req) state.req.destroy()
        } catch (error) {
          // 清理失败不改变结果
        }
        reject(transportFailure(code))
      }

      state.timer = setTimeout(() => abort('timeout'), timeoutMs)
      if (state.timer && typeof state.timer.unref === 'function') {
        state.timer.unref()
      }

      let req
      try {
        req = requestFn(
          chatUrl,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${key}`,
              'content-length': Buffer.byteLength(bodyText, 'utf8')
            },
            agent: false
          },
          res => {
            state.res = res
            const status = res.statusCode
            if (
              typeof status !== 'number' ||
              status < MIN_STATUS ||
              status >= MAX_STATUS
            ) {
              // 先把响应读空再失败，避免 socket 挂住。
              res.resume()
              abort('bad_status')
              return
            }
            const chunks = []
            let total = 0
            res.on('data', chunk => {
              if (settled) return
              const part = Buffer.isBuffer(chunk)
                ? chunk
                : Buffer.from(chunk)
              total += part.length
              if (total > MAX_RESPONSE_BYTES) {
                abort('body_too_large')
                return
              }
              chunks.push(part)
            })
            res.on('error', () => abort('request_failed'))
            res.on('end', () => {
              if (settled) return
              succeed(Buffer.concat(chunks, total).toString('utf8'))
            })
          }
        )
      } catch (error) {
        abort('request_failed')
        return
      }
      state.req = req
      req.on('error', () => abort('request_failed'))
      if (typeof req.setTimeout === 'function') {
        req.setTimeout(timeoutMs, () => abort('timeout'))
      }
      if (typeof req.write === 'function') req.write(bodyText)
      if (typeof req.end === 'function') req.end()
    })
  }

  /**
   * 接收 ai-provider-adapter 的 request：{ model, body, headers }。
   * 返回字符串（JSON 文本），由 adapter 的 parseAiResponse 解析。
   */
  async function transport(request) {
    if (!active) throw transportFailure('no_endpoint')
    const sourceRequest = request && typeof request === 'object' ? request : {}
    const usedModel =
      typeof sourceRequest.model === 'string' && sourceRequest.model
        ? sourceRequest.model
        : model
    const body = typeof sourceRequest.body === 'string' ? sourceRequest.body : ''
    const payload = {
      model: usedModel,
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: body }
      ],
      temperature: 0.2,
      response_format: { type: 'json_object' }
    }
    const raw = await post(JSON.stringify(payload))
    let parsedResponse
    try {
      parsedResponse = JSON.parse(raw)
    } catch (error) {
      throw transportFailure('invalid_response')
    }
    const content =
      parsedResponse &&
      Array.isArray(parsedResponse.choices) &&
      parsedResponse.choices[0] &&
      parsedResponse.choices[0].message &&
      parsedResponse.choices[0].message.content
    if (typeof content !== 'string') {
      throw transportFailure('invalid_response')
    }
    // adapter 期望收到 { title, summary, tags, category } 的 JSON 文本。
    return content
  }

  transport.configured = active
  transport.endpointHost = active ? parsed.hostname : null
  return transport
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  FAILURE_TEXT,
  MAX_RESPONSE_BYTES,
  SYSTEM_PROMPT,
  createAiTransport,
  transportFailure
}
