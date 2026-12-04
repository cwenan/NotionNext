#!/usr/bin/env node
'use strict'

/**
 * 本地文章 CLI（离线安全版）。
 *
 * 默认只读：不读取 .env、不联网、不实例化 Notion SDK client。
 * sync / publish 的写入事务只在显式 --mock 下运行；live 写入、live publish、
 * 图片上传与 revalidate 仍未接线，相关动作会安全停止并列出所需授权。
 */

const fs = require('fs')
const path = require('path')
const {
  parseArgs,
  parseCategoryPrefixMap,
  HELP_TEXT
} = require('./lib/cli-args')
const { loadArticle } = require('./lib/article')
const { parseMarkdown, summarizeBlocks } = require('./lib/markdown')
const { runSeoChecks } = require('./lib/seo')
const { resolveMapping } = require('./lib/mapping')
const { buildPropertyPayload } = require('./lib/payload')
const { buildPreview } = require('./lib/preview')
const {
  StateStore,
  StateError,
  defaultStatePath,
  mockStatePath,
  findStateConflicts,
  validateEntryAgainstArticle
} = require('./lib/state')
const {
  PushBlockedError,
  planSync,
  assertWriteAllowed,
  runMockPush,
  writeNotImplemented,
  buildRevalidatePlan
} = require('./lib/push')
const { createInMemoryClient } = require('./lib/mock-client')
const {
  JournalStore,
  JournalError,
  defaultJournalPath,
  mockJournalPath,
  publicJournalEntry
} = require('./lib/journal')
const { createNotionMockClient } = require('./lib/notion-mock-client')
const { createLiveClient, LiveClientError } = require('./lib/live-client')
const {
  runSchemaPreflight,
  publicPreflight,
  PreflightError
} = require('./lib/preflight')
const { createManifestResolver, MediaBlockedError } = require('./lib/media')
const {
  runPublish,
  publicPublishResult,
  PublishBlockedError
} = require('./lib/publish')
const {
  runSync,
  recoverSync,
  publicSyncResult,
  SyncBlockedError
} = require('./lib/sync')
const { runOnce } = require('./lib/auto-runner')
const { QueueError } = require('./lib/queue')
const lock = require('./lib/work-lock')
const { WorkLockError } = lock
const {
  createDiagnostic,
  sortDiagnostics,
  countBySeverity,
  formatDiagnostic
} = require('./lib/diagnostics')

function write(io, stream, text) {
  io[stream](text.endsWith('\n') ? text : `${text}\n`)
}

function readJsonFile(file, code, diagnostics) {
  try {
    return JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'))
  } catch (error) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code,
        file,
        message: `无法读取或解析 JSON: ${file}（${error.message}）`,
        suggestion: '检查文件路径与 JSON 语法'
      })
    )
    return null
  }
}

const UNKNOWN_SLUG_OWNER = '<unknown-owner>'

function normalizeSlugIndex(raw) {
  if (!raw) return {}
  if (Array.isArray(raw)) {
    // 数组形式只给出 slug，没有 owner；已占用必须保守当成冲突，而不是空列表。
    return raw.reduce((acc, slug) => {
      if (typeof slug === 'string' && slug) acc[slug] = [UNKNOWN_SLUG_OWNER]
      return acc
    }, {})
  }
  if (typeof raw === 'object') {
    const out = {}
    for (const [slug, ids] of Object.entries(raw)) {
      const list = Array.isArray(ids) ? ids : [String(ids)]
      out[slug] = list.length > 0 ? list : [UNKNOWN_SLUG_OWNER]
    }
    return out
  }
  return {}
}

function mergeSlugIndexes(...indexes) {
  const merged = {}
  for (const index of indexes) {
    for (const [slug, ids] of Object.entries(index || {})) {
      merged[slug] = [...new Set([...(merged[slug] || []), ...(ids || [])])]
    }
  }
  return merged
}

