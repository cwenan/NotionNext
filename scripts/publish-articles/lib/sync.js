'use strict'

const { createDiagnostic } = require('./diagnostics')
const { parseMarkdown } = require('./markdown')
const { runSeoChecks } = require('./seo')
const { buildPropertyPayload } = require('./payload')
const { runSchemaPreflight, publicPreflight } = require('./preflight')
const { planMedia, buildContentBlocks, publicMedia } = require('./media')
const {
  PayloadError,
  cloneValue,
  normalizeId,
  toNotionBlock,
  buildPageProperties,
  buildCreatePayload,
  buildCoverPayload,
  chunkBlocks,
  readBlockTree,
  hashBlockTree
} = require('./notion-adapter')
const { isUncertainError, updatePageWithRecovery } = require('./push')
const { isSingleLevelDirName } = require('./article')

/**
 * v2 写入事务编排。
 *
 * 关键顺序：
 * 1. 本地诊断 + schema preflight + media 全部通过；
 * 2. new：先 create 空草稿，立即原子写 journal/pageId，再分批 append；
 * 3. 每次 append 后分页回读并比对内容 hash，只有确认后才登记 baseHash；
 * 4. update：先读远端并验证 baseline/managed blocks，保存旧正文快照，
 *    再 append 新正文 → 验证 → 归档旧托管块；页面不会短暂为空；
 * 5. 任何不确定结果停在 needs-recovery，不自动重试 create/append。
 */

class SyncBlockedError extends Error {
  constructor(code, message, details = []) {
    super(message)
    this.name = 'SyncBlockedError'
    this.code = code
    this.details = details
  }
}

function nowIso() {
  return new Date().toISOString()
}

function persist(journal, entry) {
  entry.updatedAt = nowIso()
  journal.set(entry.sourceId, entry)
  journal.save()
}

function safePersist(journal, entry) {
  try {
    persist(journal, entry)
    return true
  } catch (error) {
    return false
  }
}

function markNeedsRecovery(journal, entry, code, message, extra = {}) {
  entry.status = 'needs-recovery'
  entry.error = { code, message }
  Object.assign(entry, extra)
  safePersist(journal, entry)
  return new SyncBlockedError(code, message, [
    '事务已停在 needs-recovery；不要自动重试 create/append',
    '用 recovery 命令只读核验远端，再决定人工处理'
  ])
}

function newEntry({
  mode,
  operation,
  sourceId,
  databaseId,
  targetHash,
  batchHashes,
  dir
}) {
  const now = nowIso()
  const entry = {
    mode,
    operation,
    status: 'create-intent',
    sourceId,
    databaseId,
    pageId: null,
    targetHash,
    remoteHash: null,
    managedBlockIds: [],
    batches: [],
    batchHashes,
    totalBatches: batchHashes.length,
    currentBatch: 0,
    oldSnapshot: null,
    oldManagedBlockIds: [],
    archivedBlockIds: [],
    newBatchHashes: [],
    error: null,
    createdAt: now,
    updatedAt: now
  }
  // 相对文章目录只用于 durable「目录 → 已登记 ID」关联，不参与 payload。
  if (typeof dir === 'string' && dir !== '') entry.dir = dir
  return entry
}

function extractIds(response) {
  if (!response || !Array.isArray(response.results)) return []
  return response.results
    .map(item => (item && item.id ? String(item.id) : null))
    .filter(Boolean)
}

async function prepareContent({
  article,
  parsed,
  mediaResolver = null,
  chunkSize = 100
}) {
  const media = await planMedia({ article, parsed, resolver: mediaResolver })
  const diagnostics = [...media.diagnostics]
  if (media.blocked) {
    return {
      blocked: true,
      media,
      diagnostics,
      blocks: [],
      notionBlocks: [],
      chunks: [],
      batchHashes: [],
      targetHash: null
    }
  }
  let draftBlocks
  try {
    draftBlocks = buildContentBlocks(parsed, media)
  } catch (error) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: error.code || 'sync.content-build-failed',
        file: 'article.md',
        message: error.message
      })
    )
    return {
      blocked: true,
      media,
      diagnostics,
      blocks: [],
      notionBlocks: [],
      chunks: [],
      batchHashes: [],
      targetHash: null
    }
  }
  const notionBlocks = []
  try {
    for (const block of draftBlocks) {
      notionBlocks.push(toNotionBlock(block, { diagnostics }))
    }
  } catch (error) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: error.code || 'sync.payload-conversion-failed',
        file: 'article.md',
        message: error.message
      })
    )
    return {
      blocked: true,
      media,
      diagnostics,
      blocks: draftBlocks,
      notionBlocks: [],
      chunks: [],
      batchHashes: [],
      targetHash: null
    }
  }
  let chunks
  try {
    chunks = chunkBlocks(notionBlocks, chunkSize)
  } catch (error) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: error.code || 'sync.chunking-failed',
        file: 'article.md',
        message: error.message
      })
    )
    return {
      blocked: true,
      media,
      diagnostics,
      blocks: draftBlocks,
      notionBlocks,
      chunks: [],
      batchHashes: [],
      targetHash: null
    }
  }
  const targetHash = hashBlockTree(notionBlocks)
  return {
    blocked: false,
    media,
    diagnostics,
    blocks: draftBlocks,
    notionBlocks,
    chunks,
    batchHashes: chunks.map(chunk => hashBlockTree(chunk)),
    targetHash
  }
}

