# 本地文章发布器（scripts/publish-articles）

> 状态：**离线校验 + 可注入写入事务（v2）+ 显式发布门（v3，mock/live 双通道）**。
> `check` / `preview` 完全离线；`preflight` / `sync` / `recovery` / `publish`
> 只在**显式** `--mock`（注入内存 client）或 `--live`（真实 client）下运行。
> **没有**实现图片上传与 revalidate/Vercel 刷新；live 写入在媒体未解析为持久 URL 时会 fail closed。
> `publish --write`（mock 或 live）只做「基线校验 → 只更新 status 属性 → 回读确认」；
> `auto --once` 仍只支持 mock，没有常驻监听。

## 安全边界

- `check` / `preview` 默认**不读取 `.env` / 任何环境变量**、不联网、不实例化 `@notionhq/client`。
- `preflight` / `sync` / `recovery` 必须显式 `--mock` 或 `--live`；`--mock` 只使用注入的内存 client，不联网。
- `--live` 只读取专用 `NOTION_PUBLISH_TOKEN`，且必须同时给出用户确认的 `--database`；
  条件不满足时在加载 SDK 之前停止。不读取、不打印、不写回任何 token。
- 真实 client 不使用自动 retry；`create` / `append` 结果不确定时停在 `needs-recovery`，不自动重试。
- 缺少远端 schema（preflight 读取）时，`sync` 停止；本地 `verifiedBy: "user"` 字符串不能冒充远端核验。
- 本地图片/封面没有经过验证的持久媒体 resolver 时，写入阻断；远程图片只按 external URL 保留，
  不会伪装成已上传媒体。
- 状态/journal 只存 source id / page id / hash / slug / database id / 块 id，不存 token。
- 状态与 journal 位于 `scripts/publish-articles/.state/`，已被本目录 `.gitignore` 忽略。
- 本工具不修改博客读取层、`scripts/translate` 或任何 Next.js API。

## once 自动入口（仅离线/mock）

`auto --once --root <待发布目录> --queue <队列文件>` 执行一次串行快照；不启动 watcher。
queue 采用版本化 JSON、同目录临时文件 + fsync/rename，并使用 nonce 排他锁；损坏文件与已有锁失败关闭，不自动清理。可选 `--mock --schema <file> --database <id>` 用于注入 mock 编排；live 是硬阻断，不读取 env/token、不联网。CLI 默认内存 mock 不跨进程持久；跨 runner 重启测试必须注入同一个共享 fake client，不能把 CLI mock 当真实远端持久。

```bash
node scripts/publish-articles/index.js auto --once --root ./articles --queue ./queue.json --mock --schema ./schema.json --database <id> --json
```

Queue 只存 id/hash/stage/page/database/provider identity/预期 URL/journal 引用及准备缓存，不存正文、token 或原始响应。once 不处理普通草稿路径之外的目录；媒体无 resolver 时既有媒体校验仍会阻断。

## 安装前置

- Node.js `>=22 <25`（与仓库 `engines` 一致）。
- **不新增依赖**：只使用 Node 内置模块 + 仓库已有的 `jest` / `eslint`。
- 无需配置 `.env`；所有外部输入通过 CLI 参数显式传入。

## 目录与 front matter

```text
articles/
  marketing-or-technology/
    article.md
    assets/
      cover.jpg
      team-chart.png
```

```markdown
---
id: 'article-20261129-001'
title: '初创团队如何平衡技术与营销'
slug: 'marketing-or-technology'
summary: '从团队构成、客户验证和资源分配三个方面，讨论技术型创业团队的营销投入。'
category: '营销'
tags:
  - '创业'
  - 'marketing'
date: '2026-11-29'
status: 'draft'
cover: 'assets/cover.jpg'
---

## 先明确团队当前的问题

正文……
```