function dedupeDiagnostics(diagnostics) {
  const seen = new Set()
  const out = []
  for (const item of diagnostics) {
    const key = [
      item.severity,
      item.code,
      item.file,
      item.line,
      item.message
    ].join('|')
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

function emptyParsed() {
  return { blocks: [], diagnostics: [], images: [], links: [], headings: [] }
}

function addError(diagnostics, code, message, suggestion, file = null) {
  diagnostics.push(
    createDiagnostic({
      severity: 'error',
      code,
      file,
      message,
      suggestion
    })
  )
}

function resolveMode(flags) {
  if (flags.mock && flags.live) return { error: '不能同时使用 --mock 与 --live' }
  if (flags.mock) return { mode: 'mock' }
  if (flags.live) return { mode: 'live' }
  return { error: '需要显式 --mock（注入内存 client）或 --live（真实 client）' }
}

/**
 * CLI 写入锁：与 auto runner 共用 lib/work-lock.js 的路径协议（<工作文件>.lock、
 * nonce owner、拒绝真实文件别名与无法安全绑定的路径）。CLI 之后要写的 state/journal
 * 作为别名传入，二者任一是同一物理文件都拒绝，而不是静默共用一个锁。
 */
function acquireWriteLock(filePath, options = {}) {
  return lock.acquireWriteLock(filePath, options)
}

// 工作文件不能落在待发布扫描根（文章/素材）里。
function assertWritePathsOutsideRoot(root, files) {
  if (typeof root !== 'string' || root.trim() === '') {
    throw new WorkLockError('root.invalid', '待发布目录缺失')
  }
  for (const file of files.concat(files.map(file => `${path.resolve(file)}.lock`))) {
    if (file === null || file === undefined) continue
    lock.assertOutsideRoot(file, root)
  }
}

function effectivePaths(flags) {
  const baseState = flags.state
    ? path.resolve(flags.state)
    : defaultStatePath()
  const baseJournal = flags.journal
    ? path.resolve(flags.journal)
    : defaultJournalPath()
  return {
    stateFile: flags.mock ? mockStatePath(baseState) : baseState,
    journalFile: flags.mock ? mockJournalPath(baseJournal) : baseJournal
  }
}

function loadJournalOrReport(journalFile, diagnostics) {
  const journal = new JournalStore(journalFile)
  try {
    journal.load()
    return journal
  } catch (error) {
    if (!(error instanceof JournalError)) throw error
    addError(
      diagnostics,
      error.code,
      error.message,
      '修正或移走 journal 后再运行；不要删除后盲目重试 create'
    )
    return null
  }
}

function loadStateOrReport(stateFile, diagnostics) {
  const store = new StateStore(stateFile)
  try {
    store.load()
    return store
  } catch (error) {
    if (!(error instanceof StateError)) throw error
    addError(
      diagnostics,
      error.code,
      error.message,
      '修正或移走状态文件后重试；不要手工塞入凭据'
    )
    return null
  }
}

function loadMapping(flags, diagnostics) {
  try {
    const overrides = flags.mapping
      ? readJsonFile(flags.mapping, 'mapping.invalid-json', diagnostics) || {}
      : {}
    return resolveMapping(overrides)
  } catch (error) {
    addError(diagnostics, 'mapping.invalid', error.message)
    return resolveMapping()
  }
}

function createClientForMode({
  mode,
  flags,
  schemaAllowlist,
  diagnostics,
  createClient
}) {
  if (typeof createClient === 'function') {
    return createClient({ mode, flags, schemaAllowlist })
  }
  if (mode === 'mock') {
    return createNotionMockClient({
      databaseId: flags.database || (schemaAllowlist && schemaAllowlist.databaseId),
      schema: schemaAllowlist
    })
  }
  try {
    return createLiveClient({
      mode,
      databaseId: flags.database,
      env: process.env
    })
  } catch (error) {
    if (!(error instanceof LiveClientError)) throw error
    addError(
      diagnostics,
      error.code,
      error.message,
      'live 只允许使用专用 NOTION_PUBLISH_TOKEN；本工具不读取/回显其它 token'
    )
    return null
  }
}

function buildReport({ command, target, flags }) {
  const diagnostics = []
  const notes = []
  const report = {
    command,
    article: null,
    state: null,
    plan: null,
    mapping: null,
    payload: null,
    markdown: null,
    preview: null,
    diagnostics,
    write: null
  }

  if (!target) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'cli.target-required',
        message: '缺少文章目录参数',
        suggestion:
          '用法: node scripts/publish-articles/index.js check <文章目录>'
      })
    )
    report.counts = countBySeverity(diagnostics)
    report.notes = notes
    return report
  }

  const baseStateFile = flags.state
    ? path.resolve(flags.state)
    : defaultStatePath()
  // mock 写入使用隔离状态，绝不污染真实同步记录。
  const stateFile = flags.mock ? mockStatePath(baseStateFile) : baseStateFile
  const store = new StateStore(stateFile)
  try {
    store.load()
  } catch (error) {
    if (!(error instanceof StateError)) throw error
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: error.code,
        file: path.basename(stateFile),
        message: error.message,
        suggestion: '修正或移走状态文件后重试；不要手工塞入凭据'
      })
    )
  }

  let mapping = null
  let values = null
  try {
    const overrides = flags.mapping
      ? readJsonFile(flags.mapping, 'mapping.invalid-json', diagnostics) || {}
      : {}
    const resolved = resolveMapping(overrides)
    mapping = resolved.mapping
    values = resolved.values
  } catch (error) {
    diagnostics.push(
      createDiagnostic({
        severity: 'error',
        code: 'mapping.invalid',
        message: error.message
      })
    )
    mapping = resolveMapping().mapping
    values = resolveMapping().values
  }

  const schema = flags.schema
    ? readJsonFile(flags.schema, 'schema.invalid-json', diagnostics)
    : null
  const schemaProvided = Boolean(flags.schema)

  const article = loadArticle(target)
  report.article = {
    dir: article.articleDir,
    file: article.articleFile,
    relativeFile: article.file,
    id: article.frontmatter ? article.frontmatter.id : null,
    title: article.frontmatter ? article.frontmatter.title : null,
    slug: article.frontmatter ? article.frontmatter.slug : null,
    localStatus: article.frontmatter ? article.frontmatter.status : null,
    hash: article.hash,
    cover: article.cover ? article.cover.path : null
  }

  const parsed = article.frontmatter
    ? parseMarkdown(article.body, { bodyStartLine: article.bodyStartLine })
    : emptyParsed()

  let entry = null
  if (article.frontmatter && article.frontmatter.id) {
    entry = store.get(article.frontmatter.id)
    for (const item of findStateConflicts(store, article))
      diagnostics.push(item)
    for (const item of validateEntryAgainstArticle(store, article)) {
      diagnostics.push(item)
    }
  }

  let fileSlugIndex = {}
  if (flags['slug-index']) {
    fileSlugIndex = normalizeSlugIndex(
      readJsonFile(flags['slug-index'], 'slug-index.invalid-json', diagnostics)
    )
  }
  const slugIndex = mergeSlugIndexes(store.slugIndex(), fileSlugIndex)

  const seoDiagnostics = article.frontmatter
    ? runSeoChecks(article, parsed, { slugIndex, file: article.file })
    : []

  const payload = article.frontmatter
    ? buildPropertyPayload(article, { mapping, values, schema })
    : null
  report.payload = payload
    ? {
        verified: payload.verified,
        properties: payload.properties,
        pageCover: payload.pageCover,
        notes: payload.notes,
        diagnostics: payload.diagnostics
      }
    : null
  report.mapping = { mapping, values }
  report.markdown = {
    summary: summarizeBlocks(parsed.blocks),
    images: parsed.images,
    links: parsed.links,
    headings: parsed.headings
  }
  report.state = {
    file: stateFile,
    exists: store.exists,
    registered: entry
      ? { pageId: entry.pageId, baseHash: entry.baseHash }
      : null
  }

  const plan = payload
    ? planSync({ article, payload, store, schemaProvided, slugIndex })
    : { kind: 'blocked', pageId: null, diagnostics: [] }
  report.plan = { kind: plan.kind, pageId: plan.pageId }

  let preview = null
  if (article.frontmatter && command !== 'help') {
    let categoryPrefixMap = {}
    try {
      categoryPrefixMap = parseCategoryPrefixMap(flags['category-prefix-map'])
    } catch (error) {
      diagnostics.push(
        createDiagnostic({
          severity: 'error',
          code: 'preview.invalid-category-map',
          message: error.message
        })
      )
    }
    preview = buildPreview(article, {
      siteUrl: flags['site-url'],
      postUrlPrefix: flags['post-prefix'],
      categoryPrefixMap,
      pseudoStatic: Boolean(flags['pseudo-static']),
      registeredSlug: entry ? entry.slug : null
    })
    report.preview = preview
  }

  const allDiagnostics = dedupeDiagnostics([
    ...diagnostics,
    ...article.diagnostics,
    ...parsed.diagnostics,
    ...seoDiagnostics,
    ...(payload ? payload.diagnostics : []),
    ...plan.diagnostics
  ])
  report.diagnostics = sortDiagnostics(allDiagnostics)
  report.counts = countBySeverity(report.diagnostics)
  // A2: 任何阻断诊断都必须在副作用前生效：plan 不能继续显示 new/update/noop。
  if (report.counts.error > 0 && report.plan && report.plan.kind !== 'blocked') {
    report.plan.kind = 'blocked'
  }
  report.notes = notes
  return report
}

