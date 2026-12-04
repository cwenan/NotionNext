# 本地文章推送

把 `articles/` 下的 Markdown 推到 Notion 的「观棋marketing」数据库，站点随后自动更新。

链路：本地 Markdown → Notion 页面 → 站点 ISR 重新抓取（默认 60 秒）→ 线上可见

## 给文章发布助手加密码（可选）

`/article-assistant` 页面和它的 API 可以整页加一道密码。做法：在 Vercel 项目 → Settings → Environment Variables 里新增

```text
ARTICLE_ASSISTANT_PASSWORD = 你自己的密码
```

然后重新部署。之后访问 `https://你的域名/article-assistant` 会弹登录框，**用户名随便填，密码填上面那个值**。密码错了连页面都看不到。

不设置这个变量时不启用密码（本地开发照常用）。密码只从环境变量读，不在代码或仓库里。

**如果要用页面上的「AI 智能填表 / 发布到 Notion」按钮，必须设置这个密码**——公网调用这两个功能要求密码门已开启，否则接口只接受本机访问。这是为了防止密钥对应的接口在公网上裸奔。

## 页面里的 AI 填表与一键发布（密钥不进仓库）

`/article-assistant` 页面上新增了两个按钮：**AI 智能填表** 和 **发布到 Notion**。它们把密钥完全放在服务端，浏览器和仓库都不接触密钥。

**密钥怎么放：** 在 Vercel 项目 → Settings → Environment Variables 里加这几条（本地开发则放 `.env.local`，该文件已被 git 忽略，不会进仓库）：

```text
ARTICLE_AI_ENDPOINT  = https://你的AI服务商/v1        # 必须是 https 公网地址
ARTICLE_AI_KEY       = 你的 AI 密钥
ARTICLE_AI_MODEL     = gpt-4o-mini                    # 可选，默认 gpt-4o-mini
ARTICLE_AI_PROTOCOL  = openai-chat                    # 可选，暂时固定 openai-chat
NOTION_PUBLISH_TOKEN = ntn_你的Notion集成令牌
NOTION_DATABASE_ID   = 目标数据库id（32位无横线）
ARTICLE_ASSISTANT_PASSWORD = 你自己的密码              # 必填，见上一节
```

为什么这样安全：

- 密钥只存在于服务端环境变量，页面代码里只有变量名，没有值。GitHub 的密钥扫描扫的是仓库文件，这些值从没提交过。
- AI 接口只回传白名单字段（标题/摘要/标签/分类），不回传正文、端点或密钥。
- 浏览器不发密钥；发布时服务端才用 `NOTION_PUBLISH_TOKEN` 建客户端。
- AI 端点强制 https，且拒绝本机/私网地址，防止被当成 SSRF 跳板。
- 复用项目原有的 fail-closed 适配器：schema 不匹配、字段有值却无映射、正文含不支持结构，都在写入前拒绝，不会静默丢内容或建残页。

**怎么用：**

1. 打开 `/article-assistant`，输入密码登录
2. 粘贴正文 → 点「自动排版」整理分段
3. 点「AI 智能填表」补标题/摘要/标签/分类（只补空字段，不覆盖你手填的）
4. 检查微调 → 保存到本地 `article.md`
5. 点「发布到 Notion」，确认后服务端创建页面

按钮是否可用由 `/api/article-assistant/server-status` 决定，它只回脱敏状态（是否配置），不回密钥。发布前服务端会读取目标库真实 schema 校验列名和选项；如果报错说结构不匹配，通常是 Notion 库的属性名与默认映射（`title`/`slug`/`summary`/`category`/`tags`/`date`/`status`/`type`）不一致，需要对齐列名或改映射。

## 从公众号/网页复制的内容自动排版

从网页复制正文常常是一整段黏在一起、换行和样式全丢。用 `articles:format` 先自动整理成干净的 Markdown，微调后再推送：

```bash
# 1. 把复制的正文粘进一个纯文本文件，比如 draft.txt
# 2. 自动生成 articles/<slug>/article.md
yarn articles:format draft.txt --slug my-post --title "文章标题"

# 3. 打开生成的文件，微调 front matter 和分段
# 4. 推送
yarn articles:push
```

它只做保守整理，不改你的措辞：去掉多余空行/行尾空格、在句号问号叹号处断段、把「第一章 / 一、/ 1.」规范成标题、保留列表和引用和代码块。已经分好的段直接保留，不拆散。

选项：`--slug`（必填）、`--title`、`--category`（默认 `技术分享`）、`--tags`（逗号分隔，默认 `开发`）、`--date`、`--out`。生成的文件已存在时不会覆盖，避免误删你改过的内容。

## 三步

### 1. 建目录

每篇文章一个目录，目录里必须有 `article.md`：

```text
articles/
  marketing-or-technology/
    article.md
```

目录名随意，脚本按目录扫描。真正决定文章身份的是 front matter 里的 `id`。

### 2. 写 front matter

