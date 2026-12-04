'use strict'

const { createDiagnostic } = require('./diagnostics')
const { isSingleLevelDirName } = require('./article')

/**
 * push 计划与写入编排。
 *
 * 本批实现的是：可测试的写入编排（依赖注入 mock client）+ 幂等/回查规则；
 * **真实 Notion 写入未实现**：--write 会以 push.write-not-implemented 停止，
 * 列出所需授权。默认永远 dry-run。
 */

const UNCERTAIN_STATUS = new Set([429, 500, 502, 503, 504])

class PushBlockedError extends Error {
  constructor(code, message, details = []) {
    super(message)
    this.name = 'PushBlockedError'
    this.code = code
    this.details = details
  }
}

function isUncertainError(error) {
  const status = error && (error.status || error.statusCode)
  if (UNCERTAIN_STATUS.has(status)) return true
  if (
    error &&
    ['ETIMEDOUT', 'ECONNRESET', 'ECONNABORTED'].includes(error.code)
  ) {
    return true
  }
  return /timeout|timed out|socket hang up/i.test(
    String((error && error.message) || '')
  )
}

function hasErrors(diagnostics) {
  return diagnostics.some(item => item.severity === 'error')
}

/**
 * 只做本地计划：new / update / noop / blocked。
 * 不用标题匹配，不读远端。
 */
function planSync({
  article,
  payload,
  store,
  schemaProvided = false,
  slugIndex = null
}) {
  const diagnostics = []
  const data = article.frontmatter || {}
  const id = data.id
  const entry = id ? store.get(id) : null

  for (const item of article.diagnostics || []) {
    if (item.severity === 'error') diagnostics.push(item)
  }
  for (const item of (payload && payload.diagnostics) || []) {
    if (item.severity === 'error') diagnostics.push(item)
  }

  let kind = 'new'
  if (entry) {
    kind = entry.baseHash === article.hash ? 'noop' : 'update'
  }

  if (kind === 'new' && id) {
    const index = slugIndex || store.slugIndex()
    const owners = index[data.slug] || []
    const otherIds = owners.filter(owner => owner !== id)
    if (otherIds.length > 0) {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'push.slug-conflict',
          file: 'publish-state.json',
          message: `slug "${data.slug}" 已被占用（${
            otherIds.join(', ') || '未知 owner'
          }），不能当作新文章创建`,
          suggestion: '不按标题/slug 自动覆盖；人工确认后修正 slug 或状态'
        })
      )
      kind = 'blocked'
    }
  }

  if (
    kind !== 'noop' &&
    kind !== 'blocked' &&
    schemaProvided &&
    payload &&
    !payload.verified
  ) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'push.schema-unverified',
        file: 'schema-allowlist.json',
        message: 'payload 未通过 schema allowlist 全量校验，停止写入',
        suggestion: '补齐用户核验的列名/类型/选项'
      })
    )
    kind = 'blocked'
  }

  if (kind !== 'noop' && kind !== 'blocked' && hasErrors(diagnostics)) {
    kind = 'blocked'
  }

  return { kind, pageId: entry ? entry.pageId : null, diagnostics }
}

function assertWriteAllowed({ kind, payload, schemaProvided }) {
  if (kind === 'blocked') {
    throw new PushBlockedError('push.blocked', '本地检查存在阻断项，拒绝写入')
  }
  if (!schemaProvided) {
    throw new PushBlockedError(
      'push.schema-required',
      'push 必须提供用户核验的 schema allowlist（--schema），否则不猜列名/选项'
    )
  }
  if (!payload || !payload.verified) {
    throw new PushBlockedError(
      'push.payload-unverified',
      '属性 payload 未通过 allowlist 校验，拒绝写入'
    )
  }
}

async function createPageWithRecovery(client, { properties, children }) {
  // 创建结果不确定时没有 page id 可回查：禁止盲目重试 create。
  try {
    return await client.pages.create({ properties, children })
  } catch (error) {
    if (isUncertainError(error)) {
      throw new PushBlockedError(
        'push.uncertain-create',
        'create 超时/结果不确定且没有返回 page id：停止并人工回查，禁止盲目重试',
        ['在 Notion 中按标题确认是否已创建，再修正状态文件']
      )
    }
    throw error
  }
}

async function updatePageWithRecovery(client, { pageId, properties, cover }) {
  const body = { page_id: pageId, properties }
  if (cover !== undefined) body.cover = cover
  try {
    const page = await client.pages.update(body)
    return { page, retrieved: false }
  } catch (error) {
    if (!isUncertainError(error)) throw error
    // 已知 page id：先回查，再决定是否重试（属性写入是幂等的）
    const page = await client.pages.retrieve({ page_id: pageId })
    if (!page || page.archived) {
      throw new PushBlockedError(
        'push.page-unavailable',
        `回查失败：page ${pageId} 不存在或已归档，停止写入`
      )
    }
    const retried = await client.pages.update(body)
    return { page: retried, retrieved: true }
  }
}

/**
 * A5: append 结果不确定时必须失败关闭。
 *
 * 部分写入、分页、并发等情况下，"现有子块数量" 既不能证明整批已完整生效，
 * 也不能证明整批未发生；盲目重试会得到重复块（例如 [old, A, A, B]），
 * 把数量当作成功则会漏掉真实写入。因此这里只做一次可选的只读回查用于诊断，
 * 然后抛出 push.uncertain-append，交给人工核验。
 */