- `id` 是稳定本地标识，不是 Notion page id；改标题/目录不要重建 id。
- `slug` 不写域名、不写 `/article` 前缀；已登记文章不会被自动迁移 URL。
- `status` 本地只允许 `draft` / `published`；`published` 不会让工具写 Notion Published。
- 只读取传入的单篇目录，不扫描仓库内其他文章。

### front matter 子集（不引入 YAML 依赖）

支持：

- `key: "双引号字符串"`（仅支持 `\\` 与 `\"` 转义）
- `key: '单引号字符串'`（`''` 表示单引号）
- `key: plain-scalar`、`key: 2026-11-29`（日期按字符串处理）
- 块状列表（0 或 2 空格缩进）：`tags:` 下一行起 `  - 值`
- 空列表 `[]`、空值 `key:`、整行注释 `# ...`

明确报错（不静默错解析，带文件行号）：

- 嵌套 mapping / 嵌套列表、flow 集合 `[a, b]` / `{a: b}`
- anchors / aliases / tags、块标量 `|` / `>`
- tab 缩进、行内注释、未闭合引号、重复 key、无法解析的行

## CLI 链

```bash
# 1) 离线校验 + SEO 诊断（默认命令，不联网、不读 token）
node scripts/publish-articles/index.js check  ./articles/marketing-or-technology

# 2) 预览预计 URL / title / summary（离线；缺少输入则 unresolved）
node scripts/publish-articles/index.js preview ./articles/marketing-or-technology \
  --site-url https://example.com \
  --post-prefix article

# 3) 只读 schema preflight（读取注入 client 的目标库 schema）
node scripts/publish-articles/index.js preflight ./articles/marketing-or-technology \
  --mock --schema ./article-schema.allowlist.json --json

# 4) 写事务计划（默认 dry-run；仍会只读校验远端基线与媒体）
node scripts/publish-articles/index.js sync ./articles/marketing-or-technology \
  --mock --schema ./article-schema.allowlist.json --json

# 5) mock 写入（一次显式事务；confirm id 必须等于文章 id）
node scripts/publish-articles/index.js sync ./articles/marketing-or-technology \
  --mock --write --confirm-write article-20261129-001 \
  --schema ./article-schema.allowlist.json

# 6) 恢复检查（默认只读；只有可证明安全的状态才能 --apply）
node scripts/publish-articles/index.js recovery ./articles/marketing-or-technology \
  --mock --schema ./article-schema.allowlist.json --json

# 7) 发布：独立显式动作。默认 dry-run；--mock --write 只更新配置的 status_publish
node scripts/publish-articles/index.js publish ./articles/marketing-or-technology

# 7b) mock 发布门（需先成功 sync）；把 --mock 换成 --live 即为真实发布
node scripts/publish-articles/index.js publish ./articles/marketing-or-technology \
  --mock --write --confirm-publish article-20261129-001 \
  --schema ./article-schema.allowlist.json
```

package.json 中的便捷命令（可选）：

```bash
yarn articles:check     ./articles/marketing-or-technology
yarn articles:preview   ./articles/marketing-or-technology
yarn articles:preflight ./articles/marketing-or-technology --mock --schema ./article-schema.allowlist.json
yarn articles:sync      ./articles/marketing-or-technology --mock --schema ./article-schema.allowlist.json
yarn articles:recovery  ./articles/marketing-or-technology --mock --json
```

`push` 仍是 v1 的只读计划/兼容命令；`sync` 才是 v2 事务入口。

### 常用参数

