import Head from 'next/head'
import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { formatArticleText } from '@/lib/article-auto-format'
import css from '@/styles/article-assistant.module.css'
import {
  buildArticle,
  isValidDate,
  normalizeFields,
  normalizeTags,
  parseArticle
} from '@/components/article-assistant/article-document'

const EMPTY_FORM = {
  title: '',
  slug: '',
  summary: '',
  date: '',
  category: '',
  tags: '',
  cover: ''
}

const EMPTY_AI_FORM = {
  endpoint: '',
  model: '',
  protocol: '',
  key: ''
}

const EMPTY_NOTION_FORM = {
  token: '',
  dataSourceId: '',
  publicSiteUrl: ''
}

// 集成设置只存在当前服务进程内存：GET 只返回脱敏状态，保存/清除各自 POST 一组。
// 本地目录路径（/config）与集成设置（/integration-settings）是两套独立状态，不能互相当成对方失败。
function emptyIntegration() {
  return {
    status: 'idle',
    error: '',
    data: null
  }
}

function integrationView(data) {
  return {
    ai: {
      configured: Boolean(data?.ai?.configured),
      endpoint: data?.ai?.endpoint || '',
      model: data?.ai?.model || '',
      protocol: data?.ai?.protocol || '',
      keyConfigured: Boolean(data?.ai?.keyConfigured)
    },
    notion: {
      configured: Boolean(data?.notion?.configured),
      dataSourceId: data?.notion?.dataSourceId || '',
      publicSiteUrl: data?.notion?.publicSiteUrl || '',
      tokenConfigured: Boolean(data?.notion?.tokenConfigured)
    }
  }
}

// GET 只返回非敏感字段；密钥/令牌永远留空，重开或保存后都不回填。
function integrationForms(data) {
  const view = integrationView(data)
  return {
    ai: {
      endpoint: view.ai.endpoint,
      model: view.ai.model,
      protocol: view.ai.protocol,
      key: ''
    },
    notion: {
      token: '',
      dataSourceId: view.notion.dataSourceId,
      publicSiteUrl: view.notion.publicSiteUrl
    }
  }
}

const SOURCE_META = {
  file: { label: '文件字段', tone: 'file' },
  user: { label: '用户修改', tone: 'user' },
  body: { label: '正文提取', tone: 'body' },
  rule: { label: '本地规则', tone: 'rule' },
  ai: { label: 'AI 生成', tone: 'ai' },
  missing: { label: '未填', tone: 'missing' }
}

async function requestJson(url, options) {
  const response = await fetch(url, {
    cache: 'no-store',
    credentials: 'same-origin',
    ...options
  })
  let data = null
  try {
    data = await response.json()
  } catch (error) {
    data = null
  }
  if (!response.ok || !data || data.ok !== true) {
    const error = new Error(
      (data && data.message) || `请求失败（HTTP ${response.status}）。`
    )
    error.status = response.status
    error.data = data
    throw error
  }
  return data
}

function formFromFields(fields) {
  return {
    title: fields.title || '',
    slug: fields.slug || '',
    summary: fields.summary || '',
    date: fields.date || '',
    category: fields.category || '',
    tags: Array.isArray(fields.tags)
      ? fields.tags.join(', ')
      : fields.tags || '',
    cover: fields.cover || ''
  }
}

function formToFields(form) {
  return {
    title: form.title,
    slug: form.slug,
    summary: form.summary,
    date: form.date,
    category: form.category,
    tags: form.tags,
    cover: form.cover
  }
}

function hasValue(key, value) {
  if (key === 'tags') return normalizeTags(value).length > 0
  return String(value || '').trim() !== ''
}

function loadedSources(form) {
  const next = {}
  for (const key of Object.keys(form)) {
    next[key] = hasValue(key, form[key]) ? 'file' : 'missing'
  }
  return next
}