function printPreview(report, push) {
  const preview = report.preview
  if (!preview) return
  push(`SEO 预览 (${preview.status}):`)
  push(`  URL: ${preview.url || 'unresolved'}`)
  push(`  title: ${preview.title || '(缺失)'}`)
  push(`  summary: ${preview.summary || '(缺失)'}`)
  for (const unresolved of preview.unresolved) {
    push(`  unresolved: ${unresolved}`)
  }
  for (const note of preview.notes) push(`  note: ${note}`)
  const revalidate = buildRevalidatePlan(preview)
  push(`revalidate 计划 (${revalidate.status}):`)
  if (revalidate.paths.length > 0) {
    push(`  paths: ${revalidate.paths.join(', ')}`)
  }
  push(`  ${revalidate.note}`)
}

function formatText(report) {
  const lines = []
  const push = line => lines.push(line)
  push(
    `=== ${report.command}: ${report.article ? report.article.dir : '(无)'} ===`
  )
  if (report.article) {
    push(
      `文章: ${report.article.id || '(无 id)'} / ${
        report.article.title || '(无 title)'
      }`
    )
  }
  if (report.plan) {
    const labels = {
      new: 'new（本地未登记）',
      update: 'update（已登记且内容有变化）',
      noop: 'noop（内容 hash 未变）',
      blocked: 'blocked（存在阻断项）',
      created: 'created（已创建并验证）',
      updated: 'updated（已更新并验证）'
    }
    push(
      `计划: ${labels[report.plan.kind] || report.plan.kind}${
        report.plan.pageId ? ` (page ${report.plan.pageId})` : ''
      }`
    )
  }
  push('')
  return { lines, push }
}

function renderText(report, io) {
  const { lines, push } = formatText(report)
  const mapping = report.mapping && report.mapping.mapping
  if (mapping) {
    const properties = (report.payload && report.payload.properties) || {}
    push('属性映射草案:')
    for (const field of Object.keys(mapping)) {
      const target = mapping[field]
      const property = properties[target]
      const status = property
        ? property.verified
          ? 'allowlist-verified'
          : '未核验'
        : '未生成'
      push(`  ${field} -> ${target} (${status})`)
    }
    if (report.payload && report.payload.pageCover) {
      push(
        `  cover -> 页面顶层封面（待上传: ${report.payload.pageCover.localPath}）`
      )
    }
    push('')
  }
  if (report.markdown) {
    const summary = report.markdown.summary
    push(
      `正文块: ${summary.total} (${Object.entries(summary.counts)
        .map(([type, count]) => `${type} ${count}`)
        .join(', ')})`
    )
    if (summary.excerpt)
      push(`摘要预览: ${summary.excerpt.replace(/\n/g, ' ')}`)
    if (report.markdown.images.length > 0) {
      push(`待上传图片 (${report.markdown.images.length}):`)
      for (const image of report.markdown.images) {
        push(`  - ${image.src}${image.remote ? ' (远程, 不会上传)' : ''}`)
      }
    }
    push('')
  }
  if (report.preview) {
    printPreview(report, push)
    push('')
  }
  if (report.preflight) {
    push(
      `Schema preflight (${report.preflight.source}): ${
        report.preflight.ok ? 'ok' : 'blocked'
      }`
    )
    push(`  remoteVerified: ${Boolean(report.preflight.remoteVerified)}`)
    push(`  remoteSchemaFetched: ${Boolean(report.preflight.remoteSchemaFetched)}`)
    if (report.preflight.claimedBy) {
      push(`  本地声明: ${report.preflight.claimedBy}（不作为远端验证证据）`)
    }
    push('')
  }
  if (report.sync) {
    push(
      `Sync 事务 (${report.sync.kind || report.sync.blocked || 'unknown'}): ${
        report.sync.pageId || '(no page)'
      }`
    )
    if (report.sync.targetHash) push(`  contentHash: ${report.sync.targetHash}`)
    if (report.sync.batches) push(`  batches: ${report.sync.batches}`)
    if (report.sync.media) {
      push(
        `  media: ${report.sync.media.blocked ? 'blocked' : 'ok'}${
          report.sync.media.cover ? ` (cover ${report.sync.media.cover.url})` : ''
        }`
      )
    }
    for (const note of report.sync.notes || []) push(`  note: ${note}`)
    if (report.sync.message) push(`  message: ${report.sync.message}`)
    push('')
  }
  if (report.recovery) {
    push(
      `Recovery (${report.recovery.status} / ${report.recovery.action}): remote=${report.recovery.remote}`
    )
    if (report.recovery.pageId) push(`  pageId: ${report.recovery.pageId}`)
    for (const note of report.recovery.notes || []) push(`  note: ${note}`)
    push('')
  }
  if (report.publish) {
    push(
      `Publish (${report.publish.kind}${
        report.publish.mode ? ` / ${report.publish.mode}` : ''
      }):`
    )
    push(`  currentStatus: ${report.publish.currentStatus ?? '(未读取)'}`)
    push(`  targetStatus: ${report.publish.targetStatus ?? '(未知)'}`)
    push(`  wouldWrite: ${Boolean(report.publish.wouldWrite)}`)
    push(`  needsConfirmation: ${Boolean(report.publish.needsConfirmation)}`)
    for (const note of report.publish.notes || []) push(`  note: ${note}`)
    push('')
  }
  if (report.command === 'auto' && report.boundary) {
    push('')
    push(`自动运行状态: ${report.status}`)
    const manual = Array.isArray(report.boundary.manualReviewSources) ? report.boundary.manualReviewSources : []
    if (manual.length > 0) {
      push('人工身份核对（本地只读，非远端结果未知，不可当可重试）:')
      for (const item of manual) {
        push(`  - dir ${item.dir || '(未知)'} / sourceId ${item.sourceId || '(无)'} / ${item.reason || ''}: ${item.message || ''}`)
      }
    }
    push('')
  }
  if (report.diagnostics.length === 0) {
    push('诊断: 无')
  } else {
    push(
      `诊断 (error ${report.counts.error} / warning ${report.counts.warning} / info ${report.counts.info}):`
    )
    for (const item of report.diagnostics) push(formatDiagnostic(item))
  }
  if (report.write) {
    push('')
    push(
      `写入编排 (${report.write.mode}): ${JSON.stringify(report.write.result)}`
    )
  }
  io.out(`${lines.join('\n')}\n`)
}