async function appendChunks({
  client,
  journal,
  entry,
  chunks,
  startIndex = 0
}) {
  for (let index = startIndex; index < chunks.length; index++) {
    entry.status = entry.operation === 'create' ? 'appending' : 'update-appending'
    entry.currentBatch = index
    persist(journal, entry)
    let response
    try {
      response = await client.blocks.children.append({
        block_id: entry.pageId,
        children: chunks[index]
      })
    } catch (error) {
      const code = isUncertainError(error)
        ? 'sync.uncertain-append'
        : 'sync.append-failed'
      throw markNeedsRecovery(
        journal,
        entry,
        code,
        `append 第 ${index + 1} 批失败（${error && error.message}）；不自动重试`,
        {
          batches: [
            ...entry.batches.filter(item => item.index !== index),
            { index, count: chunks[index].length, status: 'uncertain' }
          ]
        }
      )
    }
    const ids = extractIds(response)
    entry.batches = [
      ...entry.batches.filter(item => item.index !== index),
      { index, count: chunks[index].length, status: 'appended', ids }
    ]
    entry.managedBlockIds = [
      ...new Set([...(entry.managedBlockIds || []), ...ids])
    ]
    try {
      persist(journal, entry)
    } catch (error) {
      throw new SyncBlockedError(
        'sync.journal-save-failed-after-append',
        `第 ${index + 1} 批 append 已发生，但 journal 写入失败（page ${entry.pageId}）；停止并人工核验`,
        [error.message]
      )
    }
  }
}

// 远端 mutation 之后分页回读失败/无法稳定比较：结果未知。区别于确定性前置阻断，
// 调用方必须把 journal 落到 needs-recovery（不自动重放），runner 据此整轮停下并做只读核对。
class ReadbackUncertainError extends SyncBlockedError {
  constructor(code, message) {
    super(code, message, ['回读结果未知；不自动重试 append/create，先做只读 recovery 核验'])
    this.name = 'ReadbackUncertainError'
  }
}

/**
 * @param {object} [opts]
 * @param {Function} [opts.onUncertain] 远端已写入后回读失败时的回调（用于把 journal
 *   落成 needs-recovery）；回调抛出的错误会让原错误继续向上传播，结果保持未知。
 */
async function verifyPageHash(client, pageId, expectedHash, label, opts = {}) {
  let blocks
  try {
    blocks = await readBlockTree(client, pageId)
  } catch (error) {
    const wrapped = new ReadbackUncertainError(
      'sync.readback-failed',
      `无法分页回读${label}内容（${error.message}）：远端写结果未知`
    )
    if (typeof opts.onUncertain === 'function') {
      try { opts.onUncertain(wrapped) } catch (_) { /* 保持原错误，结果仍未知 */ }
    }
    throw wrapped
  }
  let actualHash
  try {
    actualHash = hashBlockTree(blocks)
  } catch (error) {
    const wrapped = new ReadbackUncertainError(
      'sync.readback-unsupported-block',
      `回读内容含无法稳定比较的块（${error.message}）：远端写结果未知`
    )
    if (typeof opts.onUncertain === 'function') {
      try { opts.onUncertain(wrapped) } catch (_) { /* 保持原错误，结果仍未知 */ }
    }
    throw wrapped
  }
  return { blocks, actualHash, ok: actualHash === expectedHash }
}

async function runCreate({
  client,
  mode,
  databaseId,
  article,
  properties,
  content,
  journal,
  state,
  persistState = true
}) {
  const sourceId = article.frontmatter.id
  const entry = newEntry({
    mode,
    operation: 'create',
    sourceId,
    databaseId,
    targetHash: content.targetHash,
    batchHashes: content.batchHashes,
    dir: article.relativeDir
  })

  // 写入意图先落盘：即使 create 后崩溃，也能看到“可能已创建”。
  persist(journal, entry)

  let created
  try {
    created = await client.pages.create(
      buildCreatePayload({
        databaseId,
        properties,
        children: [],
        cover: content.media.cover
      })
    )
  } catch (error) {
    const code = isUncertainError(error)
      ? 'sync.uncertain-create'
      : 'sync.create-failed'
    throw markNeedsRecovery(
      journal,
      entry,
      code,
      `create 空草稿失败（${error && error.message}）；没有 page id 时禁止重试 create`
    )
  }
  const pageId = created && created.id
  if (!pageId) {
    throw markNeedsRecovery(
      journal,
      entry,
      'sync.create-no-id',
      'create 未返回 page id，结果不确定；禁止重试 create'
    )
  }

  entry.pageId = String(pageId)
  entry.status = 'created'
  try {
    persist(journal, entry)
  } catch (error) {
    throw new SyncBlockedError(
      'sync.journal-save-failed-after-create',
      `page ${pageId} 已创建，但 journal 写入 pageId 失败；停止并人工核验，禁止再次 create`,
      [error.message]
    )
  }

  await appendChunks({
    client,
    journal,
    entry,
    chunks: content.chunks
  })

  entry.status = 'verifying'
  persist(journal, entry)
  const verified = await verifyPageHash(
    client,
    entry.pageId,
    content.targetHash,
    '新建正文',
    { onUncertain: err => markNeedsRecovery(journal, entry, err.code, err.message, { remoteHash: null }) }
  )
  if (!verified.ok) {
    throw markNeedsRecovery(
      journal,
      entry,
      'sync.verify-failed',
      `回读内容 hash 与目标不一致（实际 ${verified.actualHash}）；不登记 baseHash`,
      { remoteHash: verified.actualHash }
    )
  }

  entry.remoteHash = verified.actualHash
  entry.managedBlockIds = verified.blocks.map(block => block.id)
  entry.status = 'verified'
  persist(journal, entry)

  if (persistState) {
    try {
      state.upsert({
        id: sourceId,
        pageId: entry.pageId,
        baseHash: article.hash,
        slug: article.frontmatter.slug,
        databaseId,
        remoteHash: entry.remoteHash,
        dir: article.relativeDir
      })
      state.save()
    } catch (error) {
      throw new SyncBlockedError(
        'sync.state-save-failed',
        `正文已验证，但 state 写入失败：${error.message}；journal 保留 verified，可运行 recovery`,
        ['不要重新 create；先用 recovery 核验并登记']
      )
    }
  }

  entry.status = 'success'
  entry.error = null
  try {
    persist(journal, entry)
  } catch (error) {
    throw new SyncBlockedError(
      'sync.journal-finalize-failed',
      `state 已登记，但 journal 最终 success 写入失败：${error.message}`,
      ['下次运行应显示 noop；可用 recovery 核验 journal']
    )
  }

  return {
    kind: 'created',
    operation: 'create',
    pageId: entry.pageId,
    targetHash: content.targetHash,
    remoteHash: entry.remoteHash,
    batches: content.chunks.length,
    appended: content.chunks.reduce((sum, chunk) => sum + chunk.length, 0),
    journalStatus: 'success'
  }
}