| 参数                        | 说明                                                                     |
| --------------------------- | ------------------------------------------------------------------------ |
| `--json`                    | 输出完整 JSON 报告（text 与 JSON 诊断二选一）                            |
| `--state <file>`            | 状态文件路径，默认 `scripts/publish-articles/.state/publish-state.json`  |
| `--journal <file>`          | 事务 journal 路径，默认 `.state/publish-journal.json`                    |
| `--schema <file>`           | 用户核验过的 schema allowlist（见下）；preflight 只把它当交叉核对        |
| `--database <id>`           | 用户确认的目标 database id（live 必需；mock 可省略）                     |
| `--mapping <file>`          | 项目自定义属性映射 JSON（不读取 env）                                    |
| `--media-manifest <file>`   | 显式绑定本地媒体 SHA-256 与无凭据 HTTPS URL（远程未验证、不上传）        |
| `--slug-index <file>`       | 额外 slug 索引：`{"slug":["source-id"]}` 或 `["slug"]`                   |
| `--site-url <url>`          | `PUBLIC_SITE_URL`，仅用于预览                                            |
| `--post-prefix <prefix>`    | `POST_URL_PREFIX`，如 `article`、`%category%/%slug%`                     |
| `--category-prefix-map <m>` | `URL_PREFIX_MAPPING_CATEGORY`，如 `"营销=marketing,技术=tech"`           |
| `--pseudo-static`           | 预览 URL 追加 `.html`                                                    |
| `--mock`                    | 注入内存 client（每次 CLI 调用重建，不跨调用持久）                       |
| `--live`                    | 显式真实模式：需要 `--database` 与专用 `NOTION_PUBLISH_TOKEN`            |
| `--write`                   | 请求执行 `sync` / `publish` 事务；未给出时只 dry-run                     |
| `--confirm-write <id>`      | `sync --write` 二次确认，值必须等于文章 `id`                             |
| `--apply`                   | `recovery` 尝试继续可证明安全的事务（默认只读）                          |
| `--confirm-recovery <id>`   | `recovery --apply` 的二次确认 id                                         |
| `--confirm-publish <id>`    | `publish --write` 的二次确认 id，必须等于文章 `id`                       |
| `--publish`                 | 在 `push` 等旧命令上请求发布状态；本工具不执行，直接停止                 |

### URL 预览规则

预览精确复刻 `lib/db/notion/getPageProperties.js` 的 `generateCustomizeSlug`：按
`POST_URL_PREFIX` 的 `/` 分段构造前缀，最后**无条件**追加 `/<slug>`。因此：

- `--post-prefix article` → `/article/<slug>`；
- `--post-prefix %slug%` → `/<slug>/<slug>`（与站点真实规则一致，不会"优化"成单 slug）；
- `--post-prefix a//b` → `/a//b/<slug>`（空段是站点真实路径的一部分，不折叠成单斜杠）；
- `--post-prefix ''`（显式空串）是合法输入，直接得到 `/<slug>`；
- 未知占位符、缺少 `%category%` 对应的分类等无法精确模拟的情况标为 `unresolved`，不输出假 URL。

## 字段映射

默认映射与 `conf/notion.config.js` 的 `NOTION_PROPERTY_NAME` 默认值保持一致（单测校验），
但**这些默认值不是真实目标库 schema**，也未被真实 Notion 核验：

| 本地字段     | 默认目标     | 类型                               |
| ------------ | ------------ | ---------------------------------- |
| title        | title        | title                              |
| slug         | slug         | rich_text                          |
| summary      | summary      | rich_text                          |
| category     | category     | select（首个分类）                 |
| tags         | tags         | multi_select                       |
| date         | date         | date                               |
| status=draft | status       | select（默认值 `Draft`，显式扩展） |
| 文章身份     | type         | select（默认值 `Post`）            |
| cover        | 页面顶层封面 | 需持久媒体 resolver；否则写入阻断 |

需要项目自定义映射时用 `--mapping` 传入 JSON，例如：

```json
{ "summary": "摘要", "status_publish": "发布" }
```

映射有两条硬约束（违反即 `mapping.invalid` 并阻断）：

- 每个本地字段必须映射到不同的目标属性名；`{"slug": "summary"}` 这类碰撞会被拒绝。
- `status_draft` 的取值不能等于 `status_publish`；否则「草稿」会被写成发布值，等于绕过发布门。

