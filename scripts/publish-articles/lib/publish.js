'use strict'

const { parseMarkdown } = require('./markdown')
const { runSeoChecks } = require('./seo')
const {
  runSchemaPreflight,
  PreflightError
} = require('./preflight')
const { buildPageProperties } = require('./notion-adapter')
const { normalizeStatusValue } = require('./mapping')
const {
  prepareContent,
  verifyUpdateBaseline,
  SyncBlockedError,
  sameIdOrder
} = require('./sync')
const { isUncertainError } = require('./push')

/**
 * 显式发布（publish）。
 *
 * mock 与 live 都走同一套编排：把「验证基线 → 只更新 status 属性 → 回读确认」做成
 * 可测事务。live 由调用方显式传入真实 client；本模块本身仍然不读取 env、不创建 client。
 *
 * 关键安全约束：
 * - 任何前置校验（本地/SEO、schema、媒体、source/state/journal/page/database、
 *   远端正文 hash 与托管块 ID 顺序）失败都在更新属性之前返回，零 mutation；
 * - 只更新配置的 status_publish，绝不重写正文 / 改 baseHash；
 * - 更新结果不确定时不重试，标记 publish-needs-confirmation，交由人工回查；
 * - 本模块只接收注入 client，不读取 env、不联网、不创建 live client。
 */

class PublishBlockedError extends Error {
  constructor(code, message, details = []) {
    super(message)
    this.name = 'PublishBlockedError'
    this.code = code
    this.details = details
  }
}

function readStatus(page, target) {
  const property = page && page.properties ? page.properties[target] : null
  if (!property) return null
  if (property.select && typeof property.select.name === 'string') {
    return property.select.name
  }
  if (property.status && typeof property.status.name === 'string') {
    return property.status.name
  }
  return null
}

function statusPropertyPayload(statusTarget, targetStatus) {
  return buildPageProperties({
    [statusTarget]: {
      type: 'select',
      value: { name: targetStatus }
    }
  })
}