function sameIdSet(left, right) {
  if (left.length !== right.length) return false
  const set = new Set(left)
  return right.every(id => set.has(id))
}

function sameIdOrder(left, right) {
  if (!Array.isArray(left) || !Array.isArray(right)) return false
  if (left.length !== right.length) return false
  return left.every((id, index) => String(id) === String(right[index]))
}

function pageDatabaseId(page) {
  if (!page || !page.parent) return null
  return page.parent.database_id || page.parent.databaseId || null
}

function pageDatabaseIssue(page, expectedDatabaseId) {
  const actual = pageDatabaseId(page)
  if (!actual) return 'missing'
  if (normalizeId(actual) !== normalizeId(expectedDatabaseId)) return 'mismatch'
  return null
}

function confirmedPrefixIds(entry) {
  const batches = Array.isArray(entry.batches) ? entry.batches : []
  const total = Number.isInteger(entry.totalBatches)
    ? entry.totalBatches
    : batches.length
  const ordered = []
  for (let index = 0; index < total; index++) {
    const batch = batches.find(item => item && item.index === index)
    if (!batch || batch.status !== 'appended') break
    if (!Array.isArray(batch.ids)) return null
    if (!Number.isInteger(batch.count) || batch.ids.length !== batch.count) {
      return null
    }
    ordered.push(...batch.ids)
  }
  return ordered
}

/**
 * 只有 journal 完整记录了每一批 append 的 id，且远端顶层块顺序完全一致时，
 * 才能证明这些块是本事务写入的托管块。仅比较内容 hash 不足以排除
 * “同文案被复制成新 block ID”或跨库页面。
 */
function expectedFinalBlockIds(entry) {
  const total = Number.isInteger(entry.totalBatches) ? entry.totalBatches : 0
  if (!Array.isArray(entry.batches) || entry.batches.length !== total) {
    return null
  }
  const ordered = []
  for (let index = 0; index < total; index++) {
    const batch = entry.batches.find(item => item && item.index === index)
    if (!batch || batch.status !== 'appended') return null
    if (!Array.isArray(batch.ids) || batch.ids.length !== batch.count) {
      return null
    }
    ordered.push(...batch.ids)
  }
  return ordered
}

function finalizeProof(entry, remoteBlocks) {
  const expected = expectedFinalBlockIds(entry)
  if (!expected) {
    return {
      ok: false,
      reason:
        'journal 未完整记录全部 append 批次 id，无法证明远端块属于本事务'
    }
  }
  const actual = (remoteBlocks || []).map(block => block.id)
  if (!sameIdOrder(actual, expected)) {
    return {
      ok: false,
      reason:
        '远端顶层块 ID/顺序与 journal 已确认批次不一致（可能被替换、复制或并发修改）'
    }
  }
  return { ok: true }
}