async function appendBlocksWithRecovery(client, { pageId, children }) {
  try {
    await client.blocks.children.append({ block_id: pageId, children })
    return { attempts: 1 }
  } catch (error) {
    if (!isUncertainError(error)) throw error
    let observed = null
    try {
      const listed = await client.blocks.children.list({ block_id: pageId })
      observed = listed && listed.results ? listed.results.length : null
    } catch (listError) {
      observed = null
    }
    throw new PushBlockedError(
      'push.uncertain-append',
      `append 结果不确定（现有 ${
        observed === null ? '未知' : observed
      } 块）；数量/分页/并发都无法证明整批是否已写入，停止并人工检查`,
      ['检查页面内容后再决定是否继续，禁止盲目重试 append 或据此宣布成功']
    )
  }
}

/**
 * 用注入的 mock client 跑完整写入编排（离线、可测）。
 * 真实 client 未接线；本函数只校验幂等/回查逻辑。
 */
async function runMockPush({
  client,
  plan,
  payload,
  article,
  store,
  chunkSize = 100,
  persistState = true
}) {
  const notes = []
  if (plan.kind === 'noop') {
    return {
      kind: 'noop',
      pageId: plan.pageId,
      notes: ['内容 hash 未变，跳过']
    }
  }
  if (plan.kind === 'blocked') {
    throw new PushBlockedError('push.blocked', '计划为 blocked，拒绝写入')
  }
  // 新登记记录必须带来源文章所在的相对一级目录名；缺 dir 时不能落 state（否则会被
  // 下次 runOnce 当成 legacy 缺 dir 旧登记，永久阻断其他新稿）。在任何远端写之前失败关闭。
  if (!isSingleLevelDirName(article.relativeDir)) {
    throw new PushBlockedError(
      'push.article-dir-missing',
      '无法确定文章所在的一级目录名，拒绝写入缺少目录关联的新同步记录',
      ['确认文章位于 <待发布根>/<一级子目录>/article.md，且该子目录名不含路径分隔符']
    )
  }

  const properties = payload.properties
  const children = (payload.blocks || []).map(toMockBlock)
  if (plan.kind === 'update') {
    // A1: 正文替换（update body）未实现。绝不能把未同步正文按新 hash 记为已同步，
    // 否则下一次 plan 会错误地变成 noop。这里失败关闭并保留原 baseHash。
    throw new PushBlockedError(
      'push.body-update-unsupported',
      '正文更新未实现：为避免把未同步正文记为已同步，update 被安全阻止，保留原 baseHash',
      [
        '先实现可核验的正文替换/块对账能力，再用已知 page id 回查',
        '或人工在 Notion 中更新正文后，明确重新登记 hash'
      ]
    )
  }

  const firstBatch = children.slice(0, chunkSize)
  const created = await createPageWithRecovery(client, {
    properties,
    children: firstBatch
  })
  const pageId = created.id
  if (!pageId) {
    throw new PushBlockedError(
      'push.create-no-id',
      'create 未返回 page id，停止并人工回查'
    )
  }
  let appended = 0
  let offset = chunkSize
  while (offset < children.length) {
    const chunk = children.slice(offset, offset + chunkSize)
    await appendBlocksWithRecovery(client, {
      pageId,
      children: chunk
    })
    appended += chunk.length
    offset += chunkSize
  }
  store.upsert({
    id: article.frontmatter.id,
    pageId,
    baseHash: article.hash,
    slug: article.frontmatter.slug,
    dir: article.relativeDir
  })
  if (persistState) store.save()
  notes.push('创建结果按 page id 记录；重跑时按状态文件走 update/noop')
  return { kind: 'new', pageId, appended, notes }
}

/**
 * B2: mock 正文必须完整保留 parser 语义。
 *
 * 旧实现只复制 type/rich_text/children，导致表格 rows/cells、code.language、
 * to_do.checked、ordered 等字段在写入前被静默丢弃；随后还会登记成功 hash。
 * 这里做深拷贝，除 `line`（仅用于源码诊断的元数据，不属于 Notion 内容）外
 * 不丢任何字段。任何新增 block 字段都会自动保留，避免再次有损。
 */
function cloneBlockValue(value) {
  if (Array.isArray(value)) return value.map(cloneBlockValue)
  if (value && typeof value === 'object') {
    const copy = {}
    for (const [key, inner] of Object.entries(value)) {
      copy[key] = cloneBlockValue(inner)
    }
    return copy
  }
  return value
}

function toMockBlock(block) {
  const copy = {}
  for (const [key, value] of Object.entries(block)) {
    if (key === 'line') continue
    copy[key] = cloneBlockValue(value)
  }
  return copy
}

function writeNotImplemented() {
  throw new PushBlockedError(
    'push.write-not-implemented',
    '真实 Notion 写入未实现：本批只交付离线 dry-run 与 mock 编排',
    [
      '需要：用户核验的 schema allowlist（databaseId/列名/类型/选项）',
      '需要：专用 NOTION_PUBLISH_TOKEN（integration 已授权目标库）',
      '需要：持久媒体策略与图片上传能力验证',
      '需要：单独授权的真实写入活动与二次确认'
    ]
  )
}

function buildRevalidatePlan(preview) {
  if (!preview || preview.status !== 'resolved') {
    return {
      status: 'unresolved',
      paths: [],
      note: 'URL 未解析，无法生成 revalidate 计划；且本工具不触发任何刷新'
    }
  }
  const path = new URL(preview.url).pathname
  const paths = [path, '/', '/archive', '/category', '/tag', '/page/1']
  return {
    status: 'plan-only',
    paths,
    note: '仅人工可读计划：本工具不持有生产 token，也未配置运行模式，网站没有被刷新；RSS/sitemap 需另行核验'
  }
}

module.exports = {
  PushBlockedError,
  planSync,
  assertWriteAllowed,
  runMockPush,
  createPageWithRecovery,
  updatePageWithRecovery,
  appendBlocksWithRecovery,
  writeNotImplemented,
  buildRevalidatePlan,
  isUncertainError,
  toMockBlock
}