async function runPublish({
  client,
  mode,
  databaseId,
  article,
  mapping,
  values = {},
  journal,
  state,
  schemaAllowlist = null,
  mediaResolver = null,
  dryRun = true,
  confirmPublish = null
}) {
  if (!article || !article.frontmatter || !article.frontmatter.id) {
    throw new PublishBlockedError(
      'publish.article-required',
      'publish 需要带 id 的文章 front matter'
    )
  }
  if (mode !== 'mock' && mode !== 'live') {
    throw new PublishBlockedError(
      'publish.mode-required',
      'publish 需要显式 --mock（注入 client）或 --live（真实 client）'
    )
  }
  if (!databaseId || !String(databaseId).trim()) {
    throw new PublishBlockedError(
      'publish.database-required',
      'publish 需要用户确认的目标 database id'
    )
  }
  const sourceId = article.frontmatter.id
  if (!dryRun && confirmPublish !== sourceId) {
    throw new PublishBlockedError(
      'publish.confirm-required',
      `publish --write 需要 --confirm-publish ${sourceId}`
    )
  }

  const parsed = parseMarkdown(article.body, {
    bodyStartLine: article.bodyStartLine
  })
  const seoDiagnostics = runSeoChecks(article, parsed, {
    slugIndex: state.slugIndex(),
    file: article.file
  })
  const localErrors = [
    ...article.diagnostics,
    ...parsed.diagnostics,
    ...seoDiagnostics
  ].filter(item => item.severity === 'error')
  if (localErrors.length > 0) {
    throw new PublishBlockedError(
      'publish.blocked-diagnostics',
      `本地/SEO 存在 ${localErrors.length} 个阻断项，拒绝发布`,
      localErrors.map(item => item.code)
    )
  }

  let preflight
  try {
    preflight = await runSchemaPreflight({
      client,
      source: mode,
      databaseId,
      mapping,
      values,
      article,
      schemaAllowlist
    })
  } catch (error) {
    if (error instanceof PreflightError) {
      throw new PublishBlockedError(
        error.code || 'publish.preflight-failed',
        error.message,
        error.details || []
      )
    }
    throw error
  }
  if (!preflight.ok) {
    throw new PublishBlockedError(
      'publish.preflight-failed',
      'schema preflight 未通过，拒绝发布',
      preflight.diagnostics
        .filter(item => item.severity === 'error')
        .map(item => item.code)
    )
  }
  if (!preflight.remoteSchemaFetched) {
    throw new PublishBlockedError(
      'publish.preflight-missing',
      'publish 需要注入 client 读取远端 schema，不能只靠本地 allowlist'
    )
  }

  const statusTarget = mapping.status
  const statusProperty =
    statusTarget && preflight.allowlist.properties
      ? preflight.allowlist.properties[statusTarget]
      : null
  if (!statusTarget || !statusProperty) {
    throw new PublishBlockedError(
      'publish.status-property-missing',
      `映射目标属性在远端数据库中不存在: ${String(statusTarget)}`
    )
  }
  if (statusProperty.type !== 'select') {
    throw new PublishBlockedError(
      'publish.status-type-unsupported',
      `发布状态属性只支持 select，实际为 ${String(statusProperty.type)}`
    )
  }
  const targetStatus = values.status_publish
  if (typeof targetStatus !== 'string' || !targetStatus.trim()) {
    throw new PublishBlockedError(
      'publish.status-publish-missing',
      '需要配置非空的 status_publish 作为发布状态值'
    )
  }
  if (
    normalizeStatusValue(values.status_draft) ===
    normalizeStatusValue(targetStatus)
  ) {
    throw new PublishBlockedError(
      'publish.status-draft-equals-publish',
      'status_draft 与 status_publish 相同，会把草稿当成已发布'
    )
  }
  const statusOptions = Array.isArray(statusProperty.options)
    ? statusProperty.options
    : null
  if (!statusOptions) {
    throw new PublishBlockedError(
      'publish.status-options-missing',
      `远端属性 ${statusTarget} 缺少 select options，无法证明发布值合法`
    )
  }
  if (!statusOptions.includes(targetStatus)) {
    throw new PublishBlockedError(
      'publish.status-option-unknown',
      `发布值 "${targetStatus}" 不在远端属性 ${statusTarget} 的 options 中`,
      statusOptions
    )
  }

  const content = await prepareContent({
    article,
    parsed,
    mediaResolver
  })
  const contentErrors = content.diagnostics.filter(
    item => item.severity === 'error'
  )
  if (content.blocked || contentErrors.length > 0) {
    throw new PublishBlockedError(
      'publish.media-blocked',
      '媒体/正文未完全解析，拒绝发布（不能丢图后宣告发布）',
      contentErrors.map(item => item.code)
    )
  }

  const stateEntry = state.get(sourceId)
  if (!stateEntry) {
    throw new PublishBlockedError(
      'publish.state-missing',
      'publish 需要先成功 sync 并登记 state；不会自动重新同步正文'
    )
  }
  if (stateEntry.baseHash !== article.hash) {
    throw new PublishBlockedError(
      'publish.local-changed',
      '本地正文/front matter 在成功同步后已变化；publish 不会自动重新同步正文，请先 sync'
    )
  }

  let baseline
  try {
    baseline = await verifyUpdateBaseline({
      client,
      databaseId,
      article,
      journal,
      stateEntry
    })
  } catch (error) {
    if (error instanceof SyncBlockedError) {
      throw new PublishBlockedError(
        error.code || 'publish.baseline-failed',
        error.message,
        error.details || []
      )
    }
    throw error
  }
  const { journalEntry, page, remoteHash, remoteIds } = baseline
  if (!sameIdOrder(remoteIds, journalEntry.managedBlockIds || [])) {
    throw new PublishBlockedError(
      'publish.managed-ids-mismatch',
      '远端顶层块 ID 顺序与成功 journal 的托管块不一致，拒绝发布'
    )
  }

  const draftStatus = values.status_draft
  if (typeof draftStatus !== 'string' || !draftStatus.trim()) {
    throw new PublishBlockedError(
      'publish.status-draft-missing',
      '需要配置非空的 status_draft 作为允许发布的当前状态'
    )
  }

  const currentStatus = readStatus(page, statusTarget)
  const baseResult = {
    mode,
    pageId: stateEntry.pageId,
    currentStatus,
    targetStatus,
    remoteHash,
    baselineHash: stateEntry.remoteHash,
    wouldWrite: false,
    updated: false,
    needsConfirmation: false,
    diagnostics: content.diagnostics,
    notes: []
  }

  if (currentStatus === targetStatus) {
    return {
      ...baseResult,
      kind: 'already-published',
      notes: ['远端状态已经是配置的发布值，无需再次更新']
    }
  }

  // 只允许从配置的草稿状态发布：Review/null/缺属性/空串/任何其它值都在
  // mutation 之前拒绝，避免把人工设置的可见性状态直接改成发布值。
  if (currentStatus !== draftStatus) {
    throw new PublishBlockedError(
      'publish.current-status-not-draft',
      `远端当前状态不是配置的草稿状态（${draftStatus}），拒绝发布；请人工核验后再决定`,
      [
        `current=${JSON.stringify(currentStatus)}`,
        `draft=${JSON.stringify(draftStatus)}`
      ]
    )
  }

  if (dryRun) {
    return {
      ...baseResult,
      kind: 'publish-dry-run',
      wouldWrite: true,
      notes: [
        'dry-run：只比较当前/目标状态，未更新任何属性，也未改正文/baseHash'
      ]
    }
  }

  const properties = statusPropertyPayload(statusTarget, targetStatus)
  let updateError = null
  try {
    await client.pages.update({
      page_id: stateEntry.pageId,
      properties
    })
  } catch (error) {
    updateError = error
  }

  let confirmedStatus = null
  let confirmError = null
  try {
    const after = await client.pages.retrieve({ page_id: stateEntry.pageId })
    confirmedStatus = readStatus(after, statusTarget)
  } catch (error) {
    confirmError = error
  }

  if (confirmedStatus === targetStatus) {
    return {
      ...baseResult,
      kind: 'published',
      updated: true,
      currentStatus: confirmedStatus,
      notes: [
        updateError
          ? '更新响应不确定，但只读回读已确认状态为发布值；未重试、未改正文/baseHash'
          : '仅在所有校验后更新 status 属性，并回读确认'
      ]
    }
  }

  const reasons = []
  if (updateError) {
    reasons.push(
      `更新${isUncertainError(updateError) ? '超时/结果不确定' : '失败'}: ${
        updateError.message
      }`
    )
  }
  if (confirmError) {
    reasons.push(`回读确认失败: ${confirmError.message}`)
  } else {
    reasons.push(`回读状态为 ${String(confirmedStatus)}，未达到发布值`)
  }
  return {
    ...baseResult,
    kind: 'publish-needs-confirmation',
    updated: Boolean(updateError) === false,
    needsConfirmation: true,
    currentStatus: confirmedStatus,
    notes: [
      ...reasons,
      '已标记 publish-needs-confirmation：不重试、不重写正文、不改 baseHash；请人工核验远端状态后再决定'
    ]
  }
}

function publicPublishResult(result) {
  if (!result) return null
  return {
    kind: result.kind,
    mode: result.mode,
    pageId: result.pageId || null,
    currentStatus: result.currentStatus === undefined ? null : result.currentStatus,
    targetStatus: result.targetStatus || null,
    remoteHash: result.remoteHash || null,
    baselineHash: result.baselineHash || null,
    wouldWrite: Boolean(result.wouldWrite),
    updated: Boolean(result.updated),
    needsConfirmation: Boolean(result.needsConfirmation),
    notes: result.notes || [],
    diagnostics: result.diagnostics || []
  }
}

module.exports = {
  PublishBlockedError,
  runPublish,
  publicPublishResult
}
