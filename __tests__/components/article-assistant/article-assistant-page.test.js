import React from 'react'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within
} from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ArticleAssistant from '@/pages/article-assistant'

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({ children, ...props }) => {
    const React = require('react')
    return React.createElement('a', props, children)
  }
}))

const HASH = 'a'.repeat(64)
const SOURCE = [
  '---',
  'id: post-1',
  'title: "旧标题"',
  'slug: old-slug',
  'date: 2026-01-02',
  '---',
  '',
  '# 旧正文',
  '',
  '正文第一段。'
].join('\n')

function jsonResponse(data, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: () => data
  }
}

function mockRoutes({ post } = {}) {
  global.fetch.mockImplementation((url, options = {}) => {
    if (url === '/api/article-assistant/config' && options.method !== 'POST') {
      return jsonResponse({
        ok: true,
        configured: true,
        configInvalid: false,
        root: 'D:\\articles'
      })
    }
    if (url === '/api/article-assistant/list') {
      return jsonResponse({
        ok: true,
        configured: true,
        articles: [{ dir: 'demo', title: '示例文章' }],
        counts: {},
        truncated: false
      })
    }
    if (url.startsWith('/api/article-assistant/document?')) {
      return jsonResponse({
        ok: true,
        document: {
          dir: 'demo',
          markdown: SOURCE,
          hash: HASH,
          updatedAt: '2026-01-01T08:00:00.000Z'
        }
      })
    }
    if (
      url === '/api/article-assistant/document' &&
      options.method === 'POST'
    ) {
      return post(options)
    }
    throw new Error(`unexpected request: ${url}`)
  })
}

async function openDemoArticle() {
  const select = await screen.findByRole('combobox')
  await waitFor(() => {
    expect(select).not.toBeDisabled()
    expect(screen.getByRole('option', { name: /示例文章/ })).toBeInTheDocument()
  })
  await userEvent.selectOptions(select, 'demo')
  await waitFor(() => {
    expect(screen.getByLabelText(/正文 · Markdown/).value).toContain(
      '正文第一段。'
    )
  })
}