async function verifyUpdateBaseline({
  client,
  databaseId,
  article,
  journal,
  stateEntry
}) {
  const sourceId = article.frontmatter.id
  const journalEntry = journal.get(sourceId)
  if (!journalEntry || journalEntry.status !== 'success') {
    throw new SyncBlockedError(
      'sync.baseline-journal-missing',
      '更新需要上一次成功事务的 journal 绑定；缺失时禁止修改远端'
    )
  }
  if (!stateEntry.pageId) {
    throw new SyncBlockedError(
      'sync.baseline-page-missing',
      'state 缺少 pageId，无法安全更新'
    )
  }
  if (
    !stateEntry.databaseId ||
    !stateEntry.remoteHash ||
    !journalEntry.databaseId ||
    !journalEntry.remoteHash
  ) {
    throw new SyncBlockedError(
      'sync.baseline-unknown',
      '缺少 databaseId 或 remoteHash 基线，不能证明目标库/远端正文未变，拒绝更新',
      ['先用 recovery 只读核验，或人工重新登记基线']
    )
  }
  if (
    String(journalEntry.pageId) !== String(stateEntry.pageId) ||
    journalEntry.remoteHash !== stateEntry.remoteHash
  ) {
    throw new SyncBlockedError(
      'sync.baseline-mismatch',
      'journal 与 state 的 pageId/remoteHash 不一致，拒绝更新'
    )
  }
  if (
    normalizeId(journalEntry.databaseId) !== normalizeId(databaseId) ||
    normalizeId(stateEntry.databaseId) !== normalizeId(databaseId)
  ) {
    throw new SyncBlockedError(
      'sync.database-binding-mismatch',
      'source/page 与目标 database 绑定不一致，拒绝更新'
    )
  }

  let page
  try {
    page = await client.pages.retrieve({ page_id: stateEntry.pageId })
  } catch (error) {
    throw new SyncBlockedError(
      'sync.remote-page-unavailable',
      `无法读取已有 page：${error.message}；不会重新 create`,
      ['确认 page 仍存在且 integration 有权限']
    )
  }
  if (!page || page.archived) {
    throw new SyncBlockedError(
      'sync.remote-page-archived',
      '已有 page 已归档/不存在，不会重新 create'
    )
  }
  const parentIssue = pageDatabaseIssue(page, databaseId)
  if (parentIssue === 'missing') {
    throw new SyncBlockedError(
      'sync.remote-parent-missing',
      '远端 page 缺少 parent database 绑定，无法证明目标库，拒绝更新',
      ['确认 page 仍在目标数据库中且 integration 有权限']
    )
  }
  if (parentIssue === 'mismatch') {
    throw new SyncBlockedError(
      'sync.remote-parent-mismatch',
      '远端 page 的 parent database 与确认目标不一致，拒绝更新'
    )
  }

  let remote
  try {
    remote = await readBlockTree(client, stateEntry.pageId)
  } catch (error) {
    throw new SyncBlockedError(
      'sync.remote-read-failed',
      `无法分页读取远端正文：${error.message}`
    )
  }
  const remoteHash = hashBlockTree(remote)
  if (remoteHash !== journalEntry.remoteHash) {
    throw new SyncBlockedError(
      'sync.remote-changed',
      '远端正文与上次成功同步的基线不一致（可能有人工改文）；拒绝覆盖',
      ['人工核验远端变更后，再决定是否重新登记基线']
    )
  }
  const remoteIds = remote.map(block => block.id)
  if (!sameIdSet(remoteIds, journalEntry.managedBlockIds || [])) {
    throw new SyncBlockedError(
      'sync.unknown-remote-blocks',
      '远端顶层块与 journal 记录的托管块不一致（可能有人工新增块）；默认安全停止',
      ['未知块不会被静默删除；请人工确认后再处理']
    )
  }
  return { journalEntry, page, remote, remoteHash, remoteIds }
}

async function runUpdate({
  client,
  mode,
  databaseId,
  article,
  properties,
  content,
  journal,
  state,
  stateEntry,
  persistState = true
}) {
  const sourceId = article.frontmatter.id
  const { journalEntry, remote, remoteHash, remoteIds } =
    await verifyUpdateBaseline({
      client,
      databaseId,
      article,
      journal,
      stateEntry
    })

  const entry = {
    ...journalEntry,
    operation: 'update',
    status: 'update-prepared',
    pageId: stateEntry.pageId,
    databaseId,
    targetHash: content.targetHash,
    remoteHash,
    oldSnapshot: cloneValue(remote),
    oldManagedBlockIds: remoteIds,
    batches: [],
    newBatchHashes: content.batchHashes,
    totalBatches: content.batchHashes.length,
    currentBatch: 0,
    archivedBlockIds: [],
    managedBlockIds: remoteIds,
    error: null
  }
  // 写任何远端内容之前，先落盘恢复计划和旧正文快照。
  persist(journal, entry)

  await appendChunks({
    client,
    journal,
    entry,
    chunks: content.chunks
  })

  entry.status = 'update-appended'
  persist(journal, entry)

  const compositeExpectedHash = hashBlockTree([
    ...remote,
    ...content.notionBlocks
  ])
  const appended = await verifyPageHash(
    client,
    stateEntry.pageId,
    compositeExpectedHash,
    '更新追加后',
    { onUncertain: err => markNeedsRecovery(journal, entry, err.code, err.message, { remoteHash: null }) }
  )
  if (!appended.ok) {
    throw markNeedsRecovery(
      journal,
      entry,
      'sync.update-append-verify-failed',
      `追加后回读 hash 不符合预期（实际 ${appended.actualHash}）；不归档旧块`,
      { remoteHash: appended.actualHash }
    )
  }

  entry.status = 'update-archiving'
  persist(journal, entry)
  for (const blockId of remoteIds) {
    if (entry.archivedBlockIds.includes(blockId)) continue
    try {
      await client.blocks.delete({ block_id: blockId })
    } catch (error) {
      if (error && (error.status === 404 || error.statusCode === 404)) {
        // 已经不存在：按已归档处理，但仍以最终回读为准。
      } else {
        const code = isUncertainError(error)
          ? 'sync.uncertain-delete'
          : 'sync.delete-failed'
        throw markNeedsRecovery(
          journal,
          entry,
          code,
          `归档旧块 ${blockId} 失败（${error && error.message}）；页面仍有旧+新内容，不会清空`,
          { archivedBlockIds: entry.archivedBlockIds }
        )
      }
    }
    entry.archivedBlockIds = [...entry.archivedBlockIds, blockId]
    try {
      persist(journal, entry)
    } catch (error) {
      throw new SyncBlockedError(
        'sync.journal-save-failed-after-delete',
        `旧块 ${blockId} 已删除，但 journal 写入失败；停止并人工核验`,
        [error.message]
      )
    }
  }

  const final = await verifyPageHash(
    client,
    stateEntry.pageId,
    content.targetHash,
    '更新最终正文',
    { onUncertain: err => markNeedsRecovery(journal, entry, err.code, err.message, { remoteHash: null }) }
  )
  if (!final.ok) {
    throw markNeedsRecovery(
      journal,
      entry,
      'sync.update-final-verify-failed',
      `归档后最终 hash 不符合目标（实际 ${final.actualHash}）；不登记新 baseHash`,
      { remoteHash: final.actualHash }
    )
  }

  try {
    await updatePageWithRecovery(client, {
      pageId: stateEntry.pageId,
      properties,
      cover: buildCoverPayload(content.media.cover)
    })
  } catch (error) {
    throw markNeedsRecovery(
      journal,
      entry,
      'sync.properties-update-failed',
      `正文已更新，但属性更新失败：${error.message}`,
      { remoteHash: final.actualHash }
    )
  }

  if (persistState) {
    try {
      state.upsert({
        id: sourceId,
        pageId: stateEntry.pageId,
        baseHash: article.hash,
        slug: article.frontmatter.slug,
        databaseId,
        remoteHash: content.targetHash,
        dir: article.relativeDir
      })
      state.save()
    } catch (error) {
      throw new SyncBlockedError(
        'sync.state-save-failed',
        `正文/属性已更新，但 state 写入失败：${error.message}；journal 保留可恢复状态`,
        ['不要重新 create；先用 recovery 核验']
      )
    }
  }

  entry.status = 'success'
  entry.remoteHash = content.targetHash
  entry.managedBlockIds = final.blocks.map(block => block.id)
  entry.error = null
  try {
    persist(journal, entry)
  } catch (error) {
    throw new SyncBlockedError(
      'sync.journal-finalize-failed',
      `state 已登记，但 journal 最终 success 写入失败：${error.message}`
    )
  }

  return {
    kind: 'updated',
    operation: 'update',
    pageId: stateEntry.pageId,
    previousHash: remoteHash,
    targetHash: content.targetHash,
    remoteHash: entry.remoteHash,
    batches: content.chunks.length,
    archived: remoteIds.length,
    journalStatus: 'success'
  }
}

