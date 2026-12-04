'use strict'

const { runAutoPrepare, scanArticle, manualIdentityReview } = require('./auto-prepare')
const { createPersistenceGuard, isPersistenceError } = require('./auto-write-guard')
const { QueueStore, QueueError } = require('./queue')
const { WorkLockError, acquireWriteLock, assertOutsideRoot, createWorkLock, assertWorkFilesDisjoint } = require('./work-lock')
const { StateStore, mockStatePath } = require('./state')
const { JournalStore, mockJournalPath } = require('./journal')
const { resolveMapping } = require('./mapping')
const { isSingleLevelDirName } = require('./article')
const { createNotionMockClient } = require('./notion-mock-client')
const { runSchemaPreflight } = require('./preflight')
const { runSync } = require('./sync')
const { runPublish } = require('./publish')
const path = require('path')
const crypto = require('crypto')

const HASH = /^[a-f0-9]{64}$/

// 终态/已推进的 stage：再次 once 时既不再 prepare，也不重复 create/sync/publish。
const SETTLED_STAGES = new Set(['published', 'needs-reconciliation', 'synced', 'publishing'])
// 若一次运行在这些 stage 上崩溃/落盘失败，说明远端写入可能已发出但本地结果未完成。
// 重启只做本地只读核对，绝不自动重放。
const IN_FLIGHT_STAGES = new Set(['prepared', 'synced', 'publishing'])
const JOURNAL_TERMINAL = new Set(['success', 'failed'])
// 事务结果不确定的判定只看 journal 事务状态（markNeedsRecovery 会显式写 needs-recovery），
// 绝不根据 error.code/message 里的不确定关键词升级：确定性错误（preflight/schema/本地/
// sync 前置）即使 code 含 recovery/incomplete，也只落可重试的 blocked。

function isHash(value) {
  return typeof value === 'string' && HASH.test(value)
}

function persistableStage(status) {
  return status === 'unstable' || status === 'pending-ai' ? 'pending' : 'blocked'
}

function queueEntry({ sourceId, snapshotHash, contentHash, assetsHash, stage, pageId, databaseId, providerIdentity, expectedUrl, journalRef, dir }) {
  const entry = { sourceId, snapshotHash, contentHash, assetsHash, stage, pageId, databaseId, providerIdentity, expectedUrl, journalRef }
  // 只持久化相对文章目录名（一级子目录），不存绝对路径；未读到目录时省略该字段。
  if (typeof dir === 'string' && dir !== '') entry.dir = dir
  return entry
}

// durable 目录 → 已登记 source ID 关联。state / journal 只按 source id 键存、本身没有
// 目录字段，唯一的持久目录关联是 queue 条目与 ready 缓存条目里的相对文章目录
// （一级子目录名）。任一来源声称同目录属于不同 ID 时视为冲突：该目录改为禁止
// （绑定为空串），不放行任何一个 ID。
function buildDirectoryBindings({ cache, entries, stateArticles, journalEntries }) {
  const labels = new Map()
  const add = (dir, id) => {
    if (typeof dir !== 'string' || dir === '' || typeof id !== 'string' || id === '') return
    if (!labels.has(dir)) labels.set(dir, id)
    else if (labels.get(dir) !== id) labels.set(dir, '')
  }
  for (const [id, entry] of Object.entries(entries || {})) {
    if (entry && typeof entry === 'object') add(entry.dir, id)
  }
  for (const [id, entry] of Object.entries(stateArticles || {})) {
    if (entry && typeof entry === 'object') add(entry.dir, id)
  }
  // journal 条目现在带相对目录，作为 state/queue/cache 都缺失时的兜底关联。
  for (const [id, entry] of Object.entries(journalEntries || {})) {
    if (entry && typeof entry === 'object') add(entry.dir, id)
  }
  const articles = cache && typeof cache.articles === 'object' && !Array.isArray(cache.articles) ? cache.articles : {}
  for (const [id, entry] of Object.entries(articles)) {
    if (entry && typeof entry === 'object' && entry.status === 'ready') add(entry.dir, id)
  }
  const result = {}
  for (const [dir, id] of labels) result[dir] = id
  return result
}