function formatDate(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

function SourceTag({ source, filled }) {
  const meta = filled
    ? SOURCE_META[source] || SOURCE_META.file
    : SOURCE_META.missing
  return (
    <span className={`${css.sourceTag} ${css[meta.tone]}`}>{meta.label}</span>
  )
}

function Field({ id, label, source, filled, wide, children, hint, error }) {
  return (
    <div
      className={`${css.field} ${wide ? css.wide2 : ''} ${
        error ? css.fieldError : ''
      }`}
    >
      <label className={css.fieldLabel} htmlFor={id}>
        <span className={css.fieldName}>{label}</span>
        <SourceTag source={source} filled={filled} />
      </label>
      {children}
      {error ? (
        <p className={css.fieldErrorText} role='alert'>
          {error}
        </p>
      ) : hint ? (
        <p className={css.fieldHint}>{hint}</p>
      ) : null}
    </div>
  )
}

function ArticleAssistant() {
  const [config, setConfig] = useState({
    loading: true,
    configured: false,
    root: null,
    invalid: false,
    error: ''
  })
  const [articleList, setArticleList] = useState({
    loading: false,
    error: '',
    items: []
  })
  const [dir, setDir] = useState('')
  const [documentState, setDocumentState] = useState({
    status: 'idle',
    parsed: null,
    hash: null,
    updatedAt: null,
    error: ''
  })
  const [fields, setFields] = useState(EMPTY_FORM)
  const [sources, setSources] = useState({})
  const [body, setBody] = useState('')
  const [dirty, setDirty] = useState(false)
  const [save, setSave] = useState({
    status: 'idle',
    message: '',
    conflictHash: null
  })
  const [prefillNote, setPrefillNote] = useState('')
  const [moreOpen, setMoreOpen] = useState(false)
  const [notice, setNotice] = useState('')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [pathInput, setPathInput] = useState('')
  const [settingsSaving, setSettingsSaving] = useState(false)
  const [settingsError, setSettingsError] = useState('')
  const [integration, setIntegration] = useState(emptyIntegration)
  const [integrationBusy, setIntegrationBusy] = useState(null)
  const [integrationErrors, setIntegrationErrors] = useState({
    ai: '',
    notion: ''
  })
  const [integrationNotes, setIntegrationNotes] = useState({
    ai: '',
    notion: ''
  })
  const [aiForm, setAiForm] = useState(EMPTY_AI_FORM)
  const [notionForm, setNotionForm] = useState(EMPTY_NOTION_FORM)
  const integrationData = integrationView(integration.data)
  // 服务端 env 配置状态（AI 填表 / 发布按钮是否可用）。密钥永不进浏览器。
  const [serverStatus, setServerStatus] = useState({
    status: 'idle',
    data: null
  })
  const [aiFillBusy, setAiFillBusy] = useState(false)
  const [publishBusy, setPublishBusy] = useState(false)

  const documentRequest = useRef(0)
  const fieldsRef = useRef(EMPTY_FORM)
  const bodyRef = useRef('')

  const applyFields = useCallback(value => {
    fieldsRef.current = value
    setFields(value)
  }, [])

  const applyBody = useCallback(value => {
    bodyRef.current = value
    setBody(value)
  }, [])

  const loadConfig = useCallback(async () => {
    setConfig(current => ({ ...current, loading: true, error: '' }))
    try {
      const data = await requestJson('/api/article-assistant/config')
      const next = {
        loading: false,
        configured: Boolean(data.configured),
        root: data.root || null,
        invalid: Boolean(data.configInvalid),
        error: ''
      }
      setConfig(next)
      setPathInput(next.root || '')
      return next
    } catch (error) {
      setConfig({
        loading: false,
        configured: false,
        root: null,
        invalid: false,
        error: error.message
      })
      return null
    }
  }, [])

  const loadArticleList = useCallback(async () => {
    setArticleList(current => ({ ...current, loading: true, error: '' }))
    try {
      const data = await requestJson('/api/article-assistant/list')
      setArticleList({
        loading: false,
        error: '',
        items: Array.isArray(data.articles) ? data.articles : []
      })
      return data
    } catch (error) {
      setArticleList({ loading: false, error: error.message, items: [] })
      return null
    }
  }, [])

  useEffect(() => {
    let active = true
    const run = async () => {
      const current = await loadConfig()
      if (active && current?.configured) await loadArticleList()
    }
    run()
    return () => {
      active = false
    }
  }, [loadConfig, loadArticleList])

  const loadServerStatus = useCallback(async () => {
    setServerStatus(current => ({ ...current, status: 'loading' }))
    try {
      // 该接口在公网需要密码门；未解锁时只让按钮保持不可用，不弹错。
      const data = await requestJson('/api/article-assistant/server-status')
      setServerStatus({ status: 'ready', data })
      return data
    } catch (error) {
      setServerStatus({ status: 'unavailable', data: null })
      return null
    }
  }, [])

  useEffect(() => {
    loadServerStatus()
  }, [loadServerStatus])

  useEffect(() => {
    if (!dirty) return undefined
    const handler = event => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [dirty])

  const unbindDocument = useCallback(() => {
    setDir('')
    setDocumentState({
      status: 'idle',
      parsed: null,
      hash: null,
      updatedAt: null,
      error: ''
    })
    setSave({ status: 'idle', message: '', conflictHash: null })
    applyFields(EMPTY_FORM)
    applyBody('')
    setSources({})
    setDirty(false)
    setPrefillNote('')
  }, [applyBody, applyFields])

  const loadDocument = useCallback(
    async (targetDir, { force = false } = {}) => {
      if (!targetDir) return
      if (
        !force &&
        dirty &&
        !window.confirm(
          '当前修改尚未保存，打开另一篇文章会丢弃这些修改。继续？'
        )
      ) {
        return
      }

      const requestId = ++documentRequest.current
      setDir(targetDir)
      applyFields(EMPTY_FORM)
      applyBody('')
      setSources({})
      setDocumentState({
        status: 'loading',
        parsed: null,
        hash: null,
        updatedAt: null,
        error: ''
      })
      setSave({ status: 'idle', message: '', conflictHash: null })
      setPrefillNote('')

      try {
        const data = await requestJson(
          `/api/article-assistant/document?dir=${encodeURIComponent(targetDir)}`
        )
        if (requestId !== documentRequest.current) return
        const markdown = data.document?.markdown
        const parsed = parseArticle(
          typeof markdown === 'string' ? markdown : ''
        )
        if (!parsed.ok) {
          setDocumentState({
            status: 'error',
            parsed: null,
            hash: data.document?.hash || null,
            updatedAt: data.document?.updatedAt || null,
            error: `无法解析 article.md：${parsed.reason}`
          })
          setSources({})
          applyFields(EMPTY_FORM)
          applyBody('')
          setDirty(false)
          return
        }

        const form = formFromFields(parsed.fields)
        applyFields(form)
        setSources(loadedSources(form))
        applyBody(parsed.body)
        setDirty(false)
        setDocumentState({
          status: 'ready',
          parsed,
          hash: data.document.hash,
          updatedAt: data.document.updatedAt || null,
          error: ''
        })
      } catch (error) {
        if (requestId !== documentRequest.current) return
        setDocumentState({
          status: 'error',
          parsed: null,
          hash: null,
          updatedAt: null,
          error: error.message
        })
        setSources({})
        applyFields(EMPTY_FORM)
        applyBody('')
        setDirty(false)
      }
    },
    [applyBody, applyFields, dirty]
  )

  const selectArticle = event => {
    const nextDir = event.target.value
    if (!nextDir) {
      unbindDocument()
      return
    }
    loadDocument(nextDir)
  }

  const updateField = (key, value) => {
    applyFields({ ...fieldsRef.current, [key]: value })
    setSources(current => ({
      ...current,
      [key]: hasValue(key, value) ? 'user' : 'missing'
    }))
    setDirty(true)
    setSave(current =>
      current.status === 'saved'
        ? { status: 'idle', message: '', conflictHash: null }
        : current
    )
  }

  const updateBody = value => {
    applyBody(value)
    setDirty(true)
    setSave(current =>
      current.status === 'saved'
        ? { status: 'idle', message: '', conflictHash: null }
        : current
    )
  }

  // 页面内自动排版：只补结构、不改措辞，结果仍可继续编辑。
  const runAutoFormat = () => {
    const { body: formatted, changed, stats } = formatArticleText(bodyRef.current)
    if (!formatted.trim()) {
      setNotice('正文是空的，先粘贴内容再排版。')
      return
    }
    if (!changed) {
      setNotice('正文结构已经很规整，没有需要调整的地方。')
      return
    }
    applyBody(formatted)
    setDirty(true)
    setSave(current =>
      current.status === 'saved'
        ? { status: 'idle', message: '', conflictHash: null }
        : current
    )
    setNotice(
      `自动排版完成：${stats.paragraphs} 段 / ${stats.headings} 个标题 / ${stats.lists} 条列表 / ${stats.quotes} 处引用。请检查后微调。`
    )
  }

  const runOfflinePrefill = async () => {
    setPrefillNote('正在本机生成离线字段草稿…')
    try {
      // 预填 API 只接受 string[] tags，表单里是逗号分隔的文本，这里单独转换；
      // 本地保存仍走 formToFields，保持原有行为。
      const requestFields = formToFields(fieldsRef.current)
      requestFields.tags = normalizeTags(fieldsRef.current.tags)
      const response = await requestJson('/api/article-assistant/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          body: bodyRef.current,
          fields: requestFields
        })
      })
      const result = response.draft
      const nextFields = { ...fieldsRef.current }
      const nextSources = {}
      let count = 0
      for (const [key, field] of Object.entries(result?.fields || {})) {
        if (!Object.prototype.hasOwnProperty.call(nextFields, key)) continue
        const isEmpty = !hasValue(key, nextFields[key])
        if (!isEmpty || field?.value === null || field?.value === undefined)
          continue
        const value = Array.isArray(field.value)
          ? field.value.join(', ')
          : String(field.value)
        nextFields[key] = value
        nextSources[key] =
          field.source === 'generated'
            ? 'rule'
            : field.source === 'body-h1'
              ? 'body'
              : field.source
        count += 1
      }
      if (count > 0) {
        applyFields(nextFields)
        setSources(current => ({ ...current, ...nextSources }))
        setDirty(true)
        setPrefillNote(
          `本地字段草稿已补充 ${count} 项；未调用 AI，手填字段未覆盖，请检查后再保存。`
        )
      } else {
        setPrefillNote('没有可补充的空字段；未调用 AI，也未覆盖现有值。')
      }
      setSave(current =>
        current.status === 'saved'
          ? { status: 'idle', message: '', conflictHash: null }
          : current
      )
    } catch (error) {
      setPrefillNote(`无法生成本地字段草稿：${error.message}`)
    }
  }

  // AI 自动填表：服务端持密钥调模型，浏览器只发正文/字段，只回白名单字段。
  const runAiFill = async () => {
    if (aiFillBusy) return
    if (!bodyRef.current.trim()) {
      setPrefillNote('正文是空的，先粘贴内容再让 AI 填表。')
      return
    }
    setAiFillBusy(true)
    setPrefillNote('正在让 AI 生成字段草稿…')
    try {
      const requestFields = formToFields(fieldsRef.current)
      requestFields.tags = normalizeTags(fieldsRef.current.tags)
      const data = await requestJson('/api/article-assistant/ai-fill', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: bodyRef.current, fields: requestFields })
      })
      const nextFields = { ...fieldsRef.current }
      const nextSources = {}
      let count = 0
      for (const key of ['title', 'summary', 'category', 'tags']) {
        const value = data.fields && data.fields[key]
        if (value === undefined || value === null) continue
        if (hasValue(key, nextFields[key])) continue // 手填字段不覆盖
        nextFields[key] = Array.isArray(value) ? value.join(', ') : String(value)
        nextSources[key] = 'ai'
        count += 1
      }
      if (count > 0) {
        applyFields(nextFields)
        setSources(current => ({ ...current, ...nextSources }))
        setDirty(true)
        setPrefillNote(`AI 已补充 ${count} 项字段；手填字段未被覆盖，请检查后再保存。`)
      } else {
        setPrefillNote('AI 返回了结果，但所有字段都已填写，未覆盖任何内容。')
      }
    } catch (error) {
      setPrefillNote(`AI 填表失败：${error.message}`)
    } finally {
      setAiFillBusy(false)
    }
  }

  // 显式发布：服务端持 token 写入 Notion；浏览器只发字段与正文。
  const runPublish = async () => {
    if (publishBusy) return
    if (!dir || documentState.status !== 'ready') {
      setNotice('请先打开一篇已有文章，再发布到 Notion。')
      return
    }
    if (!isValidDate(fields.date)) {
      setNotice('日期需为有效的 YYYY-MM-DD，未发布。')
      return
    }
    if (!window.confirm('将把当前正文与字段写入 Notion 目标库并创建页面，继续？')) {
      return
    }
    setPublishBusy(true)
    setNotice('正在发布到 Notion…')
    try {
      const requestFields = formToFields(fieldsRef.current)
      requestFields.tags = normalizeTags(fieldsRef.current.tags)
      const data = await requestJson('/api/article-assistant/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: requestFields, body: bodyRef.current })
      })
      setNotice(
        data.pageUrl
          ? `已发布到 Notion：${data.pageUrl}`
          : '已创建 Notion 页面。'
      )
    } catch (error) {
      setNotice(`发布失败：${error.message}`)
    } finally {
      setPublishBusy(false)
    }
  }

  const applySaved = useCallback(
    (data, markdown) => {
      const parsed = parseArticle(markdown)
      const normalized = normalizeFields(fieldsRef.current)
      const nextForm = formFromFields(normalized)
      applyFields(nextForm)
      applyBody(
        markdown === undefined
          ? bodyRef.current
          : parsed.ok
            ? parsed.body
            : bodyRef.current
      )
      if (parsed.ok) {
        setDocumentState({
          status: 'ready',
          parsed,
          hash: data.document.hash,
          updatedAt: data.document.updatedAt || null,
          error: ''
        })
      } else {
        setDocumentState(current => ({
          ...current,
          hash: data.document.hash,
          updatedAt: data.document.updatedAt || null
        }))
      }
      setDirty(false)
      setSave({
        status: 'saved',
        message: data.note || '已保存到本机 article.md。',
        conflictHash: null
      })
      loadArticleList()
    },
    [applyBody, applyFields, loadArticleList]
  )

  const postDocument = useCallback(
    async (baseHash, { overwrite = false } = {}) => {
      if (!dir || documentState.status !== 'ready') {
        setNotice('请先打开一篇已有文章；新建文章目录尚未接通。')
        return
      }
      if (!isValidDate(fields.date)) {
        setSave({
          status: 'error',
          message: '日期需为有效的 YYYY-MM-DD，未保存。',
          conflictHash: null
        })
        return
      }

      const built = buildArticle({
        parsed: documentState.parsed,
        fields: formToFields(fields),
        body
      })
      if (!built.ok) {
        setSave({ status: 'error', message: built.reason, conflictHash: null })
        return
      }

      if (
        overwrite &&
        !window.confirm(
          '将用当前输入覆盖磁盘上最新的 article.md。此操作由你显式确认，不会自动执行。继续？'
        )
      ) {
        return
      }

      setSave({
        status: 'saving',
        message: overwrite ? '正在以最新文件为基线覆盖保存…' : '正在保存…',
        conflictHash: null
      })

      try {
        const data = await requestJson('/api/article-assistant/document', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            dir,
            markdown: built.markdown,
            baseHash
          })
        })
        applySaved(data, built.markdown)
      } catch (error) {
        if (error.status === 409 && error.data?.error === 'conflict') {
          setSave({
            status: 'conflict',
            message:
              '磁盘上的 article.md 已被其他程序修改。你的输入仍保留，未自动覆盖。',
            conflictHash: error.data.currentHash || null
          })
          return
        }
        setSave({
          status: 'error',
          message: error.message,
          conflictHash: null
        })
      }
    },
    [applySaved, body, dir, documentState, fields]
  )

  const handleSubmit = event => {
    event.preventDefault()
    if (save.status === 'saving') return
    postDocument(documentState.hash)
  }

  const reloadLatest = async () => {
    if (
      !window.confirm('读取最新版本会替换当前输入。你的当前输入将丢失，继续？')
    ) {
      return
    }
    await loadDocument(dir, { force: true })
  }

  const loadIntegration = useCallback(async () => {
    setIntegration(current => ({ ...current, status: 'loading', error: '' }))
    try {
      const data = await requestJson(
        '/api/article-assistant/integration-settings'
      )
      const forms = integrationForms(data)
      setIntegration({ status: 'ready', error: '', data })
      setAiForm(forms.ai)
      setNotionForm(forms.notion)
      return data
    } catch (error) {
      setIntegration({ status: 'error', error: error.message, data: null })
      return null
    }
  }, [])

  const openSettings = () => {
    setPathInput(config.root || '')
    setSettingsError('')
    setIntegrationErrors({ ai: '', notion: '' })
    setIntegrationNotes({ ai: '', notion: '' })
    setSettingsOpen(true)
    // 每次打开都重新读取脱敏状态；secret 不回填，保存后也不会回显。
    loadIntegration()
  }

  const updateIntegrationForm = (section, key, value) => {
    if (section === 'ai') {
      setAiForm(current => ({ ...current, [key]: value }))
    } else {
      setNotionForm(current => ({ ...current, [key]: value }))
    }
  }

  const submitIntegration = async (section, action) => {
    if (integrationBusy) return
    setIntegrationBusy(section)
    setIntegrationErrors(current => ({ ...current, [section]: '' }))
    setIntegrationNotes(current => ({ ...current, [section]: '' }))

    const label = section === 'ai' ? 'AI' : 'Notion'
    const payload =
      action === 'clear'
        ? { section, action }
        : {
            section,
            action,
            settings: section === 'ai' ? { ...aiForm } : { ...notionForm }
          }

    try {
      const data = await requestJson(
        '/api/article-assistant/integration-settings',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload)
        }
      )
      const forms = integrationForms(data)
      setIntegration({ status: 'ready', error: '', data })
      // 保存/清除后按服务端脱敏结果重置表单：密钥/令牌输入框恒为空。
      if (section === 'ai') {
        setAiForm(forms.ai)
      } else {
        setNotionForm(forms.notion)
      }
      setIntegrationNotes(current => ({
        ...current,
        [section]:
          action === 'clear'
            ? `已清除 ${label} 的进程内存设置。`
            : `已保存 ${label} 设置到当前服务进程内存；密钥不会回显，重启即清除。`
      }))
    } catch (error) {
      setIntegrationErrors(current => ({
        ...current,
        [section]: error.message
      }))
    } finally {
      setIntegrationBusy(null)
    }
  }

  const submitPath = async value => {
    if (settingsSaving) return
    setSettingsSaving(true)
    setSettingsError('')
    try {
      await requestJson('/api/article-assistant/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: String(value).trim() })
      })
      const next = await loadConfig()
      unbindDocument()
      if (next?.configured) {
        await loadArticleList()
        setNotice(
          '本地目录已保存；当前草稿仍保留在页面内，打开文章后才能显式写盘。'
        )
      } else {
        setArticleList({ loading: false, error: '', items: [] })
        setNotice('已清除本地目录配置；当前草稿仍保留在页面内。')
      }
      setSettingsOpen(false)
    } catch (error) {
      setSettingsError(error.message)
    } finally {
      setSettingsSaving(false)
    }
  }

  const dateError =
    fields.date && !isValidDate(fields.date)
      ? '日期需为有效的 YYYY-MM-DD。'
      : ''
  const canSave =
    documentState.status === 'ready' &&
    !dateError &&
    save.status !== 'saving' &&
    save.status !== 'conflict'
  const saveState =
    save.status !== 'idle' ? save.status : dirty ? 'dirty' : 'idle'
  const bodyCount = useMemo(() => Array.from(body || '').length, [body])
  const sourceFor = key => sources[key] || 'missing'
  const filledFor = key => hasValue(key, fields[key])

  return (
    <>
      <Head>
        <title>文章发布助手 · 单篇编辑</title>
        <meta
          name='description'
          content='本机单篇文章编辑：直接写正文、检查字段并显式保存；AI 与 Notion 未接通。'
        />
        <meta name='robots' content='noindex, nofollow' />
        <meta name='viewport' content='width=device-width, initial-scale=1' />
      </Head>
      <main className={css.shell}>
        <header className={css.topbar}>
          <Link
            className={css.brand}
            href='/article-assistant'
            aria-label='文章发布助手首页'
          >
            <span className={css.brandMark}>A</span>
            <span>
              文章发布助手
              <small>本机单篇 · 未连接</small>
            </span>
          </Link>
          <div className={css.topActions}>
            <span className={css.localPill}>
              <i />
              仅本机
            </span>
            <button className={css.ghostButton} onClick={openSettings}>
              设置
            </button>
          </div>
        </header>

        <section className={css.intro}>
          <p className={css.eyebrow}>SINGLE ARTICLE / LOCAL EDITOR</p>
          <h1>粘贴正文，补充字段，发布一次。</h1>
          <p className={css.lede}>
            正文可直接在下方编辑。字段先用本地规则预填，再由你检查修改；保存只在显式点击后写入本机
            article.md。
          </p>
        </section>

        <section className={css.articleBar} aria-label='可选的本地文章'>
          <label className={css.articleSelect}>
            <span>可选：打开已有 article.md</span>
            <select
              value={dir}
              onChange={selectArticle}
              disabled={!config.configured || articleList.loading}
            >
              <option value=''>
                {config.loading
                  ? '正在读取本机配置…'
                  : config.configured
                    ? '不打开也可以直接编辑正文…'
                    : '未配置本地目录（不影响编辑）'}
              </option>
              {articleList.items.map(item => (
                <option key={item.dir} value={item.dir}>
                  {item.title || item.dir} · {item.dir}
                </option>
              ))}
            </select>
          </label>
          <span className={css.articleState}>
            {documentState.status === 'ready'
              ? `已打开 ${dir}${
                  documentState.updatedAt
                    ? ` · ${formatDate(documentState.updatedAt)}`
                    : ''
                }`
              : documentState.status === 'loading'
                ? '正在读取 article.md…'
                : documentState.status === 'error'
                  ? '读取 article.md 失败'
                  : '本地草稿：仅当前页面，未写盘'}
          </span>
          {!config.configured && !config.loading ? (
            <button className={css.linkButton} onClick={openSettings}>
              配置目录（可选）
            </button>
          ) : null}
          {articleList.error ? (
            <span className={css.articleError} role='alert'>
              {articleList.error}
            </span>
          ) : null}
        </section>

        <form className={css.panel} onSubmit={handleSubmit} noValidate>
          <div className={css.formBody}>
            <div className={css.grid}>
              <Field
                id='article-title'
                label='标题'
                source={sourceFor('title')}
                filled={filledFor('title')}
                wide
              >
                <input
                  id='article-title'
                  className={css.fieldInput}
                  value={fields.title}
                  onChange={event => updateField('title', event.target.value)}
                  placeholder='可留空，由本地预填从正文一级标题提取'
                  autoComplete='off'
                />
              </Field>

              <Field
                id='article-slug'
                label='slug'
                source={sourceFor('slug')}
                filled={filledFor('slug')}
                hint='仅填入本地规则结果，未登记、未核验唯一性。'
              >
                <input
                  id='article-slug'
                  className={css.fieldInput}
                  value={fields.slug}
                  onChange={event => updateField('slug', event.target.value)}
                  placeholder='例如 my-first-post'
                  autoComplete='off'
                  spellCheck='false'
                />
              </Field>

              <Field
                id='article-summary'
                label='摘要'
                source={sourceFor('summary')}
                filled={filledFor('summary')}
                wide
              >
                <input
                  id='article-summary'
                  className={css.fieldInput}
                  value={fields.summary}
                  onChange={event => updateField('summary', event.target.value)}
                  placeholder='可留空，由本地预填从正文第一段摘录'
                  autoComplete='off'
                />
              </Field>

              <Field
                id='article-date'
                label='日期'
                source={sourceFor('date')}
                filled={filledFor('date')}
                error={dateError}
              >
                <input
                  id='article-date'
                  className={css.fieldInput}
                  type='date'
                  value={fields.date}
                  onChange={event => updateField('date', event.target.value)}
                />
              </Field>

              <button
                className={css.moreToggle}
                type='button'
                aria-expanded={moreOpen}
                aria-controls='article-more-fields'
                onClick={() => setMoreOpen(open => !open)}
              >
                <span aria-hidden='true'>{moreOpen ? '▾' : '▸'}</span>
                更多字段
                <span className={css.moreCount}>分类 / 标签 / 封面</span>
              </button>

              <div
                id='article-more-fields'
                className={css.moreFields}
                data-open={moreOpen ? 'true' : 'false'}
              >
                <Field
                  id='article-category'
                  label='分类'
                  source={sourceFor('category')}
                  filled={filledFor('category')}
                >
                  <input
                    id='article-category'
                    className={css.fieldInput}
                    value={fields.category}
                    onChange={event =>
                      updateField('category', event.target.value)
                    }
                    placeholder='例如 技术随笔；目标库映射待配置'
                    autoComplete='off'
                  />
                </Field>

                <Field
                  id='article-tags'
                  label='标签'
                  source={sourceFor('tags')}
                  filled={filledFor('tags')}
                  hint='用逗号分隔；不会自动猜测。'
                >
                  <input
                    id='article-tags'
                    className={css.fieldInput}
                    value={fields.tags}
                    onChange={event => updateField('tags', event.target.value)}
                    placeholder='例如 写作, 本地工具'
                    autoComplete='off'
                  />
                </Field>

                <Field
                  id='article-cover'
                  label='封面 URL'
                  source={sourceFor('cover')}
                  filled={filledFor('cover')}
                >
                  <input
                    id='article-cover'
                    className={css.fieldInput}
                    value={fields.cover}
                    onChange={event => updateField('cover', event.target.value)}
                    placeholder='可选；只记录文本，不上传、不加载'
                    autoComplete='off'
                    spellCheck='false'
                  />
                </Field>
              </div>
            </div>
          </div>

          <div className={css.actions}>
            <div className={css.actionGroup}>
              <button
                className={css.button}
                type='button'
                onClick={runOfflinePrefill}
              >
                离线 draft 预填
              </button>
              <span className={css.actionNote}>
                只补空字段、按正文确定性提取，不是 AI；与本地 metadata-draft
                同规则。
              </span>
              <button
                className={css.button}
                type='button'
                onClick={runAiFill}
                disabled={aiFillBusy || !serverStatus.data?.ai?.configured}
                title={
                  serverStatus.data?.ai?.configured
                    ? '用服务端 AI 自动补全空字段；手填字段不会被覆盖'
                    : '服务端尚未配置 AI 环境变量'
                }
              >
                {aiFillBusy ? 'AI 填表中…' : 'AI 智能填表'}
              </button>
              <span className={css.actionNote}>
                {serverStatus.data?.ai?.configured
                  ? '密钥保存在服务端环境变量，浏览器不接触；只补空字段，不改你的措辞。'
                  : '需在 Vercel 配置 ARTICLE_AI_ENDPOINT 与 ARTICLE_AI_KEY 后可用。'}
              </span>
            </div>

            <div className={css.actionGroup}>
              <span className={css.publishNote}>
                {serverStatus.data?.notion?.configured
                  ? 'Notion 凭据保存在服务端环境变量；发布会先校验目标库结构，不匹配即拒绝。'
                  : '需在 Vercel 配置 NOTION_PUBLISH_TOKEN 与 NOTION_DATABASE_ID 后可用。'}
              </span>
              <button
                className={css.publishButton}
                type='button'
                onClick={runPublish}
                disabled={
                  publishBusy ||
                  !serverStatus.data?.notion?.configured ||
                  documentState.status !== 'ready'
                }
                title={
                  serverStatus.data?.notion?.configured
                    ? '把当前正文与字段写入 Notion 目标库'
                    : '服务端尚未配置 Notion 环境变量'
                }
              >
                {publishBusy ? '发布中…' : '发布到 Notion'}
              </button>
              <button
                className={css.primaryButton}
                type='submit'
                disabled={!canSave}
                title={
                  documentState.status === 'ready'
                    ? '显式写入所选本机 article.md'
                    : '可选动作：配置目录并打开 article.md 后才能写盘；不影响编辑与检查字段'
                }
              >
                {save.status === 'saving'
                  ? '保存中…'
                  : documentState.status === 'ready'
                    ? '显式保存到本地'
                    : '保存到本地（可选）'}
              </button>
            </div>
          </div>

          <div
            className={css.saveStatus}
            data-state={saveState}
            aria-live='polite'
          >
            <div className={css.statusHead}>
              <span className={css.statusDot} aria-hidden='true' />
              <strong>
                {save.status === 'saved'
                  ? '已保存到本机'
                  : save.status === 'saving'
                    ? '正在保存'
                    : save.status === 'conflict'
                      ? '保存冲突'
                      : save.status === 'error'
                        ? '保存失败'
                        : documentState.status === 'ready'
                          ? dirty
                            ? '有未保存的修改'
                            : '尚未修改'
                          : dirty
                            ? '本地草稿 · 有未保存的修改'
                            : '本地草稿（仅本页）'}
              </strong>
            </div>
            <p className={css.statusBody}>
              {save.message ||
                (documentState.status === 'ready'
                  ? '显式保存只会写入本机 article.md；不自动写盘、不提交、不发布。'
                  : '正文和字段可直接编辑并检查，当前内容只在本页内存中。配置目录并打开 article.md 后，写出是可选动作；AI 与 Notion 仍待接通。')}
            </p>
            {documentState.status === 'error' ? (
              <p className={css.statusBody} role='alert'>
                {documentState.error}
              </p>
            ) : null}
            {save.status === 'conflict' ? (
              <div className={css.statusActions}>
                <button
                  className={css.linkButton}
                  type='button'
                  onClick={reloadLatest}
                >
                  读取最新版本（会替换当前输入）
                </button>
                <button
                  className={css.linkButton}
                  type='button'
                  disabled={!save.conflictHash}
                  onClick={() =>
                    postDocument(save.conflictHash, { overwrite: true })
                  }
                >
                  用当前输入覆盖最新文件
                </button>
              </div>
            ) : null}
          </div>
        </form>

        {prefillNote ? (
          <div className={css.prefillNote} role='status'>
            {prefillNote}
          </div>
        ) : null}

        <section className={css.editorSection}>
          <div className={css.editorHead}>
            <label className={css.editorLabel} htmlFor='article-body'>
              正文 · Markdown
            </label>
            <div className={css.editorHeadActions}>
              <span className={css.editorMeta}>{bodyCount} 字</span>
              <button
                className={css.button}
                type='button'
                onClick={runAutoFormat}
                title='自动断段、识别标题/列表/引用，不改你的措辞'
              >
                自动排版
              </button>
            </div>
          </div>
          <p className={css.editorHint}>
            从公众号/网页复制一整段贴进来，点「自动排版」即可自动分段并识别标题、列表、引用和代码块；结果可直接改。
          </p>
          <div className={css.editorWrap}>
            <textarea
              id='article-body'
              className={css.editor}
              value={body}
              onChange={event => updateBody(event.target.value)}
              spellCheck='false'
              placeholder='在此粘贴或撰写正文。以 # 一级标题开头时，本地预填可提取标题；代码块中的标题不会被误判。'
            />
          </div>
          <p className={css.editorHint}>
            正文与字段可直接编辑、检查和本地预填；写盘是可选动作，需先配置目录并打开
            article.md。AI 与 Notion 仍未接通。
          </p>
        </section>

        <footer className={css.footer}>
          本机单篇文章编辑
          <span>
            不读取真实凭据、不调用真实 AI、不写入 Notion、不自动保存。
          </span>
        </footer>

        {notice ? (
          <div className={css.toast} role='status'>
            {notice}
            <button aria-label='关闭提示' onClick={() => setNotice('')}>
              ×
            </button>
          </div>
        ) : null}

        {settingsOpen ? (
          <div
            className={css.modalBackdrop}
            role='presentation'
            onMouseDown={event => {
              if (event.target === event.currentTarget && !settingsSaving) {
                setSettingsOpen(false)
              }
            }}
          >
            <section
              className={css.modal}
              role='dialog'
              aria-modal='true'
              aria-labelledby='settings-title'
            >
              <div className={css.modalHead}>
                <div>
                  <span className={css.eyebrow}>SECONDARY SETTINGS</span>
                  <h2 id='settings-title'>设置</h2>
                </div>
                <button
                  className={css.close}
                  onClick={() => !settingsSaving && setSettingsOpen(false)}
                  aria-label='关闭设置'
                  disabled={settingsSaving}
                >
                  ×
                </button>
              </div>
              <p className={css.modalIntro}>
                这里只放次级配置，不占用写作主流程。AI 与 Notion
                设置只保存在当前服务进程内存，重启即清除；页面不显示、不回显任何密钥，也不做连接测试。
              </p>

              <div className={css.settingGroup}>
                <h3>
                  本地待发布目录（可选）
                  <span className={css.settingPill}>
                    {config.configured ? '已配置' : '未配置'}
                  </span>
                </h3>
                <p className={css.settingText}>
                  只有需要写入本机 article.md
                  时才需要目录；不配置也能直接编辑正文、离线预填和检查字段。配置只保存路径。
                </p>
                <label className={css.settingLabel} htmlFor='local-root'>
                  本地绝对路径
                  <input
                    id='local-root'
                    value={pathInput}
                    onChange={event => setPathInput(event.target.value)}
                    placeholder='例如 D:\writing\articles'
                    disabled={settingsSaving}
                    autoComplete='off'
                    spellCheck='false'
                  />
                </label>
                <p className={css.settingHint}>
                  浏览器无法可靠返回本地目录的绝对路径，请手动输入。只接受本机盘符目录。
                </p>
                {settingsError ? (
                  <div className={css.formError} role='alert'>
                    {settingsError}
                  </div>
                ) : null}
                <div className={css.modalButtons}>
                  <button
                    className={css.button}
                    type='button'
                    onClick={() => submitPath('')}
                    disabled={settingsSaving}
                  >
                    清除配置
                  </button>
                  <button
                    className={css.primaryButton}
                    type='button'
                    onClick={() => submitPath(pathInput)}
                    disabled={settingsSaving}
                  >
                    {settingsSaving ? '保存中…' : '保存并刷新'}
                  </button>
                </div>
              </div>

              <div className={css.settingGroup}>
                <h3>
                  AI 配置
                  <span
                    className={`${css.settingPill} ${
                      integrationData.ai.configured ? css.pillSaved : ''
                    }`}
                  >
                    {integrationData.ai.configured
                      ? '已保存（未测试）'
                      : '未配置'}
                  </span>
                </h3>
                <p className={css.settingText}>
                  只记录服务地址、模型、协议与密钥到当前服务进程内存；不做连接测试、不联网、不代表
                  AI 可用。AI 智能填表仍保持禁用，未授权前不会调用真实 AI。
                </p>
                {integration.status === 'error' ? (
                  <div className={css.formError} role='alert'>
                    读取集成设置状态失败：{integration.error}
                  </div>
                ) : null}
                <div className={css.settingFields}>
                  <label className={css.settingLabel} htmlFor='ai-endpoint'>
                    API 地址
                    <input
                      id='ai-endpoint'
                      value={aiForm.endpoint}
                      onChange={event =>
                        updateIntegrationForm(
                          'ai',
                          'endpoint',
                          event.target.value
                        )
                      }
                      placeholder='https://example.com/v1/chat/completions'
                      disabled={Boolean(integrationBusy)}
                      autoComplete='off'
                      spellCheck='false'
                    />
                  </label>
                  <label className={css.settingLabel} htmlFor='ai-model'>
                    模型
                    <input
                      id='ai-model'
                      value={aiForm.model}
                      onChange={event =>
                        updateIntegrationForm('ai', 'model', event.target.value)
                      }
                      placeholder='例如 gpt-4o-mini'
                      disabled={Boolean(integrationBusy)}
                      autoComplete='off'
                      spellCheck='false'
                    />
                  </label>
                  <label className={css.settingLabel} htmlFor='ai-protocol'>
                    协议
                    <input
                      id='ai-protocol'
                      value={aiForm.protocol}
                      onChange={event =>
                        updateIntegrationForm(
                          'ai',
                          'protocol',
                          event.target.value
                        )
                      }
                      placeholder='例如 openai-chat'
                      disabled={Boolean(integrationBusy)}
                      autoComplete='off'
                      spellCheck='false'
                    />
                  </label>
                  <label className={css.settingLabel} htmlFor='ai-key'>
                    API 密钥
                    <input
                      id='ai-key'
                      type='password'
                      value={aiForm.key}
                      onChange={event =>
                        updateIntegrationForm('ai', 'key', event.target.value)
                      }
                      placeholder={
                        integrationData.ai.keyConfigured
                          ? '已保存密钥不回显；保存时需重新输入完整密钥'
                          : '仅本次进程内存，重启即清除'
                      }
                      disabled={Boolean(integrationBusy)}
                      autoComplete='off'
                      spellCheck='false'
                    />
                  </label>
                </div>
                <p className={css.settingHint}>
                  四项需同时填写才会保存：修改地址/模型/协议时须重新输入密钥。密钥只在当前服务进程内存，保存后不回显；未做连接测试，未授权前不会发送正文。
                </p>
                {integrationErrors.ai ? (
                  <div className={css.formError} role='alert'>
                    {integrationErrors.ai}
                  </div>
                ) : null}
                {integrationNotes.ai ? (
                  <p className={css.settingNote} role='status'>
                    {integrationNotes.ai}
                  </p>
                ) : null}
                <div className={css.modalButtons}>
                  <button
                    className={css.button}
                    type='button'
                    onClick={() => submitIntegration('ai', 'clear')}
                    disabled={Boolean(integrationBusy)}
                  >
                    {integrationBusy === 'ai' ? '处理中…' : '清除 AI 设置'}
                  </button>
                  <button
                    className={css.primaryButton}
                    type='button'
                    onClick={() => submitIntegration('ai', 'save')}
                    disabled={
                      Boolean(integrationBusy) ||
                      integration.status === 'loading'
                    }
                  >
                    保存 AI 设置
                  </button>
                </div>
              </div>

              <div className={css.settingGroup}>
                <h3>
                  Notion 发布
                  <span
                    className={`${css.settingPill} ${
                      integrationData.notion.configured ? css.pillSaved : ''
                    }`}
                  >
                    {integrationData.notion.configured
                      ? '已保存（未测试 / 未授权）'
                      : '未配置 / 未授权'}
                  </span>
                </h3>
                <p className={css.settingText}>
                  只记录集成令牌、目标数据源 ID
                  与公开站点地址到当前服务进程内存；不做连接测试、不联网、不写入
                  Notion。发布按钮保持禁用，未授权前不会发布。
                </p>
                <div className={css.settingFields}>
                  <label className={css.settingLabel} htmlFor='notion-token'>
                    集成令牌
                    <input
                      id='notion-token'
                      type='password'
                      value={notionForm.token}
                      onChange={event =>
                        updateIntegrationForm(
                          'notion',
                          'token',
                          event.target.value
                        )
                      }
                      placeholder={
                        integrationData.notion.tokenConfigured
                          ? '已保存令牌不回显；保存时需重新输入完整令牌'
                          : '仅本次进程内存，重启即清除'
                      }
                      disabled={Boolean(integrationBusy)}
                      autoComplete='off'
                      spellCheck='false'
                    />
                  </label>
                  <label
                    className={css.settingLabel}
                    htmlFor='notion-datasource'
                  >
                    数据源 ID
                    <input
                      id='notion-datasource'
                      value={notionForm.dataSourceId}
                      onChange={event =>
                        updateIntegrationForm(
                          'notion',
                          'dataSourceId',
                          event.target.value
                        )
                      }
                      placeholder='Notion 数据源（database）ID'
                      disabled={Boolean(integrationBusy)}
                      autoComplete='off'
                      spellCheck='false'
                    />
                  </label>
                  <label className={css.settingLabel} htmlFor='notion-site'>
                    公开站点地址
                    <input
                      id='notion-site'
                      value={notionForm.publicSiteUrl}
                      onChange={event =>
                        updateIntegrationForm(
                          'notion',
                          'publicSiteUrl',
                          event.target.value
                        )
                      }
                      placeholder='https://your-site.example.com'
                      disabled={Boolean(integrationBusy)}
                      autoComplete='off'
                      spellCheck='false'
                    />
                  </label>
                </div>
                <p className={css.settingHint}>
                  三项需同时填写才会保存：修改数据源或站点地址时须重新输入令牌。令牌只在当前服务进程内存，保存后不回显；未做连接测试，未授权前不会写入
                  Notion。
                </p>
                {integrationErrors.notion ? (
                  <div className={css.formError} role='alert'>
                    {integrationErrors.notion}
                  </div>
                ) : null}
                {integrationNotes.notion ? (
                  <p className={css.settingNote} role='status'>
                    {integrationNotes.notion}
                  </p>
                ) : null}
                <div className={css.modalButtons}>
                  <button
                    className={css.button}
                    type='button'
                    onClick={() => submitIntegration('notion', 'clear')}
                    disabled={Boolean(integrationBusy)}
                  >
                    {integrationBusy === 'notion'
                      ? '处理中…'
                      : '清除 Notion 设置'}
                  </button>
                  <button
                    className={css.primaryButton}
                    type='button'
                    onClick={() => submitIntegration('notion', 'save')}
                    disabled={
                      Boolean(integrationBusy) ||
                      integration.status === 'loading'
                    }
                  >
                    保存 Notion 设置
                  </button>
                </div>
              </div>
            </section>
          </div>
        ) : null}
      </main>
    </>
  )
}

ArticleAssistant.getLayout = page => page
ArticleAssistant.disableExternalIntegrations = true
export default ArticleAssistant