async function runSync({
  client,
  mode,
  databaseId,
  article,
  mapping,
  values,
  journal,
  state,
  mediaResolver = null,
  dryRun = false,
  chunkSize = 100,
  persistState = true
}) {
  const sourceId = article.frontmatter.id
  const existingJournal = journal.get(sourceId)
  // durable 目录关联：新同步记录必须带来源文章所在的相对一级目录名。缺 dir 时不能写
  // journal/state（否则新记录会被下次 runOnce 当成 legacy 缺 dir 旧登记，进而永久阻断
  // 其他新稿）。只在「即将新建 journal 记录」时检查：未登记过的新稿、或已登记但 journal
  // 记录已不存在需要重新 create 的情况。已有成功 journal 的继续（update/recovery）不受影响，
  // 历史绑定与恢复语义保持原样。确定性前置检查，放在任何 pending/远端写与 journal 落盘之前。
  const willCreateRecord = !existingJournal
  if (willCreateRecord && !isSingleLevelDirName(article.relativeDir)) {
    throw new SyncBlockedError(
      'sync.article-dir-missing',
      '无法确定文章所在的一级目录名，拒绝写入缺少目录关联的新同步记录',
      ['确认文章位于 <待发布根>/<一级子目录>/article.md，且该子目录名不含路径分隔符']
    )
  }
  if (
    existingJournal &&
    !['success', 'failed'].includes(existingJournal.status)
  ) {
    throw new SyncBlockedError(
      'sync.journal-incomplete',
      `journal 仍有未完成事务（${existingJournal.status}）；禁止再次 create/append`,
      ['先运行 recovery 只读核验；不要删除 journal 后盲目重试']
    )
  }

  const stateEntry = state.get(sourceId)
  if (stateEntry && stateEntry.baseHash === article.hash) {
    return {
      kind: 'noop',
      operation: 'none',
      pageId: stateEntry.pageId,
      targetHash: null,
      remoteHash: stateEntry.remoteHash || null,
      diagnostics: [],
      notes: ['内容 hash 未变，跳过']
    }
  }

  const parsed = parseMarkdown(article.body, {
    bodyStartLine: article.bodyStartLine
  })
  const seoDiagnostics = runSeoChecks(article, parsed, {
    slugIndex: state.slugIndex(),
    file: article.file
  })
  const localDiagnostics = [
    ...article.diagnostics,
    ...parsed.diagnostics,
    ...seoDiagnostics
  ]
  const localErrors = localDiagnostics.filter(item => item.severity === 'error')
  if (localErrors.length > 0) {
    throw new SyncBlockedError(
      'sync.blocked-diagnostics',
      `本地/SEO 存在 ${localErrors.length} 个阻断项，拒绝构造写请求`,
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
      article
    })
  } catch (error) {
    throw new SyncBlockedError(
      error.code || 'sync.preflight-failed',
      error.message,
      error.details || []
    )
  }
  if (!preflight.ok) {
    throw new SyncBlockedError(
      'sync.preflight-failed',
      'schema preflight 未通过，拒绝写入',
      preflight.diagnostics
        .filter(item => item.severity === 'error')
        .map(item => item.code)
    )
  }
  if (mode === 'live' && !preflight.remoteVerified) {
    throw new SyncBlockedError(
      'sync.remote-preflight-required',
      'live 写入需要真实远端 schema preflight 通过；本地/字符串声明不算远端验证'
    )
  }
  if (mode === 'mock' && !preflight.remoteSchemaFetched) {
    throw new SyncBlockedError(
      'sync.mock-preflight-missing',
      'mock 写入也需要注入 client 返回 schema，不能只靠本地 allowlist'
    )
  }

  const payload = buildPropertyPayload(article, {
    mapping,
    values,
    schema: preflight.allowlist
  })
  const payloadErrors = payload.diagnostics.filter(
    item => item.severity === 'error'
  )
  if (!payload.verified || payloadErrors.length > 0) {
    throw new SyncBlockedError(
      'sync.payload-unverified',
      '属性 payload 未通过远端 schema 校验，拒绝写入',
      payloadErrors.map(item => item.code)
    )
  }

  const content = await prepareContent({
    article,
    parsed,
    mediaResolver,
    chunkSize
  })
  const contentErrors = content.diagnostics.filter(
    item => item.severity === 'error'
  )
  if (content.blocked || contentErrors.length > 0) {
    throw new SyncBlockedError(
      'sync.media-blocked',
      '媒体/正文转换未完成，拒绝写入后丢图或丢结构',
      contentErrors.map(item => item.code)
    )
  }

  if (dryRun) {
    // dry-run 也只读：对已有文章先验证绑定/远端基线，避免把不可更新的情况
    // 报告成“可以 update”。这里不会写 journal/state/远端。
    const baseline = stateEntry
      ? await verifyUpdateBaseline({
          client,
          databaseId,
          article,
          journal,
          stateEntry
        })
      : null
    return {
      kind: stateEntry ? 'update' : 'new',
      operation: stateEntry ? 'update' : 'create',
      pageId: stateEntry ? stateEntry.pageId : null,
      targetHash: content.targetHash,
      remoteHash: baseline ? baseline.remoteHash : null,
      previousHash: baseline ? baseline.remoteHash : null,
      batches: content.chunks.length,
      blockCount: content.notionBlocks.length,
      media: publicMedia(content.media),
      preflight: publicPreflight(preflight),
      diagnostics: content.diagnostics,
      wouldWrite: true,
      notes: ['dry-run：只输出计划，未写 journal/state/远端']
    }
  }

  const properties = buildPageProperties(payload.properties)
  if (!stateEntry) {
    // runCreate/buildCreatePayload 接收原始 payload（type/value）并负责转换；
    // 传入已转换的 properties 会被二次转换后丢弃，导致新页面没有属性。
    return runCreate({
      client,
      mode,
      databaseId,
      article,
      properties: payload.properties,
      content,
      journal,
      state,
      persistState
    })
  }
  return runUpdate({
    client,
    mode,
    databaseId,
    article,
    properties,
    content,
    journal,
    state,
    stateEntry,
    persistState
  })
}