function resolveExitCode(report, blocked) {
  if (blocked) return 2
  if (report.counts && report.counts.error > 0) return 1
  return 0
}

async function executePreflight({ command, target, flags }) {
  const report = buildReport({ command, target, flags })
  const diagnostics = [...report.diagnostics]
  const schemaAllowlist = flags.schema
    ? readJsonFile(flags.schema, 'schema.invalid-json', diagnostics)
    : null
  const resolvedMode = resolveMode(flags)
  const mode = resolvedMode.mode || null
  if (resolvedMode.error) {
    addError(diagnostics, 'preflight.mode-required', resolvedMode.error)
  }
  const databaseId =
    flags.database || (schemaAllowlist && schemaAllowlist.databaseId)
  if (!databaseId) {
    addError(
      diagnostics,
      'preflight.database-required',
      'preflight 需要 --database 或 schema 文件里的 databaseId'
    )
  }
  if (mode === 'mock' && !schemaAllowlist) {
    addError(
      diagnostics,
      'preflight.mock-schema-required',
      'mock preflight 需要 --schema 作为注入 client 的远端 schema 快照'
    )
  }
  if (
    target &&
    mode &&
    databaseId &&
    !diagnostics.some(item => item.severity === 'error')
  ) {
    const article = loadArticle(target)
    const { mapping, values } = loadMapping(flags, diagnostics)
    const mappingOk = !diagnostics.some(item => item.severity === 'error')
    const client = mappingOk
      ? createClientForMode({
          mode,
          flags,
          schemaAllowlist,
          diagnostics
        })
      : null
    if (client && article.frontmatter) {
      try {
        const result = await runSchemaPreflight({
          client,
          source: mode,
          databaseId,
          mapping,
          values,
          article,
          schemaAllowlist
        })
        report.preflight = publicPreflight(result)
        diagnostics.push(...result.diagnostics)
      } catch (error) {
        if (!(error instanceof PreflightError)) throw error
        addError(
          diagnostics,
          error.code,
          error.message,
          '确认 integration 授权、database id 与 schema 快照'
        )
        report.preflight = { source: mode, databaseId, ok: false }
      }
    }
  }
  report.diagnostics = sortDiagnostics(dedupeDiagnostics(diagnostics))
  report.counts = countBySeverity(report.diagnostics)
  return { report, exitCode: resolveExitCode(report, false) }
}

async function executeSync({ command, target, flags, hooks = {} }) {
  const report = buildReport({ command, target, flags })
  const diagnostics = [...report.diagnostics]
  const paths = effectivePaths(flags)
  const journal = loadJournalOrReport(paths.journalFile, diagnostics)
  const store = loadStateOrReport(paths.stateFile, diagnostics)
  const schemaAllowlist = flags.schema
    ? readJsonFile(flags.schema, 'schema.invalid-json', diagnostics)
    : null
  const mediaManifest = flags['media-manifest']
    ? readJsonFile(flags['media-manifest'], 'media.manifest-invalid', diagnostics)
    : null
  const resolvedMode = resolveMode(flags)
  const mode = resolvedMode.mode || null
  if (resolvedMode.error) {
    addError(diagnostics, 'sync.mode-required', resolvedMode.error)
  }
  const databaseId =
    flags.database || (schemaAllowlist && schemaAllowlist.databaseId)
  if (mode === 'mock' && !schemaAllowlist) {
    addError(
      diagnostics,
      'sync.mock-schema-required',
      'mock sync 需要 --schema 作为注入 client 的 schema 快照'
    )
  }
  if (flags.write && !databaseId) {
    addError(
      diagnostics,
      'sync.database-required',
      '写事务需要 --database 或 schema 文件里的 databaseId'
    )
  }
  const article = target ? loadArticle(target) : null
  if (flags.write && article && article.frontmatter) {
    if (flags['confirm-write'] !== article.frontmatter.id) {
      addError(
        diagnostics,
        'sync.confirm-required',
        `--write 需要 --confirm-write ${article.frontmatter.id}`
      )
    }
  }

  if (
    journal &&
    store &&
    article &&
    article.frontmatter &&
    mode &&
    databaseId &&
    !diagnostics.some(item => item.severity === 'error')
  ) {
    const { mapping, values } = loadMapping(flags, diagnostics)
    const mappingOk = !diagnostics.some(item => item.severity === 'error')
    const client = mappingOk
      ? createClientForMode({
          mode,
          flags,
          schemaAllowlist,
          diagnostics,
          createClient: hooks.createClient
        })
      : null
    if (client && !diagnostics.some(item => item.severity === 'error')) {
      try {
        const result = await runSync({
          client,
          mode,
          databaseId,
          article,
          mapping,
          values,
          journal,
          state: store,
          mediaResolver: hooks.mediaResolver || (mediaManifest ? createManifestResolver({ article, manifest: mediaManifest }) : null),
          dryRun: !flags.write,
          persistState: Boolean(flags.write)
        })
        report.sync = publicSyncResult(result)
        report.plan = { kind: result.kind, pageId: result.pageId || null }
        diagnostics.push(...(result.diagnostics || []))
      } catch (error) {
        if (
          error instanceof SyncBlockedError ||
          error instanceof MediaBlockedError ||
          error instanceof JournalError ||
          error instanceof StateError
        ) {
          addError(
            diagnostics,
            error.code || 'sync.blocked',
            error.message,
            error.details && error.details.length > 0
              ? error.details.join('；')
              : null
          )
          report.sync = {
            blocked: error.code || 'sync.blocked',
            message: error.message,
            details: error.details || []
          }
          report.plan = { kind: 'blocked', pageId: null }
        } else {
          throw error
        }
      }
    }
  }

  report.diagnostics = sortDiagnostics(dedupeDiagnostics(diagnostics))
  report.counts = countBySeverity(report.diagnostics)
  const blocked = Boolean(report.sync && report.sync.blocked)
  return { report, exitCode: resolveExitCode(report, blocked) }
}