describe('article assistant single-article page', () => {
  test('keeps body/fields editable without a configured root', async () => {
    global.fetch.mockImplementation((url, options = {}) => {
      if (url === '/api/article-assistant/draft' && options.method === 'POST') {
        const payload = JSON.parse(options.body)
        const title = payload.fields.title || '页面草稿'
        const summary = payload.fields.summary || '一段摘要。'
        return jsonResponse({
          ok: true,
          source: 'offline_deterministic',
          draft: {
            fields: {
              title: {
                value: title,
                source: payload.fields.title ? 'manual' : 'body-h1'
              },
              summary: {
                value: summary,
                source: payload.fields.summary ? 'manual' : 'generated'
              }
            }
          }
        })
      }
      if (url === '/api/article-assistant/config') {
        return jsonResponse({
          ok: true,
          configured: false,
          configInvalid: false,
          root: null
        })
      }
      throw new Error(`unexpected request: ${url}`)
    })

    render(<ArticleAssistant />)

    await waitFor(() => {
      expect(screen.getByText('本地草稿（仅本页）')).toBeInTheDocument()
    })

    const body = screen.getByLabelText(/正文 · Markdown/)
    await userEvent.type(body, '# 页面草稿\n\n一段摘要。')
    await userEvent.click(
      screen.getByRole('button', { name: /离线 draft 预填/ })
    )

    expect(screen.getByLabelText(/^标题/).value).toBe('页面草稿')
    expect(screen.getByLabelText(/^摘要/).value).toBe('一段摘要。')

    fireEvent.change(screen.getByLabelText(/^标题/), {
      target: { value: '我手动改的标题' }
    })
    await userEvent.click(
      screen.getByRole('button', { name: /离线 draft 预填/ })
    )
    await waitFor(() => {
      expect(screen.getByLabelText(/^标题/).value).toBe('我手动改的标题')
    })
    expect(screen.getByText('本地草稿 · 有未保存的修改')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /AI 智能填表/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /发布到 Notion/ })).toBeDisabled()
    expect(
      screen.getByRole('button', { name: /保存到本地（可选）/ })
    ).toBeDisabled()
    expect(screen.queryByText(/队列|筛选/)).toBeNull()
  })

  test('prefill preserves fields edited while the request is pending', async () => {
    let resolveDraft
    global.fetch.mockImplementation((url, options = {}) => {
      if (url === '/api/article-assistant/config') {
        return jsonResponse({ ok: true, configured: false, root: null })
      }
      if (url === '/api/article-assistant/draft' && options.method === 'POST') {
        return new Promise(resolve => {
          resolveDraft = () =>
            resolve(
              jsonResponse({
                ok: true,
                draft: {
                  fields: {
                    title: { value: '生成标题', source: 'body-h1' },
                    summary: { value: '生成摘要', source: 'generated' },
                    category: { value: '生成分类', source: 'generated' }
                  }
                }
              })
            )
        })
      }
      throw new Error(`unexpected request: ${url}`)
    })

    render(<ArticleAssistant />)
    await waitFor(() => {
      expect(screen.getByText('本地草稿（仅本页）')).toBeInTheDocument()
    })
    await userEvent.type(screen.getByLabelText(/正文 · Markdown/), '# 正文')
    await userEvent.click(
      screen.getByRole('button', { name: /离线 draft 预填/ })
    )
    await waitFor(() => expect(resolveDraft).toBeDefined())

    fireEvent.change(screen.getByLabelText(/^标题/), {
      target: { value: '用户标题' }
    })
    fireEvent.change(screen.getByLabelText(/^摘要/), {
      target: { value: '用户摘要' }
    })
    resolveDraft()

    await waitFor(() => {
      expect(screen.getByLabelText(/^分类/).value).toBe('生成分类')
    })
    expect(screen.getByLabelText(/^标题/).value).toBe('用户标题')
    expect(screen.getByLabelText(/^摘要/).value).toBe('用户摘要')
  })

  test('sends tags to the prefill API as a string array', async () => {
    const draftPayloads = []
    global.fetch.mockImplementation((url, options = {}) => {
      if (url === '/api/article-assistant/config') {
        return jsonResponse({ ok: true, configured: false, root: null })
      }
      if (url === '/api/article-assistant/draft' && options.method === 'POST') {
        const payload = JSON.parse(options.body)
        draftPayloads.push(payload)
        return jsonResponse({
          ok: true,
          source: 'offline_deterministic',
          draft: {
            fields: {
              summary: { value: '生成的摘要。', source: 'generated' },
              tags: { value: ['AI', '写作'], source: 'manual' }
            }
          }
        })
      }
      throw new Error(`unexpected request: ${url}`)
    })

    render(<ArticleAssistant />)
    await waitFor(() => {
      expect(screen.getByText('本地草稿（仅本页）')).toBeInTheDocument()
    })

    const tags = screen.getByLabelText(/^标签/)
    fireEvent.change(tags, { target: { value: '写作, 工具' } })
    fireEvent.change(screen.getByLabelText(/正文 · Markdown/), {
      target: { value: '# 正文\n\n一段正文。' }
    })

    await userEvent.click(
      screen.getByRole('button', { name: /离线 draft 预填/ })
    )
    await waitFor(() => expect(draftPayloads.length).toBe(1))

    expect(draftPayloads[0].fields.tags).toEqual(['写作', '工具'])
    expect(Array.isArray(draftPayloads[0].fields.tags)).toBe(true)
    expect(draftPayloads[0].body).toContain('一段正文。')

    // 已填写的标签不被预填覆盖，输入框保留用户原来的逗号分隔文本。
    expect(screen.getByLabelText(/^标签/).value).toBe('写作, 工具')
    expect(screen.getByLabelText(/^摘要/).value).toBe('生成的摘要。')
  })

  test('sends an empty tags array to the prefill API when tags are blank', async () => {
    const draftPayloads = []
    global.fetch.mockImplementation((url, options = {}) => {
      if (url === '/api/article-assistant/config') {
        return jsonResponse({ ok: true, configured: false, root: null })
      }
      if (url === '/api/article-assistant/draft' && options.method === 'POST') {
        draftPayloads.push(JSON.parse(options.body))
        return jsonResponse({ ok: true, draft: { fields: {} } })
      }
      throw new Error(`unexpected request: ${url}`)
    })

    render(<ArticleAssistant />)
    await waitFor(() => {
      expect(screen.getByText('本地草稿（仅本页）')).toBeInTheDocument()
    })

    await userEvent.click(
      screen.getByRole('button', { name: /离线 draft 预填/ })
    )
    await waitFor(() => expect(draftPayloads.length).toBe(1))

    expect(draftPayloads[0].fields.tags).toEqual([])
  })

  test('sends an explicit CAS save only after opening an article', async () => {
    mockRoutes({
      post: () =>
        jsonResponse({
          ok: true,
          document: {
            hash: 'b'.repeat(64),
            updatedAt: '2026-01-01T09:00:00.000Z'
          },
          note: '已按显式保存写入本地 article.md。'
        })
    })

    render(<ArticleAssistant />)
    await openDemoArticle()

    expect(screen.getByLabelText(/^标题/).value).toBe('旧标题')
    fireEvent.change(screen.getByLabelText(/正文 · Markdown/), {
      target: { value: '\n# 新正文\n\n新段落。' }
    })
    fireEvent.change(screen.getByLabelText(/^标签/), {
      target: { value: '写作, 工具' }
    })

    await userEvent.click(
      screen.getByRole('button', { name: /显式保存到本地/ })
    )
    await waitFor(() => {
      expect(screen.getByText('已保存到本机')).toBeInTheDocument()
    })

    const postCall = global.fetch.mock.calls.find(
      ([url, options]) =>
        url === '/api/article-assistant/document' && options.method === 'POST'
    )
    expect(postCall).toBeTruthy()
    const payload = JSON.parse(postCall[1].body)
    expect(payload.dir).toBe('demo')
    expect(payload.baseHash).toBe(HASH)
    expect(payload.markdown).toContain('# 新正文')
    expect(payload.markdown).toContain('title: "旧标题"')
    expect(payload.markdown).toContain('tags:\n  - "写作"\n  - "工具"')
    expect(payload.markdown).not.toContain('tags: [')
  })

  test('keeps user input when the baseline hash conflicts', async () => {
    mockRoutes({
      post: () =>
        jsonResponse(
          {
            ok: false,
            error: 'conflict',
            message: 'article.md 已在本地被修改，请重新读取后再保存。',
            currentHash: 'c'.repeat(64)
          },
          409
        )
    })

    render(<ArticleAssistant />)
    await openDemoArticle()

    const body = screen.getByLabelText(/正文 · Markdown/)
    fireEvent.change(body, {
      target: { value: '\n# 冲突中的正文\n\n不要丢。' }
    })
    await userEvent.click(
      screen.getByRole('button', { name: /显式保存到本地/ })
    )

    await waitFor(() => {
      expect(screen.getByText('保存冲突')).toBeInTheDocument()
    })
    expect(body.value).toContain('不要丢。')
    expect(
      screen.getByRole('button', { name: /用当前输入覆盖最新文件/ })
    ).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /读取最新版本/ })
    ).toBeInTheDocument()
  })
})