function matchPrefix(remoteBlocks, chunks) {
  const expected = chunks.flat()
  if (remoteBlocks.length > expected.length) {
    return {
      ok: false,
      reason: `远端顶层块 ${remoteBlocks.length} 多于本地计划 ${expected.length}`
    }
  }
  let cumulative = 0
  const boundaries = [0]
  for (const chunk of chunks) {
    cumulative += chunk.length
    boundaries.push(cumulative)
  }
  if (!boundaries.includes(remoteBlocks.length)) {
    return {
      ok: false,
      reason: `远端顶层块 ${remoteBlocks.length} 不在任何已确认批次边界上（疑似部分写入）`
    }
  }
  const actualHash = hashBlockTree(remoteBlocks)
  const expectedHash = hashBlockTree(expected.slice(0, remoteBlocks.length))
  if (actualHash !== expectedHash) {
    return {
      ok: false,
      reason: '远端前缀内容与本地计划不一致'
    }
  }
  return { ok: true, count: remoteBlocks.length }
}

function chunkIndexForCount(chunks, count) {
  let cumulative = 0
  for (let index = 0; index < chunks.length; index++) {
    cumulative += chunks[index].length
    if (cumulative === count) return index + 1
    if (cumulative > count) return null
  }
  return count === 0 ? 0 : null
}

function finalizeVerified({
  journal,
  entry,
  state,
  article,
  remoteBlocks,
  persistState
}) {
  if (persistState) {
    state.upsert({
      id: article.frontmatter.id,
      pageId: entry.pageId,
      baseHash: article.hash,
      slug: article.frontmatter.slug,
      databaseId: entry.databaseId,
      remoteHash: entry.targetHash,
      dir: article.relativeDir
    })
    state.save()
  }
  entry.status = 'success'
  entry.remoteHash = entry.targetHash
  entry.managedBlockIds = remoteBlocks.map(block => block.id)
  entry.error = null
  persist(journal, entry)
}

