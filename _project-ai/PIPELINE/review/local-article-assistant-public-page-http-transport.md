# Task: 公开页核验的真实 HTTP(S) GET transport

> **状态说明（2026-12-01 用户口径更新）：本卡不再执行、不阻塞任何流程。**
>
> 用户已明确“推送到 Notion 之后就没了，不需要检验”。现行产品口径为：只推送用户确认的正文与字段，Notion 确认写入即成功，可返回真实 Notion 页面链接；不访问公开站点、不加发布后核验或人验步骤。因此本卡所属的“公开页核验”需求已被废止，本卡仅在原位保留历史内容与历史结果供追溯，**不移动、不删除**。下方原任务与 Result 均为旧口径下的历史记录。

```yaml
id: local-article-assistant-public-page-http-transport
type: development
status: superseded
superseded_by: 用户 2026-12-01 口径：发布终点为 Notion 写入，不再做公开页核验
goal: 提供一个显式创建、显式注入的 Node HTTP(S) GET transport，满足 public-page-verifier 的 transport 契约（仅公网 HTTPS、DNS 全部结果公网校验 + 连接 pinning、禁重定向、超时、流式响应体硬上限）；默认 verifier 仍无 transport，不自动发起任何请求
priority: unblock-public-page-verification
authorization:
  source: 用户产品文档要求「已发布」必须真实 HTTP GET 内容确认；既有 fixture 已把真实网络隔离为注入 transport；此前阻塞卡明确不做测试外网
  decision: 只实现可显式调用的 transport 模块与其离线 fake DNS/HTTP 单测；不产生真实外网请求，不接真实站点
inputs:
  - _project-ai/DELIVERABLES/local-article-assistant-product.md
  - _project-ai/PIPELINE/blocked/local-article-assistant-live-publish-config.md
  - lib/article-assistant/public-page-verifier.js
  - __tests__/lib/article-assistant-public-page-verifier.test.js
deliverables:
  - lib/article-assistant/public-page-http-transport.js
  - __tests__/lib/article-assistant-public-page-http-transport.test.js
acceptance:
  - 模型可验：transport 只能由显式 factory（如 createHttpTransport({ lookup, request, timeoutMs, ... })）创建；模块加载不发起网络，默认 verifier 的 options.transport 仍为 null，hasTransport=false，未注入时核验返回 missing_transport/no_transport
  - 模型可验：只接受 HTTPS URL（http 仅在显式 allowHttpForTests 时用于假端点，非测试默认不可用）；拒绝带凭据/片段/ip 字面量本机/私网等与 verifier 同级的非法 URL
  - 模型可验：DNS 用 lookup all:true 取全部 A/AAAA 结果，任一结果非公网即拒绝（复用 verifier 已导出的 isBlockedHostname 判定，不新增重复逻辑）；连接使用已校验 IP 做 pinning（socket 连接目标固定为校验 IP，Host/SNI 仍用原主机名），防止 DNS rebinding；解析结果变化不得改变已 pin 的连接目标
  - 模型可验：禁重定向——任何 3xx / Location 一律失败，不跟随；超时（连接与总时长）到点即中止并返回固定失败，不抛原始错误
  - 模型可验：响应体按流式累计，超过 verifier 的 MAX_BODY_BYTES（1MiB）立即 destroy 并失败，不把超限内容读入内存后判超
  - 模型可验：返回结构符合 verifier 解析契约 { status, headers, body, redirected:false }，transport.contract() 返回 buildTransportContract() 等价声明（version/method/followRedirects:false/resolveToPublicIp:true/maxResponseBytes）；失败一律脱敏（不含 URL、IP、headers、正文、异常原文）
  - 模型可验：单测全部注入 fake lookup 与 fake HTTP request，不跑外网、不做真实 DNS 解析；覆盖公网放行、私网/混合 A+AAAA 拒绝、rebinding（二次解析指向私网仍连已校验 IP 或被拒）、重定向失败、超时、超限 body、非 200、非 text/html、非法 UTF-8（经 verifier 解析层）、注入 verifier 后 fake 端到端 verified、默认 verifier 不触发 fake request
  - 模型可验：目标 Jest 套件 --runInBand 通过；相关 ESLint/Prettier 与 git diff --check 通过
  - 必须人验：无；本卡明确不产生真实外网请求，真实站点可访问性留给后续真实发布验证
limits:
  - 只新增上述两个文件；不修改 lib/article-assistant/public-page-verifier.js 及任何现有 review 卡、产品文档、共享 HTTP 逻辑；不导出新的全局网络入口
  - 禁止真实外网/真实 DNS 解析/连接用户真实站点；禁止读取配置、凭据、环境变量；禁止调用发布；禁止提供真实 Notion/AI 请求；禁止写文件/磁盘缓存/日志输出正文或地址
  - 沿用当前 checkout（branch article-auto-v4）就地做，不切分支、不建 worktree、不提交、不推送；不跑全量测试或构建
  - 该模块具备外部请求能力，属 SSRF 边界，交付后必须由独立 auditor/QA 审计并在 _project-ai/REVIEWS/ 出结论；审计通过前不用于任何真实发布流程
  - 不改业务范围：不实现真实发布、不接真实站点、不改变「已发布」判定标准
  max_turns: 25
  max_retries: 1
  max_duration_minutes: 90
  max_cost_yuan: 20
blocked_format:
  reason: 记录实际权限/契约/范围阻塞
  required_input: 仅列缺失的真实业务输入（如真实站点验证授权）
  retry_scope: transport 模块与目标单测文件
```