// state/articles 或 journal/entries 里是否存在「缺 dir」的已登记条目。任一存在即为真：
// 这些旧记录无法从自身推断目录，只能靠 queue/cache 的耐久目录关联来确认候选身份。
function hasDirlessRegistered(stateArticles, journalEntries) {
  const missing = (collection) => Object.values(collection || {}).some(
    (entry) => entry && typeof entry === 'object' && !(typeof entry.dir === 'string' && entry.dir !== '')
  )
  return missing(stateArticles) || missing(journalEntries)
}

function entriesView(queue) {
  return Object.values(queue.data.entries).map(({ sourceId, stage, pageId, databaseId, expectedUrl }) => ({ sourceId, stage, pageId, databaseId, expectedUrl }))
}

// 从 prepare 的公开结果（prepared.articles）直接抽取「人工身份核对」候选：每条带
// {id,dir,status,reason}，reason==='directory-id-changed' 且诊断含 auto.legacy-dirless-unbound
// 即 unbound-identity，否则 directory-id-changed。使用 prepare 的最终分类（同一真相），
// 不重扫、不推断 ID，绝不用于放行/迁移/重试。只读。
function manualIdentityReviewFromArticles(articles) {
  const review = []
  const seenDirs = new Set()
  for (const item of Array.isArray(articles) ? articles : []) {
    // 身份判定用显式 identityRejected 标记，不依赖被冲突 sweep 改写的 reason。
    if (!item || !(item.identityRejected === true || item.reason === 'directory-id-changed')) continue
    if (typeof item.dir !== 'string' || item.dir === '') continue
    if (seenDirs.has(item.dir)) continue
    seenDirs.add(item.dir)
    review.push(manualIdentityReview({
      id: item.id,
      dir: item.dir,
      reason: 'directory-id-changed',
      diagnostics: item.diagnostics || []
    }))
  }
  return review
}

function emptySummary() {
  return { scanned: 0, ready: 0, unstable: 0, unchanged: 0, changedNeedsReview: 0, pending: 0, blocked: 0, survived: 0 }
}

// 重启核对：上一轮留下的 run 意图、未完成 stage 或非终态 journal 都算「写结果不明」。
// 只返回本地只读结论，不调用 client、不 prepare、不落盘、不重放。
function findInFlightIntent(queue, journal) {
  const run = queue.data.run
  if (run && typeof run === 'object') {
    return { kind: 'run-intent', id: run.id || null, startedAt: run.startedAt || null, phase: run.phase || null }
  }
  for (const entry of Object.values(queue.data.entries)) {
    if (entry && IN_FLIGHT_STAGES.has(entry.stage)) {
      return { kind: 'queue-stage', sourceId: entry.sourceId, stage: entry.stage }
    }
  }
  for (const [sourceId, entry] of Object.entries(journal.journal.entries)) {
    if (entry && !JOURNAL_TERMINAL.has(entry.status)) {
      return { kind: 'journal-stage', sourceId, status: entry.status }
    }
  }
  return null
}

function reconciliationResult(queue, intent) {
  return {
    status: 'needs-reconciliation',
    summary: emptySummary(),
    entries: entriesView(queue),
    boundary: {
      liveDisabled: true,
      remoteVerified: false,
      writeAborted: true,
      reconciliation: intent
    }
  }
}

// 消费 prepared 前按准备时的快照复核磁盘：sync 会再次经由 resolver 读取素材，
// 若正文原始字节或素材在准备后变化，就不能把后来内容当作已核验版本写入。
// 复核用的是 prepared 自带 sourceHash/assetsHash（与扫描快照同源），
// 缺少任一 hash 时不放行远端写。
// 注意：prepared.contentHash/hash 是「有效副本」的 hash（原始 frontmatter 叠加生成
// 的 tags/slug/summary 后重算），而 scanArticle().contentHash 是「原始扫描」的 hash；
// 只要 prepare 生成了 tags/slug/summary，两者本就不同，不能据此判定快照变化。
// 真正与磁盘原始快照一一对应的是 sourceHash（article.md 原始字节 sha256）与
// assetsHash（assets 聚合），因此只比较这两者。
function preparedSnapshotMatches(article) {
  if (typeof article.sourceHash !== 'string' || !HASH.test(article.sourceHash)) return false
  if (typeof article.assetsHash !== 'string' || !HASH.test(article.assetsHash)) return false
  try {
    const current = scanArticle({ dirName: article.dirName, articleDir: article.articleDir })
    return current.kind === 'ok' &&
      current.articleSourceHash === article.sourceHash &&
      current.assetsHash === article.assetsHash
  } catch (_) {
    return false
  }
}

