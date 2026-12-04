# v4-B 局部补齐 2：CLI once 与崩溃结果矩阵

- id: local-article-auto-v4-b-retry2
- type: development
- priority: current
- status: running
- base: ff31c9927f52f371a809c8f1f47b2443f4f3b55e
- worktree: D:/Coding/Notion_blog-article-auto-v4
- branch: article-auto-v4
- inputs: v4-B实现已有共享fake-client成功幂等及append-unknown；前一writer已停止释放。见ready/local-article-auto-v4-b.md item 1/8。
- goal: 补齐命令入口端到端与create/publish/rename故障证据，必要时最小修复，使整卡冻结item 1/8可验。
- deliverables: scripts/publish-articles/__tests__/queue-v4.test.js、必要 index.js/queue.js/auto-runner.js 最小调整（仅若测试揭示实现缺陷）。

## 冻结验收（模型可验）

1. CLI `auto --once --root R --queue Q --mock ...` 端到端测试通过 `runCli`，验证非mock/live缺参硬阻断、root/queue参数、stdout JSON脱敏，成功mock通过pipeline。不得启动daemon/server。
2. shared fake client分别模拟 create mutation已生效后throw uncertain、publish status update已生效后throw/回读失败；runner须在能读journal/page binding时落 `needs-reconciliation`，下一once不再同样create/append/update。若状态未知且无法自动绑定可安全恢复，则明确blocked/needs-reconciliation且零自动重试，测试明确证明，而非捕获全部为普通blocked。
3. queue atomicWrite hook `beforeRename` throw：原队列保持完整未变，无temp残留；`afterRename` throw：新文件可重开完整，runner重启只读取已写阶段，不重复外部mutation；使用临时目录明确清理。队列锁竞争/旧owner/损坏队列现有覆盖保留。
4. 成功pipeline已验证prepare→同步→发布状态跨三个runner持久远端/store只发生一次；已完成，不得破坏既有7用例。
5. 异常诊断stdout不含正文/AI raw/error credentials；不调用live client、env、HTTP、真实AI/Notion。

## 边界与检查

仅脚本目录，唯一writer，不动package与任务文档，不提交推送。只跑queue-v4.test.js和cli.test.js单进程一次；一次局部修正最多重跑失败文件。ESLint、含untracked diffcheck。禁止全量/build/server/watch/多进程。执行者必须记录真实命令和次数；全部case最终通过再释放给auditor。live仍硬阻断；不接真实账号、不上传、不发布。