async function executeRecovery({ command, target, flags }) {
  const report = buildReport({ command, target, flags })
  const diagnostics = [...report.diagnostics]
  const paths = effectivePaths(flags)
  const journal = loadJournalOrReport(paths.journalFile, diagnostics)
  const store = loadStateOrReport(paths.stateFile, diagnostics)
  const article = target ? loadArticle(target) : null
  const sourceId =
    article && article.frontmatter ? article.frontmatter.id : null
  if (!journal || !store || !article || !sourceId) {
    report.diagnostics = sortDiagnostics(dedupeDiagnostics(diagnostics))
    report.counts = countBySeverity(report.diagnostics)
    return { report, exitCode: resolveExitCode(report, false) }
  }
  const entry = journal.get(sourceId)
  if (!entry) {
    report.recovery = {
      status: 'none',
      action: 'none',
      remote: 'unchecked',
      notes: ['journal 无该 source id 记录']
    }
    report.diagnostics = sortDiagnostics(dedupeDiagnostics(diagnostics))
    report.counts = countBySeverity(report.diagnostics)
    return { report, exitCode: 0 }
  }
  const mode = flags.mock ? 'mock' : flags.live ? 'live' : null
  if (!mode) {
    report.recovery = {
      ...publicJournalEntry(entry),
      action: 'manual',
      remote: 'unchecked',
      notes: ['需要 --mock 或 --live 才能读取远端；当前只显示 journal']
    }
    report.diagnostics = sortDiagnostics(dedupeDiagnostics(diagnostics))
    report.counts = countBySeverity(report.diagnostics)
    return { report, exitCode: 0 }
  }
  const databaseId = flags.database || entry.databaseId
  const schemaAllowlist = flags.schema
    ? readJsonFile(flags.schema, 'schema.invalid-json', diagnostics)
    : null
  const client = createClientForMode({
    mode,
    flags: { ...flags, database: databaseId },
    schemaAllowlist,
    diagnostics
  })
  if (!client) {
    report.diagnostics = sortDiagnostics(dedupeDiagnostics(diagnostics))
    report.counts = countBySeverity(report.diagnostics)
    return { report, exitCode: resolveExitCode(report, false) }
  }
  try {
    const result = await recoverSync({
      client,
      mode,
      article,
      journal,
      state: store,
      databaseId,
      apply: Boolean(flags.apply),
      confirmId: flags['confirm-recovery'],
      persistState: true
    })
    report.recovery = result
  } catch (error) {
    if (error instanceof SyncBlockedError || error instanceof JournalError) {
      addError(
        diagnostics,
        error.code || 'recovery.blocked',
        error.message,
        error.details && error.details.length > 0
          ? error.details.join('；')
          : null
      )
      report.recovery = {
        status: 'blocked',
        action: 'manual',
        message: error.message
      }
    } else {
      throw error
    }
  }
  report.diagnostics = sortDiagnostics(dedupeDiagnostics(diagnostics))
  report.counts = countBySeverity(report.diagnostics)
  const blocked =
    report.recovery && report.recovery.action === 'manual' && flags.apply
  return { report, exitCode: resolveExitCode(report, blocked) }
}