async function runOnce({ root, queueFile, mode, schemaAllowlist, databaseId, stateFile, journalFile, tagger, taggerIdentity, allowedTags, previewOptions, createClient, mediaResolver, approvedArticle = null } = {}) {
  if (!root || !queueFile) throw new QueueError('auto.arguments', 'root and queue file are required')
  if (mode !== 'mock') throw new QueueError('auto.live-disabled', 'live 模式硬阻断；未读取 env/token、未调用网络')
  // 显式 mock-only 单篇授权意图。该声明仅缩窄候选集，不是安全提交授权，
  // 也不改变 CLI 默认整批流程；无效输入在任何工作文件/客户端触达前拒绝。
  if (approvedArticle !== null && (
    !approvedArticle || typeof approvedArticle !== 'object' ||
    !isSingleLevelDirName(approvedArticle.dir) ||
    typeof approvedArticle.sourceId !== 'string' || approvedArticle.sourceId.trim() === '' ||
    !isHash(approvedArticle.snapshotHash) || !isHash(approvedArticle.assetsHash) || !isHash(approvedArticle.contentHash)
  )) throw new QueueError('auto.approval-invalid', '单篇 mock 审核输入无效')
  // 与 CLI 同一套工作路径：mock 落在隔离命名空间，state/journal 与 queue 各自独立，
  // 锁路径与 CLI 写入时完全一致（<state>.lock / <queue>.lock）。
  const statePath = mockStatePath(stateFile || path.join(path.dirname(queueFile), 'state.json'))
  const journalPath = mockJournalPath(journalFile || path.join(path.dirname(queueFile), 'journal.json'))
  // 工作文件（含其锁）若落在待发布扫描根内，会和文章/素材混在一起，且可能被扫描
  // 或移动；准备任何写入前失败关闭。
  for (const [file, label] of [[queueFile, '队列'], [statePath, 'state'], [journalPath, 'journal']]) {
    try {
      assertOutsideRoot(file, root)
      assertOutsideRoot(`${path.resolve(file)}.lock`, root)
    } catch (error) {
      if (error instanceof WorkLockError) throw new QueueError(error.code, `${label}${error.message}`)
      throw error
    }
  }
  const locks = []
  const acquireAll = (targets) => {
    for (const { file, aliases, directions } of targets) {
      let release
      try {
        release = acquireWriteLock(file, { aliases, directions })
      } catch (error) {
        if (error instanceof WorkLockError) {
          // 区分「已被占用」与其他不安全绑定；任何失败都在 prepare/远端写之前停止。
          throw new QueueError(error.code, error.code === 'lock.busy' ? '写入锁已存在或无法创建' : error.message)
        }
        throw error
      }
      locks.push(release)
    }
  }
  const releaseAll = () => {
    while (locks.length > 0) {
      const release = locks.pop()
      try { release() } catch (_) { /* 释放失败不升级为业务错误；锁保留给人工核对 */ }
    }
  }
  // 本轮局部持久化边界：任何一个 queue/state/journal save 失败都会登记到 guard。
  const guard = createPersistenceGuard()
  try {
    // 队列、state、journal 三者及它们的 <file>.lock 不得有任意两个是同一物理文件
    // （hardlink/symlink/大小写别名）。先校验全部工作文件再取任何锁：Windows 上对硬链接
    // rename 会让另一路径静默消失，不能靠写入之后的检查补救。mock 变换（state.mock.json /
    // journal.mock.json）已在上方应用，因此「--state X --journal X」这类同基路径在变换后
    // 落成同一物理文件，同样在此被拒，不会在 client/文件读写之前被后一个同名文件覆写。
    const workFiles = [queueFile, statePath, journalPath]
    try {
      assertWorkFilesDisjoint(workFiles)
    } catch (error) {
      if (error instanceof WorkLockError) throw new QueueError(error.code, error.message)
      throw error
    }
    // 取锁后、任何读取/写入前再验一次：并发方可能在检查与加锁之间把某路径换成别名。
    for (const file of workFiles) {
      try {
        createWorkLock({ file })
      } catch (error) {
        if (error instanceof WorkLockError) throw new QueueError(error.code, error.message)
        throw error
      }
    }
    // 锁定顺序固定为 queue → state → journal；全部拿到后才读队列或 prepare。
    // runner 全程持有三把锁；CLI 对 sync/publish/recovery 只持 state、对 auto 不持锁，
    // 「runner 只持 queue」与「CLI 代持 queue 再继承」都不会出现；同一进程重复获取同一
    // 物理锁一律 lock.conflict，绝不靠继承后由另一方释放磁盘锁。
    acquireAll(workFiles.map(file => ({ file })))
    // 三个工作文件全程复用同一实例，并统一挂上落盘守卫：任一 save 失败即整轮中止。
    const queue = guard.protect('queue', new QueueStore(queueFile))
    queue.load()
    const stateStore = guard.protect('state', new StateStore(statePath))
    stateStore.load()
    const journalStore = guard.protect('journal', new JournalStore(journalPath))
    journalStore.load()

    // 上一轮若停在写意图/未完成 stage/journal 非终态，说明远端结果可能不明。
    // 此时只返回本地只读核对结论：不 prepare、不调用 client、不落盘、不重放。
    const inFlight = findInFlightIntent(queue, journalStore)
    if (inFlight) return reconciliationResult(queue, inFlight)

    // 从本地持久状态预先提取已登记 source ID。prepare 据此把已登记来源视为只读：
    // 不能因缺缓存再次触发 tagger，也不能重复推送已生效的稿件。
    const registeredSourceIds = new Set([
      ...Object.keys(stateStore.state.articles || {}),
      ...Object.keys(journalStore.journal.entries || {})
    ])
    const defaultDatabaseId = databaseId || (schemaAllowlist && schemaAllowlist.databaseId) || null
    // 只把「可重试」的 blocked 来源交给 prepare 强制重产出；needs-reconciliation /
    // published / synced 等终态或已推进项绝不在此列，避免误重试已生效的外部写。
    const retrySources = Object.values(queue.data.entries)
      .filter(entry => entry && entry.stage === 'blocked')
      .map(entry => entry.sourceId)
      .filter(sourceId => typeof sourceId === 'string' && sourceId !== '')
    // 目录 → 已登记 ID 的持久绑定（state/journal 登记 + queue/cache 目录关联）。
    // prepare 在 tagger/pending/cache 之前据此拦截「同目录换 ID」。
    const directorySourceIds = buildDirectoryBindings({
      cache: queue.data.cache,
      entries: queue.data.entries,
      stateArticles: stateStore.state.articles,
      journalEntries: journalStore.journal.entries
    })
    // legacy 缺 dir 保护（用户 2026-12-01 批准）：state/journal 是身份权威，但旧记录可能
    // 没有目录关联字段。只要存在这类「旧登记条目缺 dir」，就说明有已登记来源无法与任何
    // 候选目录可靠关联；此时任何「候选目录 ↔ 已登记 ID 无法建立可靠关联」的候选都必须
    // 失败关闭：不调用 tagger、不写新 ID 的 pending/ready/queue，也不发远端 mutation。
    // 只产生只读 reconciliation，不自动填充/迁移/删除历史映射。
    //   - 候选 ID == 某已登记 ID（含 legacy 缺 dir 那条）→ 由 prepare 的 readOnlyIds 只读跳过
    //     （旧记录 same-id 只读继续可用），不在此规则拦截；
    //   - 候选目录已由 queue/cache（带 dir）可靠绑定到当前候选 ID → 属新记录，正常放行；
    //   - 其余「无法确认身份」的候选一律失败关闭，代价是部分合法新稿被暂时阻塞，需人工核对。
    const legacyDirlessRegistered = hasDirlessRegistered(stateStore.state.articles, journalStore.journal.entries)
    const requireDirBinding = legacyDirlessRegistered ? { registeredSourceIds: [...registeredSourceIds] } : null
    // prepare 既产出整批分类，也产出审核模式所需的唯一 prepared 快照。审核与整批共用同一
    // 稳定性判定：单篇审核需要在「本轮已 stable→ready」的快照上精确命中，才能拿到底层正文/
    // frontmatter/assets；不能绕过 prepare 直接读盘发布。
    const invalidateSources = approvedArticle
      ? [...new Set([...retrySources, approvedArticle.sourceId])]
      : retrySources
    const prepared = await runAutoPrepare({ root, cache: queue.data.cache || { version: 1, articles: {}, pending: {} }, tagger, taggerIdentity, allowedTags, previewOptions, invalidateSources, readOnlySourceIds: [...registeredSourceIds], directorySourceIds, requireDirBinding })

    // 候选目录 → 候选 ID（prepare 循环开头基于同一稳定根枚举得出），用于 queue 丢失时
    // 从 queue-only 重新读到的文章重建相对目录；绝不用它放行或迁移 ID 绑定。
    const dirsById = new Map()
    for (const item of prepared.articles) {
      if (item && typeof item.id === 'string' && item.id !== '' && typeof item.dir === 'string' && item.dir !== '') {
        if (!dirsById.has(item.id)) dirsById.set(item.id, item.dir)
      }
    }

    let articles = []
    let articleViews = []
    let manualReviewSources = []
    let readOnlySources = []
    let registeredSources = new Set()

    if (approvedArticle) {
      // 单篇审核提交：prepare 结果必须精确命中「人类审核时看到的那一份」唯一快照。
      //   token.snapshotHash ↔ prepared.sourceHash（article.md 原始字节 + 规范化正文）；
      //   token.assetsHash   ↔ prepared.assetsHash（assets 聚合 hash）；
      //   token.contentHash  ↔ prepared.hash / contentHash（有效内容 hash，已含生成并审核过的
      //                         tags/slug/summary）。
      // 任一不符即失败关闭：绝不在审批之后重新生成 metadata 蒙混通过，因为生成值不进入
      // token.contentHash 时审批就不是同一份内容。preparedSnapshotMatches 再复核磁盘未变，
      // 防止 prepare 之后、发布之前正文/素材被改写。
      const approvedPrepared = (prepared.preparedArticles || []).filter(article =>
        article.dirName === approvedArticle.dir &&
        article.id === approvedArticle.sourceId &&
        article.sourceHash === approvedArticle.snapshotHash &&
        article.assetsHash === approvedArticle.assetsHash &&
        article.hash === approvedArticle.contentHash &&
        preparedSnapshotMatches(article)
      )
      const approvalMatched = approvedPrepared.length === 1 &&
        prepared.articles.filter(item => item.dir === approvedArticle.dir && item.id === approvedArticle.sourceId && item.status === 'ready').length === 1
      if (!approvalMatched) {
        // 不匹配：零持久化失败关闭。不写 cache、不写任何 queue 条目、不发布任何候选
        // （含被批准项），也不触碰其他候选的 pending/ready/queue。
        return {
          status: 'needs-review',
          summary: prepared.summary,
          articles: [],
          entries: entriesView(queue),
          boundary: {
            liveDisabled: true,
            remoteVerified: false,
            readOnlySources: [],
            manualReviewSources: [],
            mockOnlyApproval: { matched: false, writeAuthorization: false }
          }
        }
      }
      // 命中：只把被批准快照交给下发阶段。不提交 prepared.nextCache——其他候选的稳定性/
      // ready 缓存保持原状（只读），审核不会推进任何其他候选。
      const approved = approvedPrepared[0]
      articles = [approved]
      dirsById.set(approved.id, approved.dirName)
      registeredSources = new Set(prepared.articles.filter(item => typeof item.id === 'string' && registeredSourceIds.has(item.id)).map(item => item.id))
      const approvedView = prepared.articles.find(item => item.id === approvedArticle.sourceId && item.dir === approvedArticle.dir)
      articleViews = [approvedView
        ? { id: approvedView.id || null, dir: approvedView.dir || null, status: approvedView.status, reason: approvedView.reason || null }
        : { id: approvedArticle.sourceId, dir: approvedArticle.dir, status: 'ready', reason: null }]
      // 已登记来源仍只读：审核提交不会把已推进/已登记的稿件再次推送。
      if (registeredSources.has(approvedArticle.sourceId)) {
        const existing = queue.get(approvedArticle.sourceId)
        readOnlySources = [{ sourceId: approvedArticle.sourceId, stage: existing ? existing.stage : null, reason: 'registered-read-only' }]
      }
    } else {
      // 整批模式：提交 prepare 的下一版缓存，并为 hash 可绑定的未准备项落盘 pending/blocked。
      queue.data.cache = prepared.nextCache
      queue.save()
      registeredSources = new Set(prepared.articles.filter(item => typeof item.id === 'string' && registeredSourceIds.has(item.id)).map(item => item.id))
      // 已登记来源只做本地只读核对：显式回报被跳过的来源与队列现状，避免「无输出」
      // 被误读成正常发布成功；queue 缺项/blocked/新文件都不改变这一结论。
      const readOnlySeen = new Set()
      for (const item of prepared.articles) {
        if (typeof item.id !== 'string' || item.id === '') continue
        if (!registeredSources.has(item.id) || readOnlySeen.has(item.id)) continue
        readOnlySeen.add(item.id)
        const existing = queue.get(item.id)
        readOnlySources.push({ sourceId: item.id, stage: existing ? existing.stage : null, reason: 'registered-read-only' })
      }

      // 1) 只为 hash 可绑定的未准备项落盘 pending/blocked。
      //    没有有效 contentHash/assetsHash 的项（例如文章可解析但 assets 不可读）不能伪造
      //    hash 写进队列；它在 prepared.summary 中仍以 blocked 呈现，队列保持严格 schema。
      for (const item of prepared.articles) {
        if (typeof item.id !== 'string' || item.id === '') continue
        if (item.status === 'ready') continue
        if (registeredSources.has(item.id)) continue
        if (queue.get(item.id)) continue
        // 身份无法可靠确认（prepare 失败关闭）：不为这个新 ID 落 queue 条目，也不写 dir 绑定。
        // 判定用显式 identityRejected 标记，避免重复冲突 sweep 改写 reason 后绕过。
        if (item.identityRejected === true || item.reason === 'directory-id-changed') continue
        if (!isHash(item.contentHash) || !isHash(item.assetsHash)) continue
        queue.set(queueEntry({
          sourceId: item.id,
          snapshotHash: isHash(item.snapshotHash) ? item.snapshotHash : item.contentHash,
          contentHash: item.contentHash,
          assetsHash: item.assetsHash,
          stage: persistableStage(item.status),
          pageId: null,
          databaseId: defaultDatabaseId,
          providerIdentity: taggerIdentity || null,
          expectedUrl: item.url || null,
          journalRef: journalFile || null,
          dir: item.dir
        }))
      }
      // 本地「人工身份核对」候选：从 prepare 最终分类直接抽取（directory-id-changed），
      // 与 legacy 缺 dir / 目录换 ID 的失败关闭同源。它们是只读核对对象，不是可重试 blocked，
      // 也绝不冒充远端写结果未知的 needs-reconciliation。不调用 tagger、不写 queue/cache。
      manualReviewSources = manualIdentityReviewFromArticles(prepared.articles)
      articleViews = prepared.articles.map(({ id, dir, status, reason }) => ({ id: id || null, dir: dir || null, status, reason: reason || null }))
      articles = prepared.preparedArticles || []
    }

    // 2) 对准备好的文章执行 prepare→sync→publish；已推进的终态直接跳过。
    //    审核提交在进入这里之前已绑定唯一待提交快照，绝不再处理其他候选。
    let runStarted = false
    let needsStop = false
    for (const article of articles) {
      guard.failIfFaulted('before-article')
      let entry = queue.get(article.id)
      if (registeredSources.has(article.id)) continue
      if (entry && SETTLED_STAGES.has(entry.stage)) continue
      // 准备结果必须带可绑定的 content/assets hash，否则跳过而不是写坏队列。
      if (!isHash(article.contentHash) || !isHash(article.assetsHash)) continue
      // 准备后磁盘若已变化（正文/素材 hash 不再匹配准备快照），只落可重试阻断，
      // 不把后来读到的内容当成已核验版本写入。
      if (!preparedSnapshotMatches(article)) {
        queue.set(queueEntry({
          sourceId: article.id,
          snapshotHash: isHash(article.snapshotHash) ? article.snapshotHash : article.contentHash,
          contentHash: article.contentHash,
          assetsHash: article.assetsHash,
          stage: 'blocked',
          pageId: (entry && entry.pageId) || null,
          databaseId: defaultDatabaseId || (entry && entry.databaseId) || null,
          providerIdentity: taggerIdentity || null,
          expectedUrl: article.url || null,
          journalRef: journalFile || null,
          dir: article.dirName || (entry && entry.dir) || null
        }))
        continue
      }
      // 任何远端 mutation 前，先把「本轮正在写」的意图持久化；若本轮崩溃/落盘失败，
      // 重启只会读到这里并做只读核对，不再自动重放 create/append/status。
      if (!runStarted) {
        queue.data.run = {
          id: crypto.randomBytes(8).toString('hex'),
          startedAt: new Date().toISOString(),
          phase: 'writing'
        }
        queue.save()
        runStarted = true
      }
      const databaseForEntry = defaultDatabaseId || (entry && entry.databaseId) || null
      const relativeDir =
        (typeof article.dirName === 'string' && article.dirName) ||
        (entry && entry.dir) ||
        dirsById.get(article.id) ||
        null
      entry = queueEntry({
        sourceId: article.id,
        snapshotHash: isHash(article.snapshotHash) ? article.snapshotHash : article.contentHash,
        contentHash: article.contentHash,
        assetsHash: article.assetsHash,
        stage: 'prepared',
        pageId: (entry && entry.pageId) || null,
        databaseId: databaseForEntry,
        providerIdentity: taggerIdentity || null,
        expectedUrl: article.url || null,
        journalRef: journalFile || null,
        dir: relativeDir
      })
      queue.set(entry)
      if (!entry.databaseId) { entry.stage = 'blocked'; queue.set(entry); continue }

      try {
        const mappingResult = resolveMapping({})
        const client = createClient ? createClient() : createNotionMockClient({ databaseId: entry.databaseId, schema: schemaAllowlist })
        // 直接消费 runAutoPrepare 已核验的 prepared（正文/frontmatter/路径/hash/assets
        // 均来自同一快照），不再二次读盘拼装文章对象，也不把后来读到的素材当成原版本。
        // 相对文章目录只用于新同步记录的 durable 目录关联，不参与 payload。
        const effective = { ...article, hash: article.contentHash, relativeDir, diagnostics: article.diagnostics || [] }

        const preflight = await runSchemaPreflight({ client, source: 'mock', databaseId: entry.databaseId, mapping: mappingResult.mapping, values: mappingResult.values, article: effective, schemaAllowlist })
        if (!preflight.ok || !preflight.remoteSchemaFetched) throw new QueueError('auto.preflight', 'schema preflight failed')

        const sync = await runSync({ client, mode: 'mock', databaseId: entry.databaseId, article: effective, mapping: mappingResult.mapping, values: mappingResult.values, journal: journalStore, state: stateStore, mediaResolver, dryRun: false, persistState: true })
        guard.failIfFaulted('after-sync')
        entry.pageId = sync.pageId || entry.pageId
        // runSync 成功返回只会是 created/updated/noop；「远端写结果未知」经 markNeedsRecovery
        // 以异常抛出并在 catch 里按 journal status 归类，不会以 kind 返回。因此这里只按
        // 成功推进（synced）；绝不再把 sync.kind==='blocked' 错映射成 needs-reconciliation。
        entry.stage = 'synced'
        queue.set(entry)
        if (entry.stage !== 'synced') continue

        // 发布状态 mutation 前先落「publishing」意图（含 page/database/hashes 绑定）。
        entry.stage = 'publishing'
        queue.set(entry)
        guard.failIfFaulted('before-publish')

        const result = await runPublish({ client, mode: 'mock', databaseId: entry.databaseId, article: effective, mapping: mappingResult.mapping, values: mappingResult.values, journal: journalStore, state: stateStore, schemaAllowlist, mediaResolver, dryRun: false, confirmPublish: article.id })
        entry.stage = result.kind === 'published' || result.kind === 'already-published' ? 'published' : result.kind === 'publish-needs-confirmation' ? 'needs-reconciliation' : 'blocked'
        queue.set(entry)
      } catch (error) {
        // 持久化故障不可被文章级 catch 降级：任何 queue/state/journal 落盘失败都必须
        // 整轮中止，且不再 queue.set（guard 也已拒绝后续落盘）。
        if (guard.isFaulted() || isPersistenceError(error)) throw guard.abort('article-loop')
        // journal 可能已记录 pageId（create 已生效但后续失败）；把它补进队列终态绑定，
        // 避免 needs-reconciliation 条目缺 page 而无法核验。不删除/不重置 journal。
        let record = null
        try {
          record = journalStore.get(article.id)
        } catch (_journalError) { /* journal 不可读时保持未知，仍按失败关闭处理 */ }
        if (!entry.pageId && record && record.pageId) entry.pageId = String(record.pageId)
        // 重写后的条目按本轮目录继续保留目录关联（不丢 dir）。
        if (relativeDir && !entry.dir) entry.dir = relativeDir
        // 只有 journal 事务明确停在 needs-recovery（markNeedsRecovery 已把该来源置为
        // 不确定）才证明外部 mutation 结果未知，必须落 needs-reconciliation 并禁止重跑；
        // 否则（含 journal 无记录 / 确定性前置失败）只落可重试的 blocked。
        entry.stage = record && record.status === 'needs-recovery'
          ? 'needs-reconciliation'
          : 'blocked'
        queue.set(entry)
      }
      // 统一「远端写结果未知」出口：runPublish 正常返回 publish-needs-confirmation（写后
      // 响应/回读未知）与 catch 里 journal 明确 needs-recovery 都必须走同一停机路径。
      // 本轮立即停止，不处理后续文章（零 mutation），并保留写意图供重启全轮只读核对。
      if (entry.stage === 'needs-reconciliation') {
        needsStop = true
        break
      }
    }

    // 本轮正常结束才清写意图；未知结果（needsStop）必须保留 run 意图给重启只读核对。
    // 清理落盘失败同样属于持久化失败，抛错并保留意图给重启核对。
    if (!needsStop && runStarted && queue.data.run) {
      delete queue.data.run
      queue.save()
    }

    // 顶层 status：远端结果未知 → needs-reconciliation；仅本地人工身份核对 → needs-review；
    // 否则 ok。needs-review 明确不是远端写结果未知，调用方不得当作可重试或已发布。
    const status = needsStop
      ? 'needs-reconciliation'
      : manualReviewSources.length > 0
        ? 'needs-review'
        : 'ok'
    return {
      status,
      summary: prepared.summary,
      articles: articleViews,
      entries: entriesView(queue),
      // 审核提交不匹配会在上方提前返回 matched:false；能走到这里即命中唯一快照。
      boundary: { liveDisabled: true, remoteVerified: false, readOnlySources, manualReviewSources, ...(approvedArticle ? { mockOnlyApproval: { matched: true, writeAuthorization: false } } : {}) }
    }
  } catch (error) {
    if (guard.isFaulted() && !isPersistenceError(error)) throw guard.abort('run-once')
    throw error
  } finally { releaseAll() }
}

module.exports = { runOnce }
