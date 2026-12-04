# Task: 单篇发布助手 Notion 集成安全能力（非 live）

```yaml
id: local-article-assistant-live-integration
type: integration
goal: 在测试/fixture 不配置真实 AI/Notion、不发外网的前提下，搭通 server-side AI provider adapter + config validation 的离线 fixture 与缺配置状态，并提供写入 Notion 前的只读 schema/preflight 适配 fixture 与可见错误/未知结果状态；用户在页面显式输入的集成设置仅保存在当前服务进程内存中，不构成实时服务调用授权。发布成功判定 = Notion 确认写入用户确认的正文与字段，可返回真实 Notion 页面链接；不做公开页核验
priority: unblock-live-integration-safe
authorization:
  source: _project-ai/DELIVERABLES/local-article-assistant-product.md + 本轮用户口径（推送到 Notion 之后就结束了，不需要检验）
  decision: 实现非 live 安全能力；真实 AI 正文发送/费用、Notion 写入仍为独立人门，本卡不代替授权
inputs:
  - _project-ai/DELIVERABLES/local-article-assistant-product.md
  - 本轮用户口径：只推送用户确认的正文与字段，Notion 确认写入即成功，可返回真实页面链接；不访问公开站点、不加发布后核验或人验步骤；写入未知不报成功、不自动重试
  - 既有实现：lib/article-assistant/（filename 待按仓库现状确认）、旧流水线 live hard gates、cwrites intents
fact_scope:
  - 发布终点是 Notion 写入本身（来源：用户对话确认）。本卡不实现、不调用任何公开站点访问或核验，也不存在「公开页面确认」这一步
  - 成功判定：Notion 响应确认写入，且页面链接来自实际响应
  - 只推送用户确认的正文与字段；不得代补、改写用户未确认内容
  - 结果未知（无响应/超时/无 pageId）时不报成功、不自动重试，只报结果待确认并给人工核对入口
storage_constraints:
  - 「本机自用、单用户」只说明使用场景，不构成将集成设置或凭据明文写入磁盘的授权。持久化及其安全方案需另行确认，本卡不实现
  - AI / Notion 设置仅由用户在页面显式输入；同步保存或清除当前服务进程内存，重启即清除。不写入磁盘或浏览器存储，不读取真实 .state、.env 或凭据环境变量
  - 后续适配器可在服务端读取当前配置的副本；不得通过 API、页面或日志暴露该副本，读取不构成实时服务调用授权
  - API 仅返回脱敏状态；保存不测试连接，不改变未连接或未获授权状态，connectionTested/publishReady 恒为 false
non_goals:
  - 本卡测试与 fixture 不配置真实 AI 服务/密钥，不发起任何外网 AI 请求，不产生费用
  - 本卡不配置真实 Notion 集成/凭据，不写入任何真实 Notion 数据
  - 不把缺输入推定为已接通；未连接/未授权状态保持发布禁用
  - 不做真实写入动作（另行单独人门）
  - 不实现公开页访问/核验/transport：旧口径已废止，相关支线不再执行
deliverables:
  - server-side AI provider adapter + config validation 接口，含缺配置/非法配置状态；fixture 不读写真实 secret、不发请求（用户显式输入的设置仅保存在当前服务进程内存中，见 storage_constraints）
  - 该接口的离线 fixture 与测试（AI 返回结构校验、失败关闭、缺配置显式状态、正文/密钥不泄漏）
  - Notion 官方 client 适配层，复用既有 live hard gates（未获授权时硬禁用），提供只读 schema/preflight 适配 fixture
  - 可见错误/未知结果状态（含无 pageId 的不确定 create 安全停机、结果待确认，不重复写入、不自动重试）
  - 发布只提交用户确认的正文与字段的载荷构造与校验；成功返回真实响应中的页面链接，不使用预计 URL
  - 未配置/未获授权状态下发布入口保持禁用并可说明缺项
acceptance:
  - 模型可验：AI adapter/config validation 在缺配置、非法配置、成功三类状态下的行为由离线 fixture 覆盖；无任何真实网络出口、无真实 secret 读写
  - 模型可验：AI 返回结构非法或调用失败时失败关闭，不生成假成功
  - 模型可验：AI 未配置/未获授权不影响 Notion 写入路径的可达性（发布禁用只由 Notion 授权与目标配置决定）
  - 模型可验：Notion 只读 schema/preflight 适配在未授权时被既有 hard gate 拒绝；授权路径存在但本卡不配置真实凭据、不联网
  - 模型可验：推送载荷只包含用户确认的正文与字段，不出现未确认/模板补写内容
  - 模型可验：错误/未知结果状态可见；无 pageId 的不确定 create 只停机并给人工核对入口，不重试建页、不自动重试
  - 模型可验：Notion 确认写入时状态为成功并携带响应中的真实页面链接；结果未知时状态为待确认且不含成功文案
  - 模型可验：未配置/未连接时发布按钮禁用或等价拒绝，并说明缺哪些配置
  - 模型可验：正文与密钥不出现在日志、错误、页面响应、fixture 输出或文章文件中；密钥和令牌不会落盘或进入 Git
  - 模型可验：save/clear 同步保存或清除指定分组的进程内存设置，重启后恢复未配置状态；API 响应始终脱敏，connectionTested/publishReady 恒为 false
  - 模型可验：实现内不存在公开站点访问/核验调用（无 outbound 站点请求代码路径）
  - 所有测试使用 mock/fixture，不配置真实 AI/Notion，不读取默认真实 `.state` 与 `.env`、不访问凭据，不发外网（由命令输出证明）
limits:
  - 只实现非 live 安全能力；真实 AI 正文发送/费用、Notion 集成凭据/目标库、真实写入均需用户实际配置与授权，不得由本卡派工代替
  - 不修改产品约定、不写重复 PRD
  - 真实写入动作仍另做人门
  - 不提交/推送；工作区与分支按派工指定
next_stage_human_gates:
  - 真实 AI 正文发送与费用：需用户配置 AI 服务地址/模型/密钥并授权外传（仅 AI 填表能力，非推送前提）
  - Notion 写入：需用户提供官方授权、确认目标库/schema 并授权真实写入
  - 推送完成后不做任何检验（用户口径），因此不设发布后核对门
blocked_format:
  reason: 报告具体不可继续点（如既有 live hard gate 入口不可复用、schema 适配断点）
  required_input: 仅列缺失的真实业务输入
  retry_scope: 本卡非 live 安全能力范围
```

