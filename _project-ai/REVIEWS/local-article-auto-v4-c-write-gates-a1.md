# v4-C2 A1：共锁与路径保护独立验收记录

- 目标工作区：`D:/Coding/Notion_blog-article-auto-v4`
- 分支：`article-auto-v4`
- 基线 / 本次审计 HEAD：`ff31c9927f52f371a809c8f1f47b2443f4f3b55e`
- 验收范围：C2 冻结验收项 1（共锁、锁路径与工作文件隔离）。本记录接受 A1，不代表 C2 整体完成；验收项 2–4（持久化写入意图、失败停机/恢复与仅新增稿保护）均未验。
- 类型：mock/本地路径验收。未调用真实 AI、Notion、账户或网络；live 仍硬阻断。

## 独立 OCR 覆盖

按 OCR workspace 独立复核总账，workspace 共 72 项：

| 批次 | Reviewable 已审 | 结果 |
|---|---:|---|
| 1 | 8/8 | 完整覆盖 |
| 2 | 8/8 | 完整覆盖 |
| 3 | 6/6 | 完整覆盖 |
| 4 | 7/7 | 完整覆盖 |
| 合计 | **29/29** | **100% reviewable 覆盖** |

另有 **43 项 excluded**，已按 OCR 分流排除，不计入 reviewable；这些排除项不冒称逐项 OCR 审阅。最终修复后的 narrow follow-up 对 changed-scope 再审 **6/6**。四项后续 finding update——recovery 双锁、push 冲突、锁路径重合、auto counts——均由父会话在最终 72→78 定向测试中验证，不把 OCR 覆盖数与测试数混淆。

## 验收结论与风险边界

A1 在合作进程模型下接受：遵守 CLI/runner 共用 `wx` 锁协议的写者，对同一 state 的竞争应 fail closed；锁 owner 释放与锁路径校验按实现契约工作，锁文件不得与 queue/state/journal 复用，工作文件不得混入扫描根。具体实现边界以最终代码与父会话定向测试为证；本次不声称对抗协议外恶意本机进程。

用户明确接受的风险原意是“合作进程模型”：保证合作 CLI/runner 按约定协议协作，不承诺防御同用户下协议外进程删除或替换锁路径。Windows/Node 下按路径核验 nonce 与 `unlink` 之间存在 TOCTOU；协议外本地替换锁路径属于 accepted risk。不能将其描述为严格 owner-only、恶意进程安全或原子按文件身份删除。用户接受的是该风险边界，不是扩大真实写入授权。

## Findings 前后状态

- **最终锁 owner TOCTOU：接受为风险，非未修复缺陷冒充已解决。** 保留上述合作进程模型范围；协议外路径替换不在保证内。
- **recovery 双锁：** follow-up finding 已更新并由父会话最终定向测试证明；无遗留待审结论。
- **push 冲突：** follow-up finding 已更新并由父会话最终定向测试证明；无遗留待审结论。
- **锁路径重合：** follow-up finding 已更新并由父会话最终定向测试证明；无遗留待审结论。
- **auto counts：** follow-up finding 已更新并由父会话最终定向测试证明；无遗留待审结论。
- **保留的低项：** `writeEnvelope` 报告基路径问题接受保留；除此及协议外本机替换窗口外，本次汇总未报告其他未解决的 A1 finding。

## 测试与工具证据

以下是父会话提供的最终结果，本记录作者未重新运行测试：

1. Jest 定向命令：`NODE_PATH='D:/Coding/Notion_blog-linear-docs-v1/node_modules' node 'D:/Coding/Notion_blog-linear-docs-v1/node_modules/jest/bin/jest.js' --runInBand --reporters=default --runTestsByPath scripts/publish-articles/__tests__/queue-v4.test.js scripts/publish-articles/__tests__/release-v3.test.js scripts/publish-articles/__tests__/cli.test.js`
   - 结果：**3 suites passed，78 tests passed**。这是父会话针对最终状态运行的定向验证；此前 72→78 的差值对应本轮 finding updates 的覆盖，不是全量测试。
2. 目标 ESLint：父会话报告 7 个目标文件检查，**exit 0**。
3. whitespace：父会话报告 `git diff --check` / 未跟踪文件空白检查 clean。

未运行 full Jest、build、真实服务、live、浏览器或网络检查；按本任务 mock-only 范围，不需要这些验证。未发生真实写入副作用，因此没有需要用户事后确认的真实结果；模型可由接口/命令证明的行为已使用上述测试结果，不转嫁给用户重复验收。

## C2 状态与权限边界

产品交付状态应表述为：**A1 共锁/路径门已接受；A2 写意图与持久化、A3 故障停机/恢复、A4 仅新增与已登记稿保护仍进行/未验**。详见主卡 `PIPELINE/running/local-article-auto-v4-c-write-gates.md` 与后续卡 `PIPELINE/running/local-article-auto-v4-c-write-intents.md`。live 继续硬阻断。真实 AI/Notion、上传、发布、刷新、网络及真实数据变更均未授权，仍不得执行；本地 mock 验收不构成此类授权。

## 执行与工作区状态

本记录仅写文档，没有改实现、测试、配置、需求台账或流水卡状态；不提交、不推送。审计引用的代码基线与本次审计 HEAD 均为 `ff31c9927f52f371a809c8f1f47b2443f4f3b55e`。审计记录新增后，交付 HEAD 将随本次文档修改变化，父会话应以实际 `git rev-parse HEAD` 为准。现有工作区其他 dirty/untracked 文件均属此前状态并保持原样。本任务无临时实例、浏览器、计划任务或临时目录；未启动任何服务。本次文档写入完成后停止写入并释放工作区给父会话。