## schema allowlist（push 必需）

由用户在真实 Notion 数据库中核对列名/类型/选项后提供：

```json
{
  "databaseId": "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
  "verifiedBy": "user",
  "properties": {
    "title": { "type": "title" },
    "slug": { "type": "rich_text" },
    "summary": { "type": "rich_text" },
    "category": { "type": "select", "options": ["营销", "技术"] },
    "tags": { "type": "multi_select", "options": ["创业", "marketing"] },
    "date": { "type": "date" },
    "status": { "type": "select", "options": ["Draft", "Published"] },
    "type": { "type": "select", "options": ["Post"] }
  }
}
```

`verifiedBy` 必须为 `"user"`；`databaseId` 必填；select/multi_select 必须列出 options。
任何未知属性、类型不匹配、缺少 options 或未知选项都会 fail closed，`push` 计划变为 `blocked`。

`preflight` / `sync` 的权威来源是**注入 client 从目标库读到的 schema**：

- `preflight --mock --schema ...` 用 schema 快照模拟远端库；报告里 `remoteVerified` 仍为 `false`，
  只有 `--live` 且远端读取成功才为 `true`。`claimedBy: "user"` 只是本地声明，不作为验证证据。
- 本地 allowlist 与远端 schema 不一致（属性缺失、类型变化、选项不存在、databaseId 不一致）都会输出 error。
- mock 没有 schema 快照时 `preflight` / `sync` 直接报错，不会凭空猜测远端结构。

## 写入事务（sync）

`sync` 把「检查 → schema/媒体 → 写入 → 回读校验 → 状态登记」作为一次可恢复事务：

- 本地 check/SEO 有 error、schema 不匹配、属性碰撞、错误草稿值、媒体未解析时，**不构造写请求**。
- 新文章：先 `pages.create` 一个**空草稿**（不带正文），立即把 pageId 原子写入 journal；
  然后按 Notion 100 块上限分批 `blocks.children.append`；每批记录已确认块 id；
  最后**分页回读整页正文并比对 canonical content hash**，一致后才写 state 的 `baseHash`/`remoteHash`。
- 已有文章：只有 source id / pageId / database 绑定和远端内容 hash 都与上次成功事务的基线一致时才更新；
  写入前先保存旧正文快照与恢复计划。更新采用「追加新托管正文 → 回读验证 → 归档旧托管块 → 最终验证 → 更新属性」，
  因此页面正文不会短暂为空；远端出现未知块或人工改动时安全停止，不覆盖。
- `create` / `append` 的任何不确定结果（超时、连接中断、无 page id）停在 `needs-recovery`，
  **不会自动重试**，也不会登记新的 `baseHash`。
- `--write` 需要 `--confirm-write <文章 id>`；dry-run 只输出计划（并做只读基线校验），不写 journal/state/远端。

## journal 与 recovery

journal 默认 `.state/publish-journal.json`（`--mock` 时使用隔离的 `*.mock.json`），记录
`create-intent / created / appending / verifying / verified / needs-recovery / success` 等状态、
已托管块 id、旧正文快照和内容 hash，不存 token。

- CLI 的 `sync --write`、`recovery --apply` 与 `publish --write` 共用由状态路径派生的排他锁；锁采用 `wx` 创建并保存随机 owner nonce。不会按 PID 猜测存活、不会自动清理“陈旧”锁、不会杀进程；释放前核对 nonce，非 owner 不能删除别人的锁。`--mock` 与 `--live` 由不同状态路径派生不同锁，彼此隔离。库级调用方不受 CLI 锁保护，必须自行串行化。
- 可用 `--media-manifest <json>` 显式绑定本地媒体 SHA-256 与无凭据 HTTPS URL；清单只证明本地内容与人工声明 URL 绑定，**远程内容/长期可用性未验证，本工具也不执行上传**。缺项、重复、错误 sourceId、内容 hash 变化、绝对/越界/symlink 路径、带账号密码/签名查询/fragment 的 URL 都会在写入前阻断。不要把带签名/token 的 URL 提交进仓库，建议把私有清单放在库外。
- journal/state 写入失败会立刻停止；再次执行 `sync` 会因未完成事务而拒绝 create/append。
- `recovery` 默认**只读**：读取 journal，并在给出 `--mock`/`--live` 时只读回查远端，输出 `finalize` /
  `resume-append` / `manual` 等结论，不改远端。