async function recoverSync({
  client,
  mode = null,
  article,
  journal,
  state,
  databaseId = null,
  content = null,
  apply = false,
  confirmId = null,
  persistState = true
}) {
  const sourceId = article.frontmatter.id
  const entry = journal.get(sourceId)
  if (!entry) {
    return {
      status: 'none',
      action: 'none',
      remote: 'unchecked',
      notes: ['journal 无该 source id 记录']
    }
  }
  if (mode && entry.mode !== mode) {
    return {
      status: entry.status,
      action: 'mode-mismatch',
      remote: 'unchecked',
      notes: [
        `journal mode=${String(entry.mode)}，当前命令 mode=${String(mode)}；不会用不同 client 假装恢复`
      ]
    }
  }
  if (apply && confirmId !== sourceId) {
    throw new SyncBlockedError(
      'recovery.confirm-required',
      `--apply 需要 --confirm-recovery ${sourceId}`
    )
  }
  if (!entry.pageId) {
    return {
      status: entry.status,
      action: 'manual',
      remote: 'unavailable',
      notes: [
        'journal 未记录 pageId：可能 create 结果不确定，禁止再次 create',
        '先在 Notion 中按标题/时间核对是否已创建，再人工处理 journal'
      ]
    }
  }

  let page
  try {
    page = await client.pages.retrieve({ page_id: entry.pageId })
  } catch (error) {
    return {
      status: entry.status,
      action: 'manual',
      remote: 'unavailable',
      pageId: entry.pageId,
      notes: [
        `无法读取 page ${entry.pageId}（${error.message}）`,
        'mock client 每次调用都会重建，不能据此恢复或宣告成功；请在同一进程注入持久 client 或人工核验'
      ]
    }
  }
  if (!page || page.archived) {
    return {
      status: entry.status,
      action: 'manual',
      remote: 'archived',
      pageId: entry.pageId,
      notes: ['page 已归档/不存在，不会重新 create']
    }
  }
  if (
    databaseId &&
    normalizeId(databaseId) !== normalizeId(entry.databaseId)
  ) {
    return {
      status: entry.status,
      action: 'manual',
      remote: 'database-mismatch',
      pageId: entry.pageId,
      notes: [
        `命令 database=${String(databaseId)} 与 journal 绑定 ${entry.databaseId} 不一致；拒绝恢复`
      ]
    }
  }
  const parentIssue = pageDatabaseIssue(page, entry.databaseId)
  if (parentIssue) {
    return {
      status: entry.status,
      action: 'manual',
      remote: parentIssue === 'missing' ? 'parent-missing' : 'parent-mismatch',
      pageId: entry.pageId,
      notes: [
        parentIssue === 'missing'
          ? '远端 page 缺少 parent database 绑定，无法证明目标库；拒绝 finalize/append'
          : '远端 page 已不在 journal 绑定的 database 中；拒绝 finalize/append'
      ]
    }
  }

  let remoteBlocks
  try {
    remoteBlocks = await readBlockTree(client, entry.pageId)
  } catch (error) {
    return {
      status: entry.status,
      action: 'manual',
      remote: 'read-failed',
      pageId: entry.pageId,
      notes: [`无法读取远端正文：${error.message}`]
    }
  }
  const remoteHash = hashBlockTree(remoteBlocks)
  const base = {
    status: entry.status,
    operation: entry.operation,
    pageId: entry.pageId,
    remoteHash,
    targetHash: entry.targetHash
  }

  if (entry.operation === 'create') {
    if (remoteHash === entry.targetHash) {
      const proof = finalizeProof(entry, remoteBlocks)
      if (!proof.ok) {
        return {
          ...base,
          action: 'manual',
          notes: [
            proof.reason,
            '内容 hash 相等也不足以登记成功；不会 finalize，state 不变'
          ]
        }
      }
      if (apply) {
        finalizeVerified({
          journal,
          entry,
          state,
          article,
          remoteBlocks,
          persistState
        })
      }
      return {
        ...base,
        action: apply ? 'finalized' : 'finalize',
        notes: [
          apply
            ? '远端正文与目标 hash、已确认块 ID 均一致，已登记 state/journal success'
            : '远端正文与目标 hash、已确认块 ID 均一致，可 --apply 登记 state'
        ]
      }
    }
    if (!content || !Array.isArray(content.chunks)) {
      return {
        ...base,
        action: 'manual',
        notes: ['缺少本地内容计划，无法判断远端是否等于已确认批次前缀']
      }
    }
    // 归属证据：远端顶层块必须与 journal 中“已确认且连续”的批次 id 完全
    // 同序一致。内容 hash 只能证明文案相同，不能证明这些块属于本事务；
    // 且任何未确认块都不能依据 hash 接受。
    const confirmed = confirmedPrefixIds(entry)
    if (!confirmed) {
      return {
        ...base,
        action: 'manual',
        notes: [
          'journal 已确认批次的块 ID 记录不完整（缺 ids 或数量不一致）；无法证明远端归属，拒绝推进或 append'
        ]
      }
    }
    if (!sameIdOrder(remoteBlocks.map(block => block.id), confirmed)) {
      return {
        ...base,
        action: 'manual',
        notes: [
          '远端顶层块 ID/顺序与 journal 已确认前缀不一致（可能被替换、重排或含未确认块）；未推进 journal、未 append',
          '未确认部分不会依据内容 hash 接受，需要人工核验'
        ]
      }
    }
    const match = matchPrefix(remoteBlocks, content.chunks)
    if (!match.ok) {
      return {
        ...base,
        action: 'manual',
        notes: [match.reason, '不会自动重试 append 或覆盖远端']
      }
    }
    if (apply) {
      const startIndex = chunkIndexForCount(content.chunks, confirmed.length)
      if (startIndex === null) {
        return {
          ...base,
          action: 'manual',
          notes: ['无法把远端块数与批次边界对应，停止']
        }
      }
      entry.batchHashes = content.batchHashes
      entry.targetHash = content.targetHash
      entry.status =
        startIndex >= content.chunks.length ? 'verifying' : 'appending'
      persist(journal, entry)
      if (startIndex < content.chunks.length) {
        await appendChunks({
          client,
          journal,
          entry,
          chunks: content.chunks,
          startIndex
        })
      }
      const verified = await verifyPageHash(
        client,
        entry.pageId,
        content.targetHash,
        'recovery 正文',
        { onUncertain: err => markNeedsRecovery(journal, entry, err.code, err.message, { remoteHash: null }) }
      )
      if (!verified.ok) {
        throw new SyncBlockedError(
          'recovery.verify-failed',
          `recovery append 后 hash 仍不一致（实际 ${verified.actualHash}）`
        )
      }
      const proof = finalizeProof(entry, verified.blocks)
      if (!proof.ok) {
        throw markNeedsRecovery(
          journal,
          entry,
          'recovery.finalize-unproven',
          `recovery append 后无法证明块归属：${proof.reason}`
        )
      }
      finalizeVerified({
        journal,
        entry,
        state,
        article,
        remoteBlocks: verified.blocks,
        persistState
      })
      return {
        ...base,
        remoteHash: verified.actualHash,
        action: 'resumed',
        notes: ['已从已确认批次前缀继续 append，并登记成功']
      }
    }
    return {
      ...base,
      action: 'resume-append',
      resumeFrom: match.count,
      notes: ['远端等于已确认批次前缀，可 --apply 继续 append 剩余批次']
    }
  }

  // update：默认只报告，不自动删除/覆盖。
  const oldSnapshot = entry.oldSnapshot || []
  if (entry.status === 'update-prepared' && content) {
    const expectedHash = hashBlockTree([...oldSnapshot])
    if (hashBlockTree(remoteBlocks) === expectedHash) {
      const oldIds = entry.oldManagedBlockIds || []
      if (
        !sameIdOrder(
          remoteBlocks.map(block => block.id),
          oldIds
        )
      ) {
        return {
          ...base,
          action: 'manual',
          notes: [
            '远端仍是旧内容 hash，但顶层块 ID 与旧托管块不一致（可能被复制/替换）；不会回滚 journal'
          ]
        }
      }
      if (apply) {
        // 远端仍是旧正文：事务尚未写入任何新内容，可只把 journal 回滚为
        // 上一次 success（不改远端），让后续 sync 重新做基线校验。
        entry.status = 'success'
        entry.targetHash = entry.remoteHash
        entry.managedBlockIds = entry.oldManagedBlockIds
        entry.batches = []
        entry.currentBatch = 0
        entry.archivedBlockIds = []
        entry.newBatchHashes = []
        entry.totalBatches = 0
        entry.oldSnapshot = null
        entry.oldManagedBlockIds = []
        entry.error = null
        persist(journal, entry)
        return {
          ...base,
          status: 'success',
          action: 'reset',
          notes: [
            '远端仍是旧正文，事务未写入新内容；已把 journal 恢复为上次成功状态，可重新执行 sync'
          ]
        }
      }
      return {
        ...base,
        action: 'reset-journal',
        notes: [
          '远端仍是旧正文，事务未写入新内容；可 --apply 只回滚 journal 状态（不改远端），然后重新 sync'
        ]
      }
    }
  }
  if (
    (entry.status === 'update-appended' ||
      entry.status === 'update-archiving' ||
      entry.status === 'needs-recovery') &&
    content
  ) {
    const expected = hashBlockTree([
      ...oldSnapshot,
      ...content.notionBlocks
    ])
    if (remoteHash === expected) {
      return {
        ...base,
        action: 'manual',
        notes: ['远端是旧+新正文，尚未完成归档；请人工核验后再处理']
      }
    }
  }
  if (remoteHash === entry.targetHash) {
    const proof = finalizeProof(entry, remoteBlocks)
    if (!proof.ok) {
      return {
        ...base,
        action: 'manual',
        notes: [
          proof.reason,
          '远端内容等于目标 hash，但无法证明块归属；不会 finalize，state 不变'
        ]
      }
    }
    if (apply) {
      finalizeVerified({
        journal,
        entry,
        state,
        article,
        remoteBlocks,
        persistState
      })
    }
    return {
      ...base,
      action: apply ? 'finalized' : 'finalize',
      notes: [
        apply
          ? '远端已是目标正文且块 ID 与已确认批次一致，已登记 state/journal success'
          : '远端已是目标正文且块 ID 与已确认批次一致，可 --apply 登记 state'
      ]
    }
  }
  return {
    ...base,
    action: 'manual',
    notes: ['远端内容不属于可证明的安全中间状态；不会自动覆盖或删除']
  }
}

function publicSyncResult(result) {
  if (!result) return null
  return {
    kind: result.kind,
    operation: result.operation,
    pageId: result.pageId || null,
    targetHash: result.targetHash || null,
    remoteHash: result.remoteHash || null,
    previousHash: result.previousHash || null,
    batches: result.batches || 0,
    appended: result.appended || 0,
    archived: result.archived || 0,
    blockCount: result.blockCount || 0,
    media: result.media || null,
    preflight: result.preflight || null,
    wouldWrite: Boolean(result.wouldWrite),
    journalStatus: result.journalStatus || null,
    notes: result.notes || [],
    diagnostics: result.diagnostics || []
  }
}

module.exports = {
  SyncBlockedError,
  prepareContent,
  runSync,
  runCreate,
  runUpdate,
  verifyUpdateBaseline,
  recoverSync,
  publicSyncResult,
  matchPrefix,
  chunkIndexForCount,
  sameIdSet,
  sameIdOrder
}
