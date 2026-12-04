# 本地文章助手：目录配置与正文预览

状态：本机只读预览实现说明。仅监听 loopback 的本地 Next 服务使用；不是公网接口，也不代表自动发布能力已启用。

## 演示入口

- 页面：`/article-assistant`
- 页面使用 `getLayout` 绕过博客主题 chrome，并禁用外部插件与 Speed Insights。
- 页面只读取显式配置的待发布根目录；未配置时不扫描项目目录或其他磁盘位置。
- 启动本地服务时保持默认本地绑定（`localhost`），不要使用 `-H 0.0.0.0` 暴露到局域网。
- 自动发布（live C2）保持硬禁用。页面不连接 Notion、AI 或任何外部发布服务。

## 目录配置

- 每篇文章一个直接子目录，目录内含 `article.md`，可另含 `assets/`。
- 配置只保存到仓库本机 `.state/article-assistant/config.json`，该目录已被 Git 忽略。
- 配置内容只有 `version` 与 `root`，不保存凭据、Token 或远端服务地址。
- 默认未配置 root。清除配置时会把 `root` 写回 `null`。
- 浏览器无法可靠返回本地目录的绝对路径，页面要求手动输入；不伪装成原生目录选择器。
- 只接受本机盘符绝对路径；拒绝相对路径、UNC 路径、网络共享路径、非目录路径，以及误选成单篇文章目录的路径。

## API

仅新增以下本地接口：

- `GET /api/article-assistant/config`：读取配置。
- `POST /api/article-assistant/config`：保存或清除 `{ "path": "..." }`。
- `GET /api/article-assistant/list`：扫描待发布根目录的直接子目录。
- `GET /api/article-assistant/preview?dir=<目录名>`：读取单篇 `article.md` 与正文。

所有接口返回 `Cache-Control: no-store`。

## 安全边界

- 每个 handler 都拒绝非 loopback `remoteAddress`，只接受 `localhost`、`127.0.0.1` 或 `::1` 类 Host。
- 写请求必须带与 Host 精确同源的 `Origin`；缺少 Origin、跨源、跨端口、跨协议或出现代理转发头时失败关闭。
- 不依赖 CORS 作为写保护。
- 目录扫描只使用 `fs.readdir` 的直接子项；不递归、不跟随符号链接目录或符号链接 `article.md`。
- 单篇 `article.md` 上限 1 MB；列表最多 200 篇并限制总扫描字节。
- 不提供资源上传、正文写入、重命名或删除接口。
- 响应不包含文章正文以外的本机环境或凭据；错误与正常路径不记录正文内容。
- 预览使用本地安全 Markdown 渲染器：原始 HTML 只显示为文本，链接仅允许 http/https，图片显示占位且不发起请求。

## 当前限制

- 状态只来自本地 front matter（`draft`、`published` 或未标注），不查询 Notion 或远端发布状态。
- 扫描/预览是只读能力；不包含队列持久化、真实同步、媒体上传或发布副作用。
- live C2 仍为硬禁用。真实服务配置与端到端发布验收不在本轮范围。