const AI_SECRET = 'sk-test-ai-secret-marker-1234567890'
const NOTION_SECRET = 'secret_notion-token-marker-abcdefghij'

function redactedState({ ai, notion } = {}) {
  const aiReady = Boolean(ai)
  const notionReady = Boolean(notion)
  return {
    ok: true,
    configured: { ai: aiReady, notion: notionReady },
    ai: aiReady
      ? {
          configured: true,
          endpoint: ai.endpoint,
          model: ai.model,
          protocol: ai.protocol,
          keyConfigured: true,
          connectionTested: false
        }
      : {
          configured: false,
          endpoint: null,
          model: null,
          protocol: null,
          keyConfigured: false,
          connectionTested: false
        },
    notion: notionReady
      ? {
          configured: true,
          dataSourceId: notion.dataSourceId,
          publicSiteUrl: notion.publicSiteUrl,
          tokenConfigured: true,
          connectionTested: false
        }
      : {
          configured: false,
          dataSourceId: null,
          publicSiteUrl: null,
          tokenConfigured: false,
          connectionTested: false
        },
    storage: 'process-memory',
    restartClearsSettings: true,
    connectionTested: false,
    publishReady: false
  }
}

function integrationRoutes() {
  const state = { ai: null, notion: null }
  const posts = []
  global.fetch.mockImplementation((url, options = {}) => {
    if (url === '/api/article-assistant/config' && options.method !== 'POST') {
      return jsonResponse({
        ok: true,
        configured: false,
        configInvalid: false,
        root: null
      })
    }
    if (
      url === '/api/article-assistant/integration-settings' &&
      (options.method || 'GET') === 'GET'
    ) {
      return jsonResponse(redactedState(state))
    }
    if (
      url === '/api/article-assistant/integration-settings' &&
      options.method === 'POST'
    ) {
      const payload = JSON.parse(options.body)
      posts.push(payload)
      if (payload.action === 'clear') {
        state[payload.section] = null
      } else {
        const next = { ...payload.settings }
        delete next.key
        delete next.token
        state[payload.section] = next
      }
      return jsonResponse(redactedState(state))
    }
    throw new Error(`unexpected request: ${url}`)
  })
  return posts
}