## Result

```yaml
status: superseded_not_executing
task_id: local-article-assistant-public-page-http-transport
superseded: 用户 2026-12-01 口径：推送到 Notion 即结束，不做公开页核验；本卡不再执行、不阻塞，历史内容与结果原位保留
deliverables:
  - lib/article-assistant/public-page-http-transport.js
  - __tests__/lib/article-assistant-public-page-http-transport.test.js
changes:
  - 'requestOnce 改为单一 deadline（Date.now()+timeoutMs）覆盖 DNS+连接+读取；计时器在任何网络动作前启动'
  - 'resolvePublicAddress 不再能永久 pending：DNS 永不 callback 时由统一计时器到点清理 timer 并失败为固定 timeout'
  - '迟到 DNS（成功或失败）在 state.finished 后一律忽略，绝不再拨号；带 DNS 后 remaining<=0 直接按 timeout 失败'
  - 'req.setTimeout 使用剩余预算（deadlineAt-Date.now()），DNS 耗时不再被重置为完整预算'
  - '保留原有 IP pinning（pinned lookup 只返回已校验 IP、Host/SNI 用原主机名、单次解析）'
  - '新增 fake 计时回归 4 例：永不 callback、迟到成功不拨号、迟到失败不覆盖 timeout、DNS 耗时 60/100 后请求只剩 40ms 预算'
checks:
  - 'target Jest: node ../Notion_blog-linear-docs-v1/node_modules/jest/bin/jest.js __tests__/lib/article-assistant-public-page-http-transport.test.js --runInBand => 1 suite passed, 40 tests passed（含新增 4 例）'
  - 'ESLint（上述两文件，工具取自 Notion_blog-linear-docs-v1/node_modules）=> exit 0，无告警错误（仅 react detect 环境提示）'
  - 'Prettier --check（上述两文件）=> All matched files use Prettier code style'
  - 'git diff --check => exit 0（仅仓库既存 LF/CRLF 提示）'
unresolved:
  - '[历史，已废止] 审计另发现的 IP 筛选缺口位于 public-page-verifier（当时超本卡范围，未修改、未修复）；对应后续卡 ready/local-article-assistant-public-ip-global-range-filter 同样不再执行'
  - '两文件仍为 untracked（未提交，按卡要求不提交/不推送）；base=ff31c992，工作区 HEAD=ff31c992'
blocked: none
```