```yaml
---
id: 'article-20261204-001'
title: '初创团队如何平衡技术与营销'
slug: 'marketing-or-technology'
summary: '从团队构成、客户验证和资源分配三个方面，讨论技术型创业团队的营销投入。'
category: '技术分享'
tags:
  - '开发'
date: '2026-12-04'
status: 'draft'
---

## 正文标题

正文……
```

| 字段     | 必填 | 说明                                                                       |
| -------- | ---- | -------------------------------------------------------------------------- |
| `id`     | 是   | 本地稳定标识，不是 Notion page id。**改 id 等于新建一篇**                  |
| `title`  | 是   | 标题                                                                       |
| `slug`   | 是   | URL 片段，不写域名、不写 `/article` 前缀。**发布后不要改**，否则链接失效   |
| `summary`| 是   | 列表页摘要                                                                 |
| `category`| 是  | 必须是库里已有的分类，当前为 `知行合一` / `技术分享` / `心情随笔`          |
| `tags`   | 是   | 必须是库里已有的标签，不能现造                                             |
| `date`   | 是   | 发布日期，`YYYY-MM-DD`                                                     |
| `status` | 是   | 本地只写 `draft` 或 `published`。**它不会阻止发布**，见下方「约定与坑」    |
| `cover`  | 否   | 本地封面暂不支持上传，写了会被阻断。要封面请在 Notion 里手动设置           |

front matter 只支持 YAML 的一个子集：单引号/双引号字符串、普通标量、块状列表、空列表 `[]`、整行注释。不支持嵌套 mapping、flow 集合 `[a, b]`、块标量 `|` / `>`。写错会带行号报错，不会静默错解析。

### 3. 推送

```bash
yarn articles:push
```

一条命令即可。它遍历 `articles/` 下每个含 `article.md` 的子目录，逐篇执行两步：

1. `sync` —— 创建或更新页面正文
2. `publish` —— 把 Notion 里的 status 改成 `Published`

单篇失败不影响其它篇，最后打印汇总；有任何一篇失败，退出码为 1。

## 常用变体

| 场景                     | 命令                                                       |
| ------------------------ | ---------------------------------------------------------- |
| 只看计划，不写任何东西   | `yarn articles:push --dry-run`                             |
| 只更新正文，先不发布     | `yarn articles:push --no-publish`                          |
| 临时指定别的数据库       | `yarn articles:push --database <db-id>`                    |
| 离线校验（不联网、不读 token） | `yarn articles:check ./articles/xxx`                 |
| 预览预计 URL             | `yarn articles:preview ./articles/xxx`                     |

只推单篇时，`push.js` 没有按篇过滤的参数，直接用底层命令：

```bash
node scripts/publish-articles/index.js sync ./articles/xxx \
  --live --database bd073e90-be02-820d-8543-817b7e6a6a78 \
  --write --confirm-write <文章 id>

node scripts/publish-articles/index.js publish ./articles/xxx \
  --live --database bd073e90-be02-820d-8543-817b7e6a6a78 \
  --write --confirm-publish <文章 id>
```

## 约定与坑

- **`status: draft` 不等于不发布。** `push` 默认会走完 `publish`，把 Notion 里的状态改成 `Published`。想留草稿，加 `--no-publish`。
- **`category` 和 `tags` 必须是库里已存在的选项。** 写新值会在预检阶段被拒。要加新分类或标签，先去 Notion 数据库里加好。
- **`id` 是身份，`slug` 是地址。** 改 `id` 等于新建一篇；改 `slug` 等于老链接失效。
- **重复推同一篇是安全的。** 内容没变会走 `noop`，不会重复建页面，也不会产生多余版本。
- **正文图片：** 远程 `https` 链接可以直接用；本地图片暂不支持上传，会被阻断。
- **推送不触发重新部署。** 站点靠 ISR 自己刷新，默认 60 秒（`NEXT_REVALIDATE_SECOND`）。
- **写入中断时不要急着重跑。** 网络超时或对端异常会让工具停在 `needs-recovery`，且不会自动重试。先用下面的命令看状态：

  ```bash
  node scripts/publish-articles/index.js recovery ./articles/xxx \
    --live --database bd073e90-be02-820d-8543-817b7e6a6a78
  ```

## 依赖的环境变量

写在仓库根目录 `.env.local`（已在 `.gitignore` 内）。`push.js` 会自己加载它，不需要手动 export。

```dotenv
NOTION_PUBLISH_TOKEN=ntn_xxx
NOTION_DATABASE_ID=bd073e90-be02-820d-8543-817b7e6a6a78
```

`NOTION_DATABASE_ID` 只是 `--database` 的默认值，可以省略后每次手写。

token 对应的 integration 必须在目标数据库的 `⋯ → Connections` 里授权过，否则会报 `Could not find database`。token 只用于这条推送链路，站点渲染不需要它。

## 状态文件在哪

`scripts/publish-articles/.state/` 下：

- `publish-state.json` —— 已推文章的 source id / page id / 内容 hash
- `publish-journal.json` —— 事务日志，用于中断恢复

两个文件都被 `scripts/publish-articles/.gitignore` 忽略，不进版本库，也不存 token。删掉它们不会损坏已发布的内容，但会丢失「这篇推过没有」的判断依据。