- 只有在能证明远端等于目标 hash、或等于某个已确认批次前缀时，`recovery --apply --confirm-recovery <id>`
  才会继续剩余批次或登记 state。
- **mock client 每次 CLI 调用都会重建**：不能把跨调用的 mock 当作持久远端。若 journal 的 page
  在新 mock 中不存在，recovery 会明确报告 `remote unavailable` 并要求人工核验或在同一进程注入持久 client。

## 发布（publish）

`publish` 是**独立显式动作**，不会自动重新 `sync` 正文，也不会触发 revalidate/刷新。

- 默认是**只读 dry-run**：不读取 token、不联网、不实例化真实 client，报告「当前状态未读取 / 目标状态 / 是否会写」，绝不冒充已发布。
- `--write` 必须显式给出 `--mock`、目标 `--database`（或 schema 内 databaseId）、`--confirm-publish <文章 id>`，且以下全部通过后才会更新属性：
  - 本地 check/SEO 无 error；
  - 注入 client 读取的远端 schema preflight 通过；
  - 媒体已完全解析（本地图/封面必须有可验证的持久 URL；媒体清单同样受 hash/URL 约束）；
  - state 与 journal 绑定同一 source/page/database，且 journal 为 `success`；
  - 本地 `hash` 仍等于上次成功同步的 `baseHash`（publish 不会自动重新同步正文）；
  - 远端 page 未归档、parent database 正确、远端正文 hash 与有序托管块 ID 等于成功基线。
- 只有上述检查全部通过后，才把 **配置的 `status_publish`** 写入 status 属性（不是硬编码 `Published`；`status_draft` 不能等于 `status_publish`）。随后 `retrieve` 回读确认。
- 写后失败/超时：标记 `publish-needs-confirmation`，**不重试、不重写正文、不改 `baseHash`**；请人工核验远端状态后再决定是否重跑。成功发布只改 status 属性，正文与 `baseHash` 不变。
- **live publish 已接线**：`--live` 会经 `createLiveClient` 惰性创建真实 client（只读专用 `NOTION_PUBLISH_TOKEN`），并复用上面全部前置校验；缺 token / 缺 database / 确认值不符都会在任何写入前 fail closed。
- 发布是可见性变化：mock 只证明门禁与编排；live 的真实效果仍需人验（网站要等缓存过期，见 `NOTION_CACHE_TTL_SECONDS`）。

## 状态文件与幂等

- 结构：`{ "version": 1, "articles": { "<source id>": { "pageId", "baseHash", "slug", "updatedAt", "databaseId?", "remoteHash?" } } }`。
  `databaseId` / `remoteHash` 是 v2 更新所需绑定；缺任一项时 `sync` 视为基线未知并拒绝更新。