async function executePublish({ command, target, flags, hooks = {} }) {
  const report = buildReport({ command, target, flags })
  const diagnostics = [...report.diagnostics]
  const paths = effectivePaths(flags)
  const journal = loadJournalOrReport(paths.journalFile, diagnostics)
  const store = loadStateOrReport(paths.stateFile, diagnostics)
  const schemaAllowlist = flags.schema
    ? readJsonFile(flags.schema, 'schema.invalid-json', diagnostics)
    : null
  const mediaManifest = flags['media-manifest']
    ? readJsonFile(flags['media-manifest'], 'media.manifest-invalid', diagnostics)
    : null
  const article = target ? loadArticle(target) : null
  const resolvedMode = resolveMode(flags)
  const mode = resolvedMode.mode || null
  const databaseId =
    flags.database || (schemaAllowlist && schemaAllowlist.databaseId)

  // live 发布已接线：与 mock 共用同一套门禁（远端 schema preflight、state/journal 绑定、
  // 远端正文 hash 与托管块顺序、媒体解析、--confirm-publish 二次确认）。
  // 真实 client 只在显式 --live 且存在 NOTION_PUBLISH_TOKEN 时惰性创建；
  // 缺 token / 缺 database / 确认值不符都会在任何写入之前 fail closed。

  if (!mode) {
    const { values } = loadMapping(flags, diagnostics)
    if (flags.write) {
      addError(
        diagnostics,
        'publish.mode-required',
        'publish --write 需要显式 --mock 或 --live'
      )
    } else {
      diagnostics.push(
        createDiagnostic({
          severity: 'info',
          code: 'publish.remote-unchecked',
          message: '默认 dry-run：只做本地检查，未读取远端状态，也未发布'
        })
      )
    }
    report.publish = {
      kind: 'publish-dry-run',
      mode: null,
      currentStatus: null,
      targetStatus: values.status_publish || null,
      remoteStatus: 'unchecked',
      wouldWrite: false,
      needsConfirmation: false,
      notes: [
        'publish 默认 dry-run：不读取 token、不联网、不冒充已发布',
        '要执行写发布必须显式 --mock 或 --live，并给出 --database/--confirm-publish'
      ]
    }
    report.diagnostics = sortDiagnostics(dedupeDiagnostics(diagnostics))
    report.counts = countBySeverity(report.diagnostics)
    if (report.counts.error > 0) report.publish.kind = 'blocked'
    const blocked = report.publish.kind === 'blocked'
    return { report, exitCode: resolveExitCode(report, blocked) }
  }

  if (mode === 'mock' && !schemaAllowlist) {
    addError(
      diagnostics,
      'publish.mock-schema-required',
      'mock publish 需要 --schema 作为注入 client 的 schema 快照'
    )
  }
  if (!databaseId) {
    addError(
      diagnostics,
      'publish.database-required',
      'publish 需要 --database 或 schema 文件里的 databaseId'
    )
  }
  if (
    flags.write &&
    flags['confirm-publish'] !==
      (article && article.frontmatter ? article.frontmatter.id : null)
  ) {
    addError(
      diagnostics,
      'publish.confirm-required',
      `publish --write 需要 --confirm-publish ${String(
        article && article.frontmatter ? article.frontmatter.id : '<文章 id>'
      )}`
    )
  }

  if (
    journal &&
    store &&
    article &&
    article.frontmatter &&
    !diagnostics.some(item => item.severity === 'error')
  ) {
    const { mapping, values } = loadMapping(flags, diagnostics)
    const mappingOk = !diagnostics.some(item => item.severity === 'error')
    const client = mappingOk
      ? createClientForMode({
          mode,
          flags,
          schemaAllowlist,
          diagnostics,
          createClient: hooks.createClient
        })
      : null
    if (client && !diagnostics.some(item => item.severity === 'error')) {
      try {
        const result = await runPublish({
          client,
          mode,
          databaseId,
          article,
          mapping,
          values,
          journal,
          state: store,
          schemaAllowlist,
          mediaResolver:
            hooks.mediaResolver ||
            (mediaManifest
              ? createManifestResolver({ article, manifest: mediaManifest })
              : null),
          dryRun: !flags.write,
          confirmPublish: flags['confirm-publish']
        })
        report.publish = publicPublishResult(result)
        if (result.kind === 'published') {
          report.plan = { kind: 'published', pageId: result.pageId }
        }
        diagnostics.push(...(result.diagnostics || []))
      } catch (error) {
        if (
          error instanceof PublishBlockedError ||
          error instanceof SyncBlockedError ||
          error instanceof MediaBlockedError ||
          error instanceof JournalError ||
          error instanceof StateError
        ) {
          addError(
            diagnostics,
            error.code || 'publish.blocked',
            error.message,
            error.details && error.details.length > 0
              ? error.details.join('；')
              : null
          )
          report.publish = {
            kind: 'blocked',
            mode,
            blocked: error.code || 'publish.blocked',
            message: error.message,
            currentStatus: null,
            targetStatus: null,
            wouldWrite: false,
            needsConfirmation: false,
            notes: []
          }
          report.plan = { kind: 'blocked', pageId: null }
        } else {
          throw error
        }
      }
    }
  }

  if (!report.publish) {
    report.publish = {
      kind: 'blocked',
      mode,
      currentStatus: null,
      targetStatus: null,
      wouldWrite: false,
      needsConfirmation: false,
      notes: ['publish 前置加载失败，未执行任何更新']
    }
  }
  report.diagnostics = sortDiagnostics(dedupeDiagnostics(diagnostics))
  report.counts = countBySeverity(report.diagnostics)
  if (report.counts.error > 0 && report.publish.kind !== 'publish-needs-confirmation') {
    report.publish.kind = 'blocked'
  }
  const blocked =
    report.publish.kind === 'blocked' ||
    report.publish.kind === 'publish-needs-confirmation'
  return { report, exitCode: resolveExitCode(report, blocked) }
}