async function openSettingsModal() {
  await waitFor(() => {
    expect(screen.getByText('本地草稿（仅本页）')).toBeInTheDocument()
  })
  await userEvent.click(screen.getByRole('button', { name: '设置' }))
  await screen.findByRole('dialog')
}

describe('article assistant integration settings modal', () => {
  test('loads redacted state on open and never renders secrets', async () => {
    global.fetch.mockImplementation(url => {
      if (url === '/api/article-assistant/config') {
        return jsonResponse({ ok: true, configured: false, root: null })
      }
      if (url === '/api/article-assistant/integration-settings') {
        return jsonResponse(
          redactedState({
            ai: {
              endpoint: 'https://ai.example.com/v1/chat/completions',
              model: 'example-model',
              protocol: 'openai-chat',
              key: AI_SECRET
            },
            notion: {
              token: NOTION_SECRET,
              dataSourceId: 'source-123',
              publicSiteUrl: 'https://blog.example.com'
            }
          })
        )
      }
      throw new Error(`unexpected request: ${url}`)
    })

    render(<ArticleAssistant />)
    await openSettingsModal()

    await waitFor(() => {
      expect(screen.getByLabelText(/API 地址/).value).toBe(
        'https://ai.example.com/v1/chat/completions'
      )
    })
    expect(screen.getByLabelText(/^模型/).value).toBe('example-model')
    expect(screen.getByLabelText(/^协议/).value).toBe('openai-chat')
    expect(screen.getByLabelText(/数据源 ID/).value).toBe('source-123')
    expect(screen.getByLabelText(/公开站点地址/).value).toBe(
      'https://blog.example.com'
    )

    // 脱敏：密钥/令牌输入框恒空、type=password，且页面任何位置都不出现密钥。
    const aiKey = screen.getByLabelText(/API 密钥/)
    const notionToken = screen.getByLabelText(/集成令牌/)
    expect(aiKey).toHaveAttribute('type', 'password')
    expect(notionToken).toHaveAttribute('type', 'password')
    expect(aiKey).toHaveAttribute('autocomplete', 'off')
    expect(notionToken).toHaveAttribute('autocomplete', 'off')
    expect(aiKey.value).toBe('')
    expect(notionToken.value).toBe('')

    await userEvent.click(screen.getByRole('button', { name: /清除 AI 设置/ }))
    await waitFor(() => {
      expect(screen.getByText('已清除 AI 的进程内存设置。')).toBeInTheDocument()
    })
    expect(document.body.textContent).not.toContain(AI_SECRET)
    expect(document.body.textContent).not.toContain(NOTION_SECRET)

    // 已保存但未测试的配置，不改动 AI/Notion 行动按钮的禁用状态。
    expect(screen.getByRole('button', { name: /AI 智能填表/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /发布到 Notion/ })).toBeDisabled()
    expect(screen.getAllByText(/未做连接测试/).length).toBeGreaterThanOrEqual(1)
  })

  test('saves AI settings, clears secret inputs and shows configured state', async () => {
    const posts = integrationRoutes()

    render(<ArticleAssistant />)
    await openSettingsModal()
    const aiHeading = screen.getByRole('heading', { name: /AI 配置/ })
    await waitFor(() =>
      expect(within(aiHeading).getByText('未配置')).toBeInTheDocument()
    )

    await userEvent.type(
      screen.getByLabelText(/API 地址/),
      'https://ai.example.com/v1/chat/completions'
    )
    await userEvent.type(screen.getByLabelText(/^模型/), 'example-model')
    await userEvent.type(screen.getByLabelText(/^协议/), 'openai-chat')
    await userEvent.type(screen.getByLabelText(/API 密钥/), AI_SECRET)
    await userEvent.click(screen.getByRole('button', { name: /保存 AI 设置/ }))

    await waitFor(() => {
      expect(screen.getByText('已保存（未测试）')).toBeInTheDocument()
    })

    expect(posts).toHaveLength(1)
    expect(posts[0]).toEqual({
      section: 'ai',
      action: 'save',
      settings: {
        endpoint: 'https://ai.example.com/v1/chat/completions',
        model: 'example-model',
        protocol: 'openai-chat',
        key: AI_SECRET
      }
    })

    // 保存后密钥输入框清空、不回显；非敏感字段保留在脱敏状态中。
    expect(screen.getByLabelText(/API 密钥/).value).toBe('')
    expect(screen.getByLabelText(/API 地址/).value).toBe(
      'https://ai.example.com/v1/chat/completions'
    )
    expect(document.body.textContent).not.toContain(AI_SECRET)
    expect(screen.getByRole('button', { name: /AI 智能填表/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /发布到 Notion/ })).toBeDisabled()
    expect(
      screen.getByText(/AI 设置已保存到进程内存，但未做连接测试/)
    ).toBeInTheDocument()
  })

  test('saves and clears Notion settings via separate POSTs', async () => {
    const posts = integrationRoutes()

    render(<ArticleAssistant />)
    await openSettingsModal()
    await screen.findByRole('dialog')

    await userEvent.type(screen.getByLabelText(/集成令牌/), NOTION_SECRET)
    await userEvent.type(screen.getByLabelText(/数据源 ID/), 'source-123')
    await userEvent.type(
      screen.getByLabelText(/公开站点地址/),
      'https://blog.example.com'
    )
    await userEvent.click(
      screen.getByRole('button', { name: /保存 Notion 设置/ })
    )

    await waitFor(() => {
      expect(screen.getByText('已保存（未测试 / 未授权）')).toBeInTheDocument()
    })
    expect(posts[0]).toEqual({
      section: 'notion',
      action: 'save',
      settings: {
        token: NOTION_SECRET,
        dataSourceId: 'source-123',
        publicSiteUrl: 'https://blog.example.com'
      }
    })
    expect(screen.getByLabelText(/集成令牌/).value).toBe('')
    expect(document.body.textContent).not.toContain(NOTION_SECRET)

    await userEvent.click(
      screen.getByRole('button', { name: /清除 Notion 设置/ })
    )
    await waitFor(() => {
      expect(
        screen.getByText('已清除 Notion 的进程内存设置。')
      ).toBeInTheDocument()
    })
    expect(posts[1]).toEqual({ section: 'notion', action: 'clear' })
    expect(screen.getByLabelText(/数据源 ID/).value).toBe('')
    expect(
      screen.getByText('未配置 / 未授权', { exact: true })
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /发布到 Notion/ })).toBeDisabled()
  })

  test('reloads redacted state each time the modal reopens', async () => {
    const getCalls = []
    global.fetch.mockImplementation((url, options = {}) => {
      if (url === '/api/article-assistant/config') {
        return jsonResponse({ ok: true, configured: false, root: null })
      }
      if (url === '/api/article-assistant/integration-settings') {
        getCalls.push(options.method || 'GET')
        return jsonResponse(
          redactedState({
            ai: {
              endpoint: 'https://ai.example.com/v1/chat/completions',
              model: 'example-model',
              protocol: 'openai-chat',
              key: AI_SECRET
            },
            notion: {
              token: NOTION_SECRET,
              dataSourceId: 'source-123',
              publicSiteUrl: 'https://blog.example.com'
            }
          })
        )
      }
      throw new Error(`unexpected request: ${url}`)
    })

    render(<ArticleAssistant />)
    await openSettingsModal()
    await waitFor(() => expect(getCalls).toEqual(['GET']))
    await waitFor(() =>
      expect(screen.getByLabelText(/API 地址/).value).toBe(
        'https://ai.example.com/v1/chat/completions'
      )
    )

    await userEvent.click(screen.getByRole('button', { name: '关闭设置' }))
    expect(screen.queryByRole('dialog')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: '设置' }))
    await screen.findByRole('dialog')
    await waitFor(() => expect(getCalls).toEqual(['GET', 'GET']))
    await waitFor(() =>
      expect(screen.getByLabelText(/API 地址/).value).toBe(
        'https://ai.example.com/v1/chat/completions'
      )
    )
    expect(screen.getByLabelText(/API 密钥/).value).toBe('')
    // 回归：已配置时保存仍需重新输入密钥，文案不得暗示“留空即不提交”。
    const aiKeyInput = screen.getByLabelText(/API 密钥/)
    expect(aiKeyInput.getAttribute('placeholder')).toBe(
      '已保存密钥不回显；保存时需重新输入完整密钥'
    )
    expect(document.body.textContent).not.toContain('留空则不提交')
    expect(screen.getByText(/四项需同时填写才会保存/)).toBeInTheDocument()
    expect(screen.getByLabelText(/集成令牌/).getAttribute('placeholder')).toBe(
      '已保存令牌不回显；保存时需重新输入完整令牌'
    )
    expect(screen.getByText(/三项需同时填写才会保存/)).toBeInTheDocument()
  })

  test('keeps path settings error separate from integration status', async () => {
    global.fetch.mockImplementation((url, options = {}) => {
      if (
        url === '/api/article-assistant/config' &&
        options.method === 'POST'
      ) {
        return jsonResponse(
          {
            ok: false,
            error: 'invalid_path',
            message: '目录不存在或不合法。'
          },
          400
        )
      }
      if (url === '/api/article-assistant/config') {
        return jsonResponse({ ok: true, configured: false, root: null })
      }
      if (url === '/api/article-assistant/integration-settings') {
        return jsonResponse(redactedState())
      }
      throw new Error(`unexpected request: ${url}`)
    })

    render(<ArticleAssistant />)
    await openSettingsModal()
    await screen.findByRole('dialog')

    await userEvent.type(
      screen.getByLabelText(/本地绝对路径/),
      'D:\\not-allowed'
    )
    await userEvent.click(screen.getByRole('button', { name: /保存并刷新/ }))

    await waitFor(() => {
      expect(screen.getByText('目录不存在或不合法。')).toBeInTheDocument()
    })
    // 路径错误只出现在目录分组；集成区不应被当作失败。
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByText(/读取集成设置状态失败/)).toBeNull()
    const aiHeading = screen.getByRole('heading', { name: /AI 配置/ })
    expect(within(aiHeading).getByText('未配置')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /保存 AI 设置/ })).toBeEnabled()
  })
})