- 原子写入（同目录临时文件 + rename），文件权限尽力设为 `0600`。rename 失败时**保留原文件并报错**，不会先删除旧状态，临时文件自行清理。
- **mock 状态/journal 隔离**：`--mock` 时读写 `<文件>.mock.json`（例如 `publish-state.mock.json`、`publish-journal.mock.json`），绝不写入真实同步记录。
- **正文无损**：adapter 只转换 parser 已表达的结构（表格 rows、code language、to_do checked、嵌套 children 等）；未知块或无法稳定 hash 的块会让事务 fail closed，而不是有损登记成功。
- `new` / `update` / `noop` 由 source id + baseHash 决定；**不按标题或 slug 自动覆盖**。
- 外部 `--slug-index` 即使只给出 slug、没有 owner，也会被视为「已占用」并在同 slug 时阻断。
- 同一 page id 映射到多个 source id、slug 重复、已登记 slug 被修改都会停止。
- 写入结果不确定时一律失败关闭（fail closed）：
  - `create` 没有返回 page id → 停止，禁止盲目重试 create；
  - `append` 超时/中断 → 停在 `needs-recovery`，不自动重试，不按数量宣布成功；
  - 旧的 `push` 属性更新 → 已知 page id 时先 retrieve 回查再重试一次；
  - `sync` 正文更新 → 只有基线 hash/托管块一致才修改；无法证明安全时 blocked 并保留旧 `baseHash`。

## SEO 诊断

`check` 同时输出 text 与 `--json` 报告，每条诊断带 `severity / code / 相对文件 / 行号 / 建议`：

- `summary` 缺失为 warning（不硬阻断草稿）；
- slug 危险字符为 error、纯大写为 warning、与本地登记重复为 error；
- 图片 alt/caption 缺失为 warning，相对资源不存在/越界、symlink 逃逸或 realpath 无法验证（如 EACCES）为 error，远程图片为 warning；
- 站内链接 `/slug` 按本地 slug 索引校验，相对 `.md`/资源链接检查文件存在与 realpath 边界，无法验证边界同样 fail closed；
- 正文 H1 为 warning、多个 H1 为 error、heading 跳级为 warning；
- `~~~` 围栏与独立缩进代码块按代码保留；其它缩进文本按段落处理并给出提示，不静默有损。

工具只检查作者提供的真实内容：**不做 AI 补写、不自动编辑、不做关键词密度打分、不承诺排名**。

## 自动准备（v4-A：稳定队列 + 可注入 AI 标签）

> 状态：**库级能力已交付，尚未接入 CLI / 常驻监听**。`lib/auto-prepare.js` 只导出可被之后
> 的 watch/once 入口调用的纯函数；本批**没有**轮询进程、没有真实 AI、没有 Notion/网络调用。

用户把新稿件放进专用待发布根目录 `articles/` 后，准备流程负责三件事：

1. **两级稳定性扫描**：同一篇稿件的 `article.md` 规范化正文 hash + `article.md` 原始字节 hash +
   `assets/` 逐文件原始字节聚合 hash 共同构成 `snapshotHash`，在**连续两次扫描**一致后才标 `ready`。
   仅保存文件不算发布；内容、换行/尾空格等原始字节或资源改变都会重置基线。规范化 `contentHash`
   只用于队列去重，不能替代原始字节快照，避免「改了字节但规范化 hash 相同」被复用。
2. **可注入 AI 标签**：只有当 `tags` 为空且注入 `async tagger({ title, body, allowedTags })`
   时才生成；非空 `tags` 原样保留，不覆盖。生成结果只进内存缓存/报告，**绝不覆写
   `article.md`**。失败或坏输出保留未完成，不编造、不回退。
3. **prepared article**：用带 `tags` 的副本重新计算 hash，并重跑 markdown / SEO 校验；
   继承 `validateArticle` 输出的结构化 `cover`（`path` / `absolutePath` / `bytes`），交给
   sync / publish 的媒体计划探测。无 resolver 时封面仍会触发 `media.cover-upload-unsupported`
   阻断，不能因 prepared 只带字符串而绕过。URL 复用 `lib/preview.js`（与站点
   `generateCustomizeSlug` 一致），无法精确解析即 `unresolved` 且不 `ready`。

### 调用约定