async function execute({ command, target, flags }, hooks = {}) {
  if (command === 'auto') {
    const diagnostics = []
    if (!flags.once) addError(diagnostics, 'auto.once-required', 'auto 仅支持 --once')
    if (flags.live) addError(diagnostics, 'auto.live-disabled', 'live 模式硬阻断，未读取 token/env 或联网')
    let result = null
    if (flags.once && !flags.live && flags.root && flags.queue && !diagnostics.length) {
      try { result = await runOnce({ root: flags.root, queueFile: flags.queue, mode: flags.mock ? 'mock' : null, schemaAllowlist: flags.schema ? readJsonFile(flags.schema, 'schema.invalid-json', diagnostics) : null, databaseId: flags.database, stateFile: flags.state, journalFile: flags.journal, tagger: hooks.tagger, taggerIdentity: hooks.taggerIdentity, allowedTags: hooks.allowedTags, previewOptions: { siteUrl: flags['site-url'], postUrlPrefix: flags['post-prefix'] }, createClient: hooks.createClient, mediaResolver: hooks.mediaResolver }) }
      catch (error) { addError(diagnostics, error.code || 'auto.failed', error instanceof QueueError ? error.message : '自动流程失败，未输出敏感错误详情') }
    }
    if (!flags.root) addError(diagnostics, 'auto.root-required', '--root 必填')
    if (!flags.queue) addError(diagnostics, 'auto.queue-required', '--queue 必填')
    // 把 runner 的人工身份核对候选提升为可见诊断，确保 JSON/text 都不会出现
    // 「status ok + 诊断无」而掩盖只读核对对象；这些诊断是 warning 级并配 status=needs-review，
    // 既不可当可重试 blocked，也不冒充远端写结果未知。
    const manualReviewSources = result && result.boundary && Array.isArray(result.boundary.manualReviewSources)
      ? result.boundary.manualReviewSources
      : []
    for (const item of manualReviewSources) {
      diagnostics.push(createDiagnostic({
        severity: 'warning',
        code: item.reason || 'auto.manual-identity-review',
        file: 'article.md',
        message: `人工身份核对（目录 ${item.dir || '(未知)'} / sourceId ${item.sourceId || '(无)'}）：${item.message || ''}`,
        suggestion: '这是本地只读核对对象，不是远端写结果未知（needs-reconciliation），也不能当作可重试；需人工确认身份后再处理，不自动迁移'
      }))
    }
    const sorted = sortDiagnostics(diagnostics)
    // 顶层 status 直接沿用 runner 语义：ok / needs-review（仅本地人工身份核对，非远端
    // 结果未知）/ needs-reconciliation（远端写结果未知）。有阻断诊断但无 runner 结论时仍 blocked。
    const runStatus = result && typeof result.status === 'string' ? result.status : null
    const status = runStatus || (sorted.length ? 'blocked' : 'ok')
    // 文本渲染会读取 report.counts；auto 报告缺 counts 时，任何阻断诊断都会在
    // renderText 里崩溃而不是打印诊断。与其它命令一致补齐 counts。
    const report = {
      command,
      status,
      result,
      diagnostics: sorted,
      counts: countBySeverity(sorted),
      boundary: { liveDisabled: true, remoteVerified: false, manualReviewSources }
    }
    // exitCode 语义与 status 对齐：只有真正的本地阻断（error 诊断 / 缺参 / 失败）返回 2；
    // needs-review 是显式人工身份核对结论，已由 status/boundary 表达，不靠非零退出码冒充
    // 远端写结果未知，也不算失败。needs-reconciliation 同样以 status 表达。
    const errorCount = report.counts.error || 0
    const failed = errorCount > 0
    return { report, exitCode: failed ? 2 : 0 }
  }
  if (command === 'preflight') {
    return executePreflight({ command, target, flags })
  }
  if (command === 'sync') {
    return executeSync({ command, target, flags, hooks })
  }
  if (command === 'recovery') {
    return executeRecovery({ command, target, flags })
  }
  if (command === 'publish') {
    return executePublish({ command, target, flags, hooks })
  }
  const report = buildReport({ command, target, flags })
  const blockedByFlag = Boolean(flags.publish)

  if (command === 'push' && flags.draft) {
    report.diagnostics = sortDiagnostics([
      ...report.diagnostics,
      createDiagnostic({
        severity: 'info',
        code: 'push.draft-only',
        message: '只生成草稿状态属性草案；不会写 Published，也不会触发刷新'
      })
    ])
    report.counts = countBySeverity(report.diagnostics)
  }

  if (flags.publish) {
    report.diagnostics = sortDiagnostics([
      ...report.diagnostics,
      createDiagnostic({
        severity: 'error',
        code: 'publish.not-implemented',
        file: report.article && report.article.relativeFile,
        message:
          '本工具不执行真实发布：不会把 status 写成 Published，也不会触发 revalidate',
        suggestion: '需要单独授权的 publish 活动 + 已核验 schema + 持久媒体策略'
      })
    ])
    report.counts = countBySeverity(report.diagnostics)
  }

  if (command === 'push' && flags.write) {
    if (!flags.mock) {
      try {
        writeNotImplemented()
      } catch (error) {
        if (!(error instanceof PushBlockedError)) throw error
        report.diagnostics = sortDiagnostics([
          ...report.diagnostics,
          createDiagnostic({
            severity: 'error',
            code: error.code,
            message: error.message
          }),
          ...error.details.map(message =>
            createDiagnostic({
              severity: 'info',
              code: 'push.write-requirement',
              message
            })
          )
        ])
        report.counts = countBySeverity(report.diagnostics)
      }
    } else {
      try {
        // --mock 与 --live 同时出现时，CLI 层不会进入 pushWrite 加锁分支（pushWrite 要求
        // !live），若此处仍按 mock 写入就会绕过写锁。冲突模式必须在任何副作用前阻断。
        if (flags.live) {
          throw new PushBlockedError(
            'push.mode-conflict',
            '不能同时使用 --mock 与 --live；push --write 已阻断，未加锁也未写入任何状态'
          )
        }
        // A2: 所有阻断诊断在任何副作用之前聚合阻止，不能只靠 exit code。
        const blocking = report.diagnostics.filter(
          item => item.severity === 'error'
        )
        if (blocking.length > 0) {
          throw new PushBlockedError(
            'push.blocked-diagnostics',
            `存在 ${blocking.length} 个阻断诊断，拒绝写入：${blocking
              .map(item => item.code)
              .join(', ')}`,
            ['先修正所有 error 诊断，再重新运行 push']
          )
        }
        if (flags['confirm-write'] !== (report.article && report.article.id)) {
          throw new PushBlockedError(
            'push.confirm-required',
            `--write --mock 需要 --confirm-write <文章 id> 二次确认（当前 id: ${
              report.article ? report.article.id : '(无)'
            }）`
          )
        }
        assertWriteAllowed({
          kind: report.plan.kind,
          payload: report.payload,
          schemaProvided: Boolean(flags.schema)
        })
        const article = loadArticle(target)
        const parsed = parseMarkdown(article.body, {
          bodyStartLine: article.bodyStartLine
        })
        const baseStateFile = flags.state
          ? path.resolve(flags.state)
          : defaultStatePath()
        const store = new StateStore(mockStatePath(baseStateFile))
        store.load()
        const payloadWithBlocks = {
          ...report.payload,
          blocks: parsed.blocks
        }
        const result = await runMockPush({
          client: createInMemoryClient(),
          plan: { kind: report.plan.kind, pageId: report.plan.pageId },
          payload: payloadWithBlocks,
          article,
          store
        })
        report.write = { mode: 'mock', result }
      } catch (error) {
        if (!(error instanceof PushBlockedError)) throw error
        report.write = {
          mode: 'mock',
          result: { blocked: error.code, message: error.message }
        }
        report.diagnostics = sortDiagnostics([
          ...report.diagnostics,
          createDiagnostic({
            severity: 'error',
            code: error.code,
            message: error.message
          })
        ])
        report.counts = countBySeverity(report.diagnostics)
      }
    }
  }

  let blocked = blockedByFlag
  if (command === 'push' && flags.write) {
    if (!flags.mock) {
      blocked = true
    } else {
      blocked = Boolean(report.write && report.write.result.blocked)
    }
  }
  return { report, exitCode: resolveExitCode(report, blocked) }
}

// auto 的写入落在哪里（字面路径，不校验、不见文件）。runner 在自己的锁内完成全部写入；
// CLI 侧只用于报告，便于调用方核验工作目录与扫描根分离。
function writeEnvelope(flags) {
  const workDir = flags.queue ? path.dirname(path.resolve(flags.queue)) : null
  return {
    state: workDir && !flags.state ? path.join(workDir, 'state.json') : (flags.state || null),
    journal: workDir && !flags.journal ? path.join(workDir, 'journal.json') : (flags.journal || null)
  }
}

