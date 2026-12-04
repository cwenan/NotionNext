# Task: 公开页核验的 IP 过滤收紧为「仅放行 global」范围

> **状态说明（2026-12-01 用户口径更新）：本卡不再执行、不阻塞任何流程。**
>
> 用户已明确“推送到 Notion 之后就没了，不需要检验”。现行产品口径为：只推送用户确认的正文与字段，Notion 确认写入即成功，可返回真实 Notion 页面链接；不访问公开站点、不加发布后核验或人验步骤。本卡是公开页核验支线的安全修复单，随该支线一并废止；仅在原位保留历史内容供追溯，**不移动、不删除**。下方为旧口径下的历史任务定义（从未执行）。

```yaml
id: local-article-assistant-public-ip-global-range-filter
type: development-security-fix
status: superseded
superseded_by: 用户 2026-12-01 口径：发布终点为 Notion 写入，不再做公开页核验
goal: 把 lib/article-assistant/public-page-verifier.js 的 IP 字面量 / DNS 结果 IPv4/IPv6 过滤，从「列举已知坏段」改为「deny 所有非 global 的 special-use 段」——即拒绝 IANA 特殊用途注册表中 non-global / special-use / 翻译 / 文档 / 保留 / 组播 等全部非公网段，只放行真正全局可分配的地址；不整段封杀合法已分配的公网地址。独立修复 running 卡 local-article-assistant-public-page-http-transport 审审计遗留的 IP 筛选缺口。
priority: high-security-boundary
authorization:
  source: running 卡 local-article-assistant-public-page-http-transport 的 Result.unresolved 明确记录「审计另发现的 IP 筛选缺口位于 public-page-verifier（超本卡范围，未修改、未修复）」，需 auditor / 规划模型另行处理；本卡即该缺口的安全修复单。
  decision: 只修改 verifier 与它的单测，纯本地逻辑 + fake 测试，不产生任何真实网络 / DNS / 站点请求。
inputs:
  - lib/article-assistant/public-page-verifier.js           # 待修复的 isBlockedIpv4 / isBlockedIpv6（及 isBlockedHostname 入口）
  - __tests__/lib/article-assistant-public-page-verifier.test.js   # 现有 URL 安全 / 公网放行断言
  - _project-ai/PIPELINE/running/local-article-assistant-public-page-http-transport.md   # 审计缺口来源（Result.unresolved）
  - _project-ai/REVIEWS/local-article-auto-v4-audit.md   # 项目审计格式与「模型可验/人验」划分惯例
  - IANA IPv4/IPv6 Special-Purpose Address Registry 语义（仅当仓库内 / 离线可引用时使用；缺失时按保守注册表式分类 + 测试）
deliverables:
  - lib/article-assistant/public-page-verifier.js
  - __tests__/lib/article-assistant-public-page-verifier.test.js
acceptance:
  # ---- 语义 ----
  - 模型可验：过滤语义改为「只放行 global 可分配地址，其余一律 deny」，而不是继续逐个添加坏段；新增/遗漏的 special-use 段默认被拒。
  - 模型可验：IPv4 至少 deny（当前遗漏，必须各有用例）198.51.100.0/24、203.0.113.0/24、192.88.99.0/24（含 192.88.99.2）；以及既有已拦的 0.0.0.0/8、10/8、100.64/10、127/8、169.254/16、172.16/12、192.0.0.0/24、192.0.2.0/24、192.168/16、198.18/15、224/4 及以上（组播 / 保留 / 广播）；将 192.0.0.0/24 中「192.0.0.9 与 192.0.0.10 这两个 anycast 段实际是 global」的 IANA 语义如实处理（可放行或与本卡分类显式对齐，不得静默整段误杀后再无说明）。
  - 模型可验：IPv6 至少 deny（当前遗漏，必须各有用例）2001:db8::/32（文档）、2002::/16（6to4，歧义——按保守策略 deny，并在代码注释说明理由）、3fff::/20（文档）、100::/64（discard-only）、100:0:0:1::/64（dummy prefix）、5f00::/16（段路由 SRv6 SID）、fec0::/10（已废弃 site-local）、2001::/23 中的 non-global 子段（明确列出 2001:2::/48 基准测试等），以及 ::/128、::1/128、::ffff:0:0/96、64:ff9b::/96（NAT64）、2001:10::/28、2001:20::/28、fc00::/7、fe80::/10、ff00::/8。
  - 模型可验：IPv4-mapped（::ffff:a.b.c.d）与 IPv4-compatible（::a.b.c.d）嵌入形式继续复用 IPv4 判定，不得因 IPv6 路径绕过 IPv4 deny 段（含新补的 198.51.100/203.0.113 等）。
  - 模型可验：不整段封杀合法公网地址——至少保留现控制样例放行：IPv4 93.184.216.34、172.32.0.1、8.8.8.8、1.1.1.1；IPv6 2606:2800:220:1:248:1893:25c8:1946、2a00::1、2001:4860:4860::8888 等全局地址按 global 放行（若某样例被 IANA 注册表证明非 global，则换成等价 global 样例并在测试注释说明）。
  - 模型可验：分类依据只来自仓库内 / 离线可引用的 IANA 注册表语义或以注册表为准的保守常量表；若无法离线获取权威注册表，则在代码中以结构化常量表 + 注释标明来源版本，并据此写测试，不依赖任何在线查询。
  # ---- 测试与静态 ----
  - 模型可验：单测只做纯函数 / 字面量判定，全部 fake，不发真实 DNS、不发真实网络请求、不解析真实站点；覆盖上述「每条审计遗漏段各有断言」+ 上述公网放行控制样例；对 isBlockedHostname 用 URL 形式的 [IPv6] 与裸 IPv4 各覆盖一轮。
  - 模型可验：目标 Jest 套件 __tests__/lib/article-assistant-public-page-verifier.test.js 单进程 --runInBand 通过；相关 ESLint / Prettier 与 git diff --check 通过。
  - 模型可验：git diff 仅触及上述两个文件（public-page-verifier.js 与其 test），无 transport / 其他业务 / 其他测试改动。
  # ---- 审计 ----
  - 必须独立审计：因本卡属网络安全的 SSRF 边界（公网/私网地址判定），交付后必须由独立 auditor 在 _project-ai/REVIEWS/ 出结论（沿用 local-article-auto-v4-audit.md 的写法：缺陷编号 + 证据 + 是否模型可验）；审计通过前不用于任何真实发布流程。
  - 必须人验：无（所有验收项均为模型可验的纯本地判定与测试；无真实外网、无真实站点、无发布副作用）。
limits:
  - 只修改 lib/article-assistant/public-page-verifier.js 与 __tests__/lib/article-assistant-public-page-verifier.test.js；不修改 public-page-http-transport.js、不修改任何其他卡、产品文档、共享 HTTP 逻辑、不改业务范围与「已发布」判定标准。
  - 不做 transport 改动、不接真实站点、不跑真实 DNS / 外网 / 真实发布；不读配置 / 凭据 / 环境变量；无真实副作用。
  - 不整段封杀合法公网地址；分类以 IANA special-purpose 语义或等价保守常量表为准，不臆造新业务规则。
  - 沿用当前 checkout（branch article-auto-v4）就地做，不切分支、不建 worktree；不跑全量测试或构建（只跑目标 Jest 单进程）。
  - 不提交、不推送、不合并；不提交/不推送、不写真实数据；完成后把卡移到 PIPELINE/review/ 并等独立审计。
  - 若发现需要改变业务目标 / 验收标准 / 公网放行策略的取舍，交回规划模型转用户决定，不自行扩大或收窄需求。
  max_turns: 25
  max_retries: 1
  max_duration_minutes: 90
  max_cost_yuan: 20
blocked_format:
  reason: 记录实际权限 / 契约 / 范围阻塞（如无法离线获得 IANA 语义且样例冲突）
  required_input: 仅列缺失的真实业务输入（如需真实站点或真实注册表访问授权）
  retry_scope: public-page-verifier.js 与其目标单测文件
```

## Result

```yaml
status: superseded_not_executing
task_id: local-article-assistant-public-ip-global-range-filter
superseded: 用户 2026-12-01 口径：推送到 Notion 即结束，不做公开页核验；本卡不再执行、不阻塞，历史内容原位保留
deliverables: []
checks: []
blocked: none
```

## 备注

- 本卡为旧口径下的规划任务，从未执行；`ready/` 阶段 Result 保持初始空，本次仅补记废止状态。
- 来源缺口：`PIPELINE/review/local-article-assistant-public-page-http-transport.md` Result.unresolved 第 1 条——IP 筛选缺口在 verifier。该缺口随公开页核验支线整体废止，不再需要修复。
- 原“必须独立审计”要求随废止一并失效；不安排审计。