## Result

```yaml
status: awaiting review / NOT accepted
task_id: local-article-assistant-live-integration
deliverables:
  - pages/api/article-assistant/integration-settings.js（及卡内声明的 lib/article-assistant/ 适配层与 fixture 测试文件；均仍未跟踪）
evidence:
  - '目标 5 套 Jest：66/66 通过（pages/api/article-assistant-integration-settings、AI provider fixture、Notion preflight fixture、public page verifier fixture、article-assistant page）。'
  - '目标 UI secret placeholder 回归 11/11 通过，已含在上述 66/66 内。'
  - '早前目标验证：public 21/21、Notion 7/7 也已运行。'
  - '目标 JS ESLint：通过。'
  - 'Prettier --check 全部目标文件（含 CSS）：通过。'
  - 'git diff --check：通过。'
  - '未 commit / 未推送 / 未跑全量 / 未 build；本卡 limits 明确禁止提交/推送，故无法落提交。'
  - '独立 OCR 审计：未完成 —— settings API 审查目标测试被排除；public verifier 的 OCR preview from/to 范围因文件未跟踪看到 0 个文件；Notion 同因。因此无独立审计通过结论，状态保持 awaiting review、NOT accepted。'
known_limits:
  - '无 live AI endpoint 传输/API route；无真实 Notion SDK/client/preflight/public 写入。'
  - '此前 public verifier / public-page-http-transport 相关实现与证据均按已废止的旧口径，不再属于本卡验收范围（见 Result.superseded）。'
  - '本次实现代码文件仍未跟踪（untracked）；因卡片 limits 禁止提交，未纳入 Git 提交。'
superseded:
  - '旧目标「把「已发布」定义为公开页真实 HTTP GET 后内容确认」已按用户本轮口径废止；成功判定改为 Notion 确认写入，不做公开页核验。上方旧证据中 public verifier / public page 部分仅为历史记录。'
  - '公开页支线 review/local-article-assistant-public-page-http-transport 与 ready/local-article-assistant-public-ip-global-range-filter 不再执行、不阻塞本卡；卡片原位保留，不移动不删除。'
blocked: 无权限或契约阻塞；仅独立审计待完成，且本卡禁止提交
```