// 锁相关失败（占用 / 别名碰撞 / 根内工作文件）都在任何读取或远端动作之前返回 2。
const LOCK_CODES = new Set([
  'lock.busy',
  'lock.conflict',
  'lock.init-failed',
  'work.lock-collision',
  'work.lock-unsafe',
  'work.path-inside-root',
  'work.path-invalid',
  'root.invalid',
  'root.unresolved'
])

// 本次命令「实际会写到哪些工作文件」——锁与别名判定必须与写入者完全同路径（含 mock
// 变换），否则就会出现「锁了 X，却写到 X 的 mock 孪生」的空锁窗口。
//   - sync/publish 写 state+journal（mock 下为各自的 .mock.json）。
//   - recovery --apply 会 finalize state 与 journal（journal 置 success），因此必须同时锁
//     两者；只锁 state 会让另一写者在恢复期间 rename journal 而不被阻断。未 apply 的恢复
//     只读，不进入本函数（writeIntent 仅在 --apply 时为真）。
//   - push --write --mock 只写隔离 mock state；同一 state 基路径被 sync/publish 写成
//     journal 时二者物理同一，这里仍按 state 别名先判碰撞，绝不后一个覆写前一个。
function writeIntentPaths(command, flags) {
  const paths = effectivePaths(flags)
  if (command === 'recovery') {
    return { stateFile: paths.stateFile, journalFile: paths.journalFile, write: [paths.stateFile, paths.journalFile] }
  }
  if (command === 'push') {
    return { stateFile: paths.stateFile, journalFile: paths.journalFile, write: [paths.stateFile] }
  }
  return { stateFile: paths.stateFile, journalFile: paths.journalFile, write: [paths.stateFile, paths.journalFile] }
}

async function runCli(argv, io = {}, hooks = {}) {
  const streams = {
    out: io.out || (text => process.stdout.write(text)),
    err: io.err || (text => process.stderr.write(text))
  }
  const parsed = parseArgs(argv)
  if (parsed.flags.help || parsed.command === 'help') {
    streams.out(HELP_TEXT)
    return { exitCode: 0, report: null }
  }
  if (parsed.errors.length > 0) {
    for (const error of parsed.errors) streams.err(`参数错误: ${error}\n`)
    streams.err('使用 --help 查看用法\n')
    return { exitCode: 3, report: null }
  }
  // 所有会修改 state/journal 的写操作都在 CLI 层持锁：sync/publish 写 state+journal，
  // recovery --apply 也写 state+journal（finalize 会保存 journal），push --write --mock
  // 只写 state。锁路径与 runner 完全一致（含 mock 变换），因此 CLI 与 runner、以及两个
  // CLI 写者之间都会在 client/文件读写之前 fail closed。
  // push 的写入在 execute 内部完成（mock state），锁必须在进入 execute 之前取得。
  // auto 的写者只有 runner，CLI 不取任何锁（避免外层锁与 runner 同进程冲突、或在 runner
  // 结束前被提前释放）；工作文件是否落在待发布根内也由 runner 在落盘前判定：CLI 层判完
  // 再释放会让「校验与写入之间」出现无锁窗口。auto / 缺参仍由 execute 阻断，不创建锁。
  const pushWrite =
    parsed.command === 'push' && parsed.flags.write && parsed.flags.mock && !parsed.flags.live
  const writeIntent =
    (parsed.command === 'sync' && parsed.flags.write) ||
    (parsed.command === 'recovery' && parsed.flags.apply) ||
    (parsed.command === 'publish' && parsed.flags.write) ||
    pushWrite
  const autoWrite =
    parsed.command === 'auto' &&
    parsed.flags.mock &&
    parsed.flags.once &&
    parsed.flags.root &&
    parsed.flags.queue &&
    !parsed.flags.live
  let releaseLock = null
  let result
  try {
    if (writeIntent) {
      const intent = writeIntentPaths(parsed.command, parsed.flags)
      try {
        // 与 auto runner 同协议：先判 state/journal 及它们的锁是否同一物理文件，再按实际
        // 写入集合加锁（sync/publish 两把，recovery/push 一把）。
        lock.assertWorkFilesDisjoint([intent.stateFile, intent.journalFile])
        releaseLock = lock.acquireWorkLocks(intent.write)
      } catch (error) {
        if (error instanceof WorkLockError) {
          const blocked = new Error(error.code === 'lock.busy'
            ? `写入锁已存在或无法创建: ${error.message || '工作文件'}`
            : error.message)
          blocked.code = error.code
          throw blocked
        }
        throw error
      }
    }
    result = await execute(parsed, hooks)
  } catch (error) {
    if (error && LOCK_CODES.has(error.code)) {
      const report = buildReport(parsed)
      report.diagnostics = sortDiagnostics([
        ...report.diagnostics,
        createDiagnostic({ severity: 'error', code: error.code, message: error.message })
      ])
      report.counts = countBySeverity(report.diagnostics)
      result = { report, exitCode: 2 }
    } else {
      throw error
    }
  } finally {
    if (releaseLock) releaseLock()
  }
  // 暴露本次写入落在哪个字面工作路径（不新建锁）：auto 时 runner 已在持锁窗口内完成落盘，
  // 调用方据此可核验「确实建立了隔离目录、且未在扫描根内创建 file: 工作文件」。
  if (autoWrite) result.report.writeEnvelope = writeEnvelope(parsed.flags)
  const { report, exitCode } = result
  if (parsed.flags.json) {
    streams.out(`${JSON.stringify(report, null, 2)}\n`)
  } else {
    renderText(report, streams)
  }
  return { exitCode, report }
}

async function main() {
  const { exitCode } = await runCli(process.argv.slice(2))
  process.exitCode = exitCode
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write(`未处理的错误: ${error && error.stack}\n`)
    process.exitCode = 1
  })
}

module.exports = {
  runCli,
  buildReport,
  execute,
  effectivePaths,
  acquireWriteLock,
  assertWritePathsOutsideRoot,
  writeIntentPaths,
  renderText
}
