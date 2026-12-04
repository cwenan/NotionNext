# C2 后续：写入意图、落盘失败停机与仅新增稿保护

- id: local-article-auto-v4-c-write-intents
- type: development
- priority: current
- goal: 落实同一 C2 主卡冻结验收 2–4，不增加真实服务权限，不将源码推测当作已复现。
- inputs: `PIPELINE/running/local-article-auto-v4-c-write-gates.md`；C2-A1 独立审计已完成，用户接受合作进程锁风险；原 writer 已明确释放。
- target: `D:/Coding/Notion_blog-article-auto-v4`，branch `article-auto-v4`，base `ff31c9927f52f371a809c8f1f47b2443f4f3b55e`。执行前核实际 HEAD、提交链及工作区；保留未跟踪发布器和既有改动。
- deliverables: `scripts/publish-articles/lib/auto-runner.js`、`lib/auto-prepare.js`（仅新增按已登记 source ID 在 tagger/cache 之前跳过的窄选项）、`lib/queue.js`、`lib/sync.js`、`lib/journal.js`、必要时 `lib/state.js`，以及 `__tests__/queue-v4.test.js`、必要的 auto-prepare/sync-v2 回归；必要时仅增加 `lib/auto-write-guard.js`。共享 prepare 扩展仅为确保已登记来源真只读；不得改 slug/摘要算法、博客或 live 接入。用户已明确授权上述最小共享层扩展。

## 已知源码路径与证据状态

C2-A1 已通过独立审计：reviewable 29/29，父会话最终复跑 3 suites / 78 tests，目标 ESLint 通过。用户接受的锁风险边界是合作 CLI/runner 协议内互斥；Windows/Node 对协议外进程替换锁路径的 TOCTOU 无原子按文件身份删除 API，作为 accepted risk 记录，不宣称严格 owner-only 防恶意本机进程。详见 `_project-ai/REVIEWS/local-article-auto-v4-c-write-gates-a1.md`。

1. 当前 runner 把 sync 后、publish 后的 queue.set 放在普通业务 try 内；共享 fake 双文章探针已实测 status 成功后 queue rename 失败时，catch 把第一篇落成 blocked 并继续发布第二篇。故障后立即停轮与重启零重放仍未实现。
2. sync 的 create-intent 先落 journal；create 返回后、append 后、state 保存等阶段已有自己的落盘与异常路径。不能仅依赖 journal.status === needs-recovery 判断所有持久化故障，也不能通过删掉 state/journal 演示恢复。
3. publish 的状态更新及回读没有 runner 队列侧写前持久意图。必须测试更新成功、随后本地保存失败的重启行为。
4. prepared 已包含正文、frontmatter、路径、hash 与 assets；runner 的 loadArticle 后对象混合不是唯一可信输入。保留当前手填优先和生成元数据 payload，不重新从磁盘拼装正文。

## 冻结验收细化（全部模型可验）

- 先用共享 fake remote 复现实际 runner 链中的风险，再修；正常新稿仍经过稳定扫描后完成 mock create、append 和发布。
- 首次远端 mutation 与发布状态 mutation 前，持久化足够的意图和绑定：source、快照/有效内容 hash、assets hash、database、已知 page；create 未返回时允许 page 未知。重启遇到未完成意图只核对，不重放，不自动模糊匹配页面。
- 任一 queue/state/journal 持久化失败立即中止本轮，不能改成文章级 blocked 后继续下一篇。即使下层捕获错误，也不能再发 mutation；不得靠错误消息子串猜测故障。初始化、前置校验失败与已发请求结果不明需区分。
- 真实链故障注入至少覆盖：意图保存失败（零 mutation）；create 已成功后保存失败；append 已成功后保存失败；status 已成功后保存失败；queue rename 前及 rename 后失败。每例重新打开本地 stores、保持同一 fake remote，断言重启前后 mutation 计数不增加、第二篇零写入，并核对磁盘阶段而非只看内存。
- 有既存 state 或 journal 的来源，无论 queue 是新文件、blocked、缺项，还是本地 slug/正文已变，都不得自动更新或发布。只能产生明确只读复核结果；不得用 sync noop 充作新稿发布成功。已处理文章移走或删除不得触发远端删除。
- sync/publish 消费同一已核验 prepared。素材若在准备后再次读取，必须按准备的快照/hash 复核；不能把后来读到的素材当作原已核验版本。用受控变更 fixture 验证，不触碰真实稿件。
- 保留多文隔离、确定性前置阻断修复后重试、公开 JSON 脱敏、CLI/live 硬阻断；保守停机不等于远端自动恢复。

## 验证与资源

只用临时 fixture/shared fake。Jest 单进程：设置 NODE_PATH 为 `D:/Coding/Notion_blog-linear-docs-v1/node_modules`，用其 `jest/bin/jest.js` 的绝对路径；只跑 queue-v4，若接口确实涉及 CLI/lock，再加入 cli/release-v3。禁止不存在的本地 .bin、npx、安装、全量、build、并行重活和无证据重复整轮。目标 ESLint 同用兄弟依赖；含未跟踪文件空白检查，不暂存。

首次实现后，若失败具体且局部只允许一次有证据修正；仍不收敛交 planner 分析再按规则升级。交付须报实际命令、通过/失败数、未覆盖、临时资源清理及明确释放。独立 auditor 按 OCR delegation 检查持久化和重启边界；先跑工具再判断是否必须人验。真实发布的授权及业务效果判断不属于本卡。

## 证据与状态（最终交付记录）

- A2–A3 写意图/持久化与故障停机已实现；A4 新记录目录关联及 legacy 失败关闭策略已验。身份无法可靠确认时只报告只读核对，不调用 tagger、不写新 ID 的 pending/ready/cache/queue、不做远端 mutation；不得自动补写/迁移/删除旧映射。部分合法新稿需人工核对。
- writer 最终定向测试：queue-v4 **52/52**、auto-prepare **111/111**、cli **23/23**、sync-v2 **36/36**；ESLint **exit 0**；whitespace **clean**。
- 独立 auditor 对最终实现运行相同四 suites：**4 suites / 222 tests passed**。
- OCR preview：**75 total / 30 reviewable / 45 excluded**；30/30 reviewable 已审，0 skipped，**无 finding**。独立 auditor 已结束并释放。
- 父会话核实 branch/head 未变化，目标 ESLint 与 whitespace clean，无锁/tmp/bak、无 state files。详见 `_project-ai/REVIEWS/local-article-auto-v4-c-write-intents-a2-a4.md`。
- legacy 事实：state/journal 无 dir、queue/cache 缺失时旧行为曾在同目录改 ID + 新 slug 场景创建并发布 new mock page，旧 page 保留；同 slug 的 `seo.slug-duplicate` 不是 identity guard。此为 mock-only，不是实际 Notion 副作用。

C2 状态：A1 已验（保留用户接受的合作进程锁 TOCTOU 限制）；A2/A3 已验；A4 新记录与 legacy 失败关闭/人工核对限制已验；**整体 C2 已完成（mock-only），live 继续硬阻断**。

- limits: 无网络、真实 AI/Notion、账户、凭据、真实文章、上传、发布、刷新、提交或推送。
- blocked_format: 具体失败证据 / 缺条件及归属 / 可恢复步骤。
