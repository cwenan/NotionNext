'use strict'

const VALUE_FLAGS = new Set([
  'state',
  'schema',
  'mapping',
  'slug-index',
  'site-url',
  'post-prefix',
  'category-prefix-map',
  'confirm-write',
  'database',
  'journal',
  'confirm-recovery',
  'media-manifest',
  'confirm-publish',
  'root',
  'queue'
])

const BOOLEAN_FLAGS = new Set([
  'json',
  'write',
  'mock',
  'live',
  'publish',
  'draft',
  'pseudo-static',
  'apply',
  'help',
  'verbose',
  'once'
])

const COMMANDS = [
  'check',
  'preview',
  'preflight',
  'push',
  'sync',
  'recovery',
  'publish',
  'help',
  'auto'
]

function parseArgs(argv) {
  const flags = {}
  const positionals = []
  const errors = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '-h') {
      flags.help = true
      continue
    }
    if (!arg.startsWith('--')) {
      positionals.push(arg)
      continue
    }
    const key = arg.slice(2)
    if (VALUE_FLAGS.has(key)) {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith('--')) {
        errors.push(`--${key} 需要一个值`)
        continue
      }
      flags[key] = value
      i++
      continue
    }
    if (BOOLEAN_FLAGS.has(key)) {
      flags[key] = true
      continue
    }
    errors.push(`未知参数: --${key}`)
  }

  let command = 'check'
  let target = null
  if (positionals.length > 0) {
    if (COMMANDS.includes(positionals[0])) {
      command = positionals[0]
      target = positionals[1] || null
      if (positionals.length > 2) {
        errors.push(`多余的参数: ${positionals.slice(2).join(' ')}`)
      }
    } else {
      target = positionals[0]
      if (positionals.length > 1) {
        errors.push(`多余的参数: ${positionals.slice(1).join(' ')}`)
      }
    }
  }
  return { command, target, flags, errors }
}

function parseCategoryPrefixMap(raw) {
  const map = {}
  if (!raw) return map
  for (const pair of String(raw).split(',')) {
    const trimmed = pair.trim()
    if (!trimmed) continue
    const index = trimmed.indexOf('=')
    if (index <= 0) {
      throw new Error(`--category-prefix-map 需要 "分类=前缀" 格式: ${trimmed}`)
    }
    map[trimmed.slice(0, index).trim()] = trimmed.slice(index + 1).trim()
  }
  return map
}

const HELP_TEXT = `本地 Markdown → NotionNext 发布器（离线安全版 + 可注入写入事务）

用法:
  node scripts/publish-articles/index.js check     <文章目录> [选项]
  node scripts/publish-articles/index.js preview   <文章目录> [选项]
  node scripts/publish-articles/index.js preflight <文章目录> [选项]
  node scripts/publish-articles/index.js push      <文章目录> [选项]
  node scripts/publish-articles/index.js sync      <文章目录> [选项]
  node scripts/publish-articles/index.js recovery  <文章目录> [选项]
  node scripts/publish-articles/index.js publish   <文章目录> [选项]
  node scripts/publish-articles/index.js auto --once --root <dir> --queue <file> [--mock]
  node scripts/publish-articles/index.js help

命令:
  check      离线校验 front matter、资源、Markdown 转换与 SEO 诊断（默认命令）
  preview    在 check 基础上输出预计 URL/title/summary（缺少输入则 unresolved）
  preflight  用注入 client 读取目标库 schema，核对映射/类型/选项/草稿值；只读
  push       打印 new/update/noop/blocked 计划与属性草案；默认 dry-run
  sync       检查通过后执行 create/append/verify 或安全 update；默认 dry-run
  recovery   只读检查 journal 事务；--apply 仅在能证明安全时继续
  publish    独立显式发布：默认 dry-run；--mock/--live --write 只更新 configured status_publish

选项:
  --json                     以 JSON 输出完整报告
  --state <file>             状态文件路径（默认 scripts/publish-articles/.state/publish-state.json）
  --journal <file>           事务 journal 路径（默认 scripts/publish-articles/.state/publish-journal.json）
  --schema <file>            用户核验过的 schema allowlist JSON（preflight/sync 仍以远端为准）
  --mapping <file>           项目自定义属性映射 JSON（不读取 env）
  --slug-index <file>        额外 slug 索引 JSON（{"slug":["source-id"]} 或 ["slug"]）
  --site-url <url>           PUBLIC_SITE_URL，用于 preview
  --post-prefix <prefix>     POST_URL_PREFIX（例如 article 或 %category%/%slug%）
  --category-prefix-map <m>  URL_PREFIX_MAPPING_CATEGORY，如 "营销=marketing,技术=tech"
  --pseudo-static            预览 URL 追加 .html 后缀
  --draft                    只生成草稿状态属性草案（默认即是），不发布
  --write                    请求执行写入；sync 需要 --mock 或 --live
  --mock                     使用注入的内存 mock client（每次调用重建，不跨调用持久）
  --live                     显式真实模式；需要 --database 与专用 NOTION_PUBLISH_TOKEN
  --database <id>            用户确认的目标 database id
  --media-manifest <json>    显式绑定本地媒体 SHA-256 与无凭据 HTTPS URL（远程未验证，不上传）
  --confirm-write <id>       二次确认：值必须等于文章 front matter 的 id
  --apply                    recovery 时尝试继续可证明安全的事务（默认只读）
  --confirm-recovery <id>    recovery --apply 的二次确认 id
  --confirm-publish <id>     publish --write 的二次确认 id，必须等于文章 id
  --publish                  在 push/其它命令上请求发布状态；本工具不执行，直接停止
  --verbose                  输出更详细内容
  --help                     显示本帮助

安全边界:
  - check/preview/push 默认不读取 .env、不联网、不实例化 Notion 客户端
  - 缺少用户核验的 schema / 远端 preflight 时 sync 停止，不猜列名/选项
  - 本地图片/封面没有持久媒体 resolver 时 live 写入阻断，不丢图后宣告成功
  - create/append 结果不确定时停在 needs-recovery，不自动重试
  - mock 只证明编排；跨 CLI 调用不会伪造远端持久状态
  - publish 默认 dry-run；--mock/--live --write 只更新 status_publish，不重写正文
  - revalidate 仍不执行任何真实刷新
`

module.exports = {
  parseArgs,
  parseCategoryPrefixMap,
  HELP_TEXT,
  COMMANDS,
  VALUE_FLAGS,
  BOOLEAN_FLAGS
}