```js
const { runAutoPrepare } = require('./scripts/publish-articles/lib/auto-prepare')

const report = await runAutoPrepare({
  root: './articles',                       // 必填：显式根目录
  cache: previousCache,                     // 由调用方持有，缺省视为空；绝不写默认文件
  tagger,                                    // 可选：async ({ title, body, allowedTags }) => string[]
  taggerIdentity: 'my-tagger@v1',            // 可选：进入缓存键，变了就重新准备
  allowedTags: ['创业', '营销'],             // 可选：远端已存在的标签，只能从中选
  previewOptions: { siteUrl, postUrlPrefix } // 传给 buildPreview
})
// report.boundary: { providerConfigured:false, remoteVerified:false, taggerInjected, taggerCalls, ... }
// report.articles[]: { id, dir, status, reason, contentHash, assetsHash, tags, url, urlStatus, diagnostics }
// report.preparedArticles[]: 内部下阶段输入，包含正文；不可作为公共报告输出
// report.nextCache: 内部缓存，由调用方决定是否持久化（本库不落盘）
```

`status` 取值：

| status                  | 含义                                                         |
| ----------------------- | ------------------------------------------------------------ |
| `unstable`              | 首次扫描或内容/资源变化后，等待下一次一致扫描；**不调 AI**   |
| `ready`                 | 两次扫描稳定、标签就绪、副本校验与 URL 通过                  |
| `unchanged`             | 同 id 同 hash 已成功准备，缓存命中，**不重复调 AI**          |
| `changed-needs-review`  | 同 id 有成功项但内容/资源/tagger 身份/allowedTags/URL 变化，需人工复核，不自动覆盖 |
| `pending-ai`            | 标签为空且 tagger 失败/缺失/输出非法，保留未完成             |
| `blocked`               | front matter/解析/资源边界/URL 等硬错误，单项阻断            |

### 安全边界与纪律

- 不读 `.env`、不联网、不创建 Notion client、不启动常驻监听、不写数据库。
- 只读用户稿件，不删除、不移动、不覆写 `article.md`；扫描只处理一级子目录，symlink /
  junction 逃逸与重复 source id 一律失败关闭（其余独立文章继续）。
- 全流程**单进程串行**：扫描、hash、AI 调用都不用 `Promise.all` / 并行池。
- 缓存绑定 `contentHash` + `assetsHash` + `snapshotHash` + `taggerIdentity` + `allowedTags` 指纹，
  任一变化即失效。摘要摘录按版本算法从当前快照重算；本地队列内部有效 front matter
  持久化生成摘要，但不含正文、凭据或 AI 原始响应。公开 JSON 不含摘录或正文。缓存返回前
  优先按当前可信快照的手填 tags（无手填才复用已验证生成标签）重建副本，并与
  `copyContentHash`、缓存 front matter/hash 及顶层/内部来源、算法、摘要 hash 独立比较。缓存命中前/返 `unchanged` 前
  仍重扫当前文件身份与原始字节；URL 也必须由本次 `previewOptions` 解析为 resolved 且与缓存一致。
- 注入 tagger **不等于**真实 AI 已接通：`taggerInjected` / `taggerCalls` 只描述注入函数；
  `providerConfigured=false`、`remoteVerified=false`、`modelCalled=false`。真实服务仍需单独授权。
- `MAX_AI_INPUT_LENGTH=100000`（UTF-16 码元），限制 title、body 与序列化 allowedTags 的总长度；
  超限诊断 `auto.ai-input-too-long`，调用数为 0。手工 tags 也必须符合 allowedTags；错误类型不覆盖。
- 原始字段、封面、markdown、SEO 均复验。`readBoundFile` 在每次实际 open/read 前做词法边界、
  真实路径、逐段目录身份与打开 fd 的 `fstat` 身份校验；await tagger 后与缓存命中返回前重新验证
  可信 root、文件/目录身份及 article.md 原始字节和媒体快照；变化或无法验证时不产出 prepared、
  不推进成功缓存。await tagger 期间别的候选变成重复 source id 时，会在 ready/cache 输出前重扫
  全部候选并让同 id 项失败关闭。
