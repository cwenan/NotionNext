# v4-C2 A2–A4：写入意图、故障停机与仅新增稿保护验收记录

- 目标工作区：`D:/Coding/Notion_blog-article-auto-v4`
- 分支：`article-auto-v4`
- 基线 / base SHA：`ff31c9927f52f371a809c8f1f47b2443f4f3b55e`
- 验收范围：C2 冻结验收项 2（写意图/持久化）、3（故障停机/恢复）、4（仅新增与已登记稿保护）。本记录不含 A1（见 `local-article-auto-v4-c-write-gates-a1.md`）。
- 类型：mock/本地路径验收。未调用真实 AI、Notion、账户、网络；live 仍硬阻断。
- 本记录为规划记录，仅写文档，未改实现/测试。

## 分层证据

### 最终测试与静态检查证据

| 范围 | 结果 | 说明 |
|---|---|---|
| queue-v4 | **52/52 passed** | writer 最终实现上的定向验证 |
| auto-prepare | **111/111 passed** | writer 最终实现上的定向验证 |
| cli | **23/23 passed** | writer 最终实现上的定向验证 |
| sync-v2 | **36/36 passed** | writer 最终实现上的定向验证 |
| ESLint | **exit 0** | 目标实现检查 |
| whitespace | **clean** | 最终检查无空白错误 |
| 独立 auditor 回归 | **4 suites / 222 tests passed** | 在最终实现上重跑 queue-v4、auto-prepare、cli、sync-v2 |

writer 的四组定向测试与 auditor 对最终实现的复跑均通过。OCR 最终审计另见下节。

### 新增真实 rename-success-then-EIO 用例

本轮在 `__tests__/queue-v4.test.js` 新增真实 rename 成功后再注入 EIO 的 queue/state 双用例：spy `fs.renameSync`，先执行真实 rename（目标文件已更新），再把一次性 `EIO` 抛给调用方。覆盖 queue 与 state 两条持久化路径，断言重启前后 mutation 计数不增加、第二篇零写入，并核对磁盘阶段而非仅内存。

### 最终独立审计证据

- 独立 auditor 最终 OCR preview：**75 total / 30 reviewable / 45 excluded**；30/30 reviewable 均已审阅，0 skipped，**无 finding**。
- auditor 随后在最终实现运行 queue-v4、auto-prepare、cli、sync-v2：**4 suites / 222 tests passed**。
- 独立 auditor 已结束并释放。

### 探针证据

- `mock-page-0002` 404 **仅为辅助证据**；主证为 create 计数不增加。不以单页 404 代替 mutation 计数断言。

## Legacy 人工核对限制与最终 C2 状态

- legacy state/journal 无 `dir`，且 queue/cache 缺失时，系统不能可靠推断目录关联；同目录改 ID + 新 slug 的复现场景曾导致创建并发布 new mock page、旧 page 保留。`seo.slug-duplicate` 仅拦 slug 冲突，不是 identity guard。
- 当前按冻结的失败关闭策略保护：身份无法确认时须人工核对；不得自动补写/迁移/删除旧映射。部分合法新稿因此可能需要人工核对。此为 mock 行为而非真实 Notion 副作用。

- A1：已验；合作进程锁的 TOCTOU 风险仍为用户接受的限制，非恶意本机进程防护保证（详见 A1 审计记录）。
- A2：已验（写意图/持久化）。
- A3：已验（故障停机/恢复）。
- A4：新记录与 legacy 失败关闭及人工核对限制已按冻结策略验收。
- **整体 C2：已完成（mock-only）；live 继续硬阻断。**

## C2 状态

- A1：已验（共锁/路径门，合作进程模型）。
- A2：已验（写意图/持久化）。
- A3：已验（故障停机/恢复）。
- A4：目录关联新记录与 legacy 无 `dir` 的失败关闭策略均已按冻结策略验收；身份无法确认时仍须人工核对，不自动补写/迁移/删除旧映射。
- 整体 C2：**已完成（mock-only）**；live 继续硬阻断。

## 风险与权限边界

live 继续硬阻断。真实 AI/Notion、上传、发布、刷新、网络及真实数据变更均未授权，不得执行；本地 mock 验收不构成此类授权。未知结果只安全停机、不盲目重试。

## 执行与工作区状态

本记录仅写文档，未改实现、测试、配置或流水卡“卡状态移动/关闭”；不提交、不推送。基线/base HEAD 为 `ff31c9927f52f371a809c8f1f47b2443f4f3b55e`；文档写入后交付 HEAD 由父会话以实际 `git rev-parse HEAD` 为准。现有工作区其他 dirty/untracked 文件保持原样。无临时实例、浏览器、计划任务或临时目录；未启动任何服务。本次写入完成后停止写入并释放工作区。
