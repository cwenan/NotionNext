#!/usr/bin/env node
'use strict'

/**
 * 一键推送：把 articles/ 下每个子目录里的文章逐篇推到 Notion。
 *
 *   node scripts/publish-articles/push.js --database <db-id>
 *   node scripts/publish-articles/push.js --database <db-id> --dry-run
 *   node scripts/publish-articles/push.js --database <db-id> --no-publish
 *
 * 每篇文章固定走两步：
 *   1) sync    --live --write --confirm-write <文章 id>   创建/更新页面正文
 *   2) publish --live --write --confirm-publish <id>       把 status 改成 Published
 *
 * 这里只负责「按顺序调用已有 CLI」，所有门禁（离线校验、远端 schema 预检、
 * journal/state 绑定、媒体解析、二次确认）仍然在 CLI 内部执行，本脚本不绕过任何检查。
 *
 * 单篇失败不会影响其它篇，最后统一汇总；有任何一篇失败则退出码为 1。
 */

const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')
const { loadArticle } = require('./lib/article')

const CLI = path.join(__dirname, 'index.js')
const ENV_FILE = path.join(__dirname, '..', '..', '.env.local')

/**
 * 裸 `node` 不会自动加载 `.env.local`（那是 Next.js 的行为），而 `index.js`
 * 的 live 模式只从 `process.env` 读 `NOTION_PUBLISH_TOKEN`。所以这里补读一次。
 *
 * 只在 token 缺失时才读，不覆盖已有的环境变量；读不到就静默跳过，
 * 让 live-client 报出「缺少 NOTION_PUBLISH_TOKEN」，避免在这里吞掉真实错误来源。
 * 任何情况下都不打印变量值。
 */
function loadLocalEnv() {
  if (process.env.NOTION_PUBLISH_TOKEN) return
  if (typeof process.loadEnvFile !== 'function') return
  try {
    if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE)
  } catch {
    // 忽略：由下游给出明确报错
  }
}

function parseArgs(argv) {
  const flags = { root: './articles', database: '', dryRun: false, publish: true }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--root') flags.root = argv[++i]
    else if (arg === '--database') flags.database = argv[++i]
    else if (arg === '--dry-run') flags.dryRun = true
    else if (arg === '--no-publish') flags.publish = false
    else if (arg === '--help' || arg === '-h') flags.help = true
  }
  return flags
}

function usage() {
  console.log(`用法: node scripts/publish-articles/push.js [--database <db-id>] [选项]

  --root <dir>     文章根目录，默认 ./articles（其下每个一级子目录是一篇文章）
  --database <id>  目标 Notion database id；省略时读环境变量 NOTION_DATABASE_ID
  --dry-run        只跑计划，不写任何东西
  --no-publish     只同步正文，不改 status（保持草稿）

环境变量（可直接写在 .env.local，本脚本会自动加载）：
  NOTION_PUBLISH_TOKEN  必填，Notion integration secret
  NOTION_DATABASE_ID    可选，--database 的默认值

日常用法就是：yarn articles:push
`)
}

function runCli(args) {
  const result = spawnSync(process.execPath, [CLI, ...args], {
    stdio: 'inherit',
    env: process.env
  })
  return result.status === 0
}

function listArticleDirs(root) {
  let entries
  try {
    entries = fs.readdirSync(root, { withFileTypes: true })
  } catch (error) {
    console.error(`读取文章根目录失败: ${root}（${error.code || error.message}）`)
    return null
  }
  return entries
    .filter(entry => entry.isDirectory())
    .map(entry => path.join(root, entry.name))
    .filter(dir => fs.existsSync(path.join(dir, 'article.md')))
    .sort()
}

function readArticleId(dir) {
  try {
    const article = loadArticle(dir)
    const id = article && article.frontmatter && article.frontmatter.id
    return typeof id === 'string' && id.trim() ? id.trim() : null
  } catch (error) {
    return null
  }
}

function main() {
  loadLocalEnv()
  const flags = parseArgs(process.argv.slice(2))
  if (flags.help) {
    usage()
    return 0
  }
  const database = flags.database || process.env.NOTION_DATABASE_ID || ''
  if (!database) {
    console.error('缺少目标数据库：请传 --database <db-id>，或在 .env.local 里设置 NOTION_DATABASE_ID')
    usage()
    return 1
  }

  const root = path.resolve(flags.root)
  const dirs = listArticleDirs(root)
  if (!dirs) return 1
  if (dirs.length === 0) {
    console.log(`没有找到文章：${root} 下没有包含 article.md 的子目录`)
    return 0
  }

  console.log(`待处理 ${dirs.length} 篇，根目录 ${root}`)
  if (flags.dryRun) console.log('模式: dry-run（不写入）')
  else if (!flags.publish) console.log('模式: 只同步正文，不改 status')
  else console.log('模式: 同步正文 + 发布')

  const summary = []
  for (const dir of dirs) {
    const name = path.basename(dir)
    const id = readArticleId(dir)
    console.log(`\n──────── ${name} ${id ? `(${id})` : ''} ────────`)
    if (!id) {
      console.error(`跳过：${name} 的 front matter 里没有可用的 id`)
      summary.push({ name, sync: false, publish: null })
      continue
    }

    const syncArgs = ['sync', dir, '--live', '--database', database]
    if (!flags.dryRun) syncArgs.push('--write', '--confirm-write', id)
    const synced = runCli(syncArgs)
    if (!synced) {
      summary.push({ name, sync: false, publish: null })
      continue
    }

    if (!flags.publish) {
      summary.push({ name, sync: true, publish: null })
      continue
    }

    const publishArgs = ['publish', dir, '--live', '--database', database]
    if (!flags.dryRun) publishArgs.push('--write', '--confirm-publish', id)
    const published = runCli(publishArgs)
    summary.push({ name, sync: true, publish: published })
  }

  console.log('\n════════ 汇总 ════════')
  for (const item of summary) {
    const syncText = item.sync ? '正文 ok' : '正文失败'
    const publishText =
      item.publish === null ? '未发布' : item.publish ? '已发布' : '发布失败'
    console.log(`  ${item.name}: ${syncText} / ${publishText}`)
  }
  const failed = summary.filter(item => !item.sync || item.publish === false)
  console.log(`\n成功 ${summary.length - failed.length} 篇，失败 ${failed.length} 篇`)
  return failed.length === 0 ? 0 : 1
}

process.exitCode = main()