- `JSON.stringify(report)` 只序列化公共元信息和固定诊断，不含正文或第三方错误/raw 输出。
  非 ready/unchanged 项不公开 tagger 生成的标签（用户手填 tags 可按既有规则保留）。
  `preparedArticles`、`nextCache` 为不可枚举的内部属性，显式访问仍含敏感内容，不得另行公开。
  prepared 的 `hash` / `contentHash` 相同，tags 参与 hash，并保留 `file` / `diagnostics` /
  结构化 `cover` 契约。

### 测试

```bash
NODE_PATH='D:/Coding/Notion_blog-linear-docs-v1/node_modules' \
  node D:/Coding/Notion_blog-linear-docs-v1/node_modules/jest/bin/jest.js \
  scripts/publish-articles/__tests__/auto-prepare.test.js --runInBand
```

覆盖：稳定前不调 AI、重复扫描缓存、assets / article.md 原始字节变化、tagger 身份 / allowedTags
变化、重复 source id（含 tagger await 期间新增）、路径逃逸（symlink/junction 与函数级 mock）、
坏 AI 返回与失败零副作用、手工标签优先、URL unresolved / 缓存 URL 漂移、prepared 结构化 cover
与 sync 媒体阻断。只跑本文件、单进程。

## 未实现 / 需要人门授权（不是 bug）

| 能力                       | 现状                                                                 | 需要                                                         |
| -------------------------- | -------------------------------------------------------------------- | ------------------------------------------------------------ |
| 真实 Notion 写入           | 代码路径已接线（`--live`）；需要用户自己的 integration token 与库授权 | 用户核验 schema、专用 `NOTION_PUBLISH_TOKEN`、单独授权活动   |
| CLI 媒体上传 / 持久媒体    | 无内置上传；本地图片/封面会阻断写入；测试通过注入 resolver 证明能力  | 持久媒体上传实现 + resolver 接入 CLI + 真实持久性验证        |
| 远程图片                   | 按 external URL 保留并给 warning，不声称已持久化                     | 决定是否镜像到自有媒体                                       |
| 发布（写 Published）       | mock 与 live 共用同一发布门（只更新 status_publish 并回读）          | 首次真实发布建议人工盯一次                                   |
| 属性写后校验               | 发布回读 status；`sync` 校验正文 hash；属性写入失败会停在 needs-recovery | 可选的 sync 属性回读校验                                     |
| revalidate / Vercel 刷新   | 只输出人工可读计划，不声称已刷新                                     | 生产 token 与运行模式授权                                    |
| journal 并发锁             | CLI 写入路径已有基于状态路径的排他锁；库级调用方需自行串行化          | 若库级多进程同时写，需要调用方自带锁或租约                   |
| 自动准备入口（watch/once） | v4-A 只交付库级 `lib/auto-prepare.js`，未接 CLI / 轮询 / 持久 queue   | 单独授权的 watch/once 入口、持久 queue/锁与退出策略          |
| 真实 AI 标签服务           | 只接受注入 `tagger`；本批无真实 AI、无外传、无费用                   | 明确 AI 服务、数据外传与费用授权，再接线并验证               |

revalidate 计划中的分类/标签路径为站点实际的 `/category` 与 `/tag`，仅作人工可读计划。

`push --draft` 在 README 语境中表示「只生成草稿状态属性草案」；`sync` 默认生成草稿属性。
即使 `--mock` 也只验证编排，不产生真实副作用。

## 测试

只跑本目录测试（单进程）：

```bash
npx jest scripts/publish-articles --runInBand
```

所有写入/恢复路径只在注入的 mock client 上测试；真实客户端工厂只做门禁与惰性实例化测试，
不连接网络。mock E2E 覆盖：新建、OLD→NEW 更新、人工改文冲突、append 失败恢复、
重复执行 noop、journal/state 写失败、媒体阻断、跨调用 mock 不伪造持久远端。
