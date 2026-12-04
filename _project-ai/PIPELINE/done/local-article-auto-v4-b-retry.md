# v4-B 局部重试：queue runner schema mismatch

- id: local-article-auto-v4-b-retry
- type: development
- priority: current
- status: running
- base: ff31c9927f52f371a809c8f1f47b2443f4f3b55e
- worktree: D:/Coding/Notion_blog-article-auto-v4
- branch: article-auto-v4
- inputs: v4-B卡及执行交付失败报告；执行者已明确停止、释放。
- goal: 用可复现证据解决 runOnce 保存队列条目触发 `queue.invalid` 的根因，不扩大到真实AI/Notion/面板。
- deliverables: 仅修改 `scripts/publish-articles/lib/queue.js`, `lib/auto-runner.js`, `__tests__/queue-v4.test.js`，必要README v4-B相关段。

## 证据与约束

前次 `queue-v4.test.js` 3/4，两次失败路同一项：`auto-runner.js` 在 `queue.set()` → `queue.save()` → `validate()` 报“队列条目无效”，行约 auto-runner.js:27。调用者回报同一fake client没有产生有效跨runner持久远端验证；不得把失败test改成只断言blocked而称pipeline完成。

## 验收（模型可验）

1. 先通过可读但不含正文/secret的失败条目字段/类型诊断，确定是哪项违反queue schema；不打印正文/credential。修正producer或validator契约，不能放松hash/sourceId/stage/敏感键约束。
2. queue-v4相关测试必须验证：合法条目可原子落盘/重开；非法/损坏/秘密字段仍失败关闭；once runner写入stage时schema有效，记录必要source/hash/page/database/journal/provider/url；真实live硬阻断且client/tagger零调用。
3. 跨runner测试必须使用能真正通过preflight和sync的共享持久fake Notion client与共享StateStore/JournalStore文件，统计成功create/append/status mutation；重建runOnce实例后第二轮不重复AI/create/sync/publish；若队列stage终态不完整，明确实现该恢复行为或标记具体blocked，不用故意破坏schema的fake声称幂等。
4. 注入确定崩溃/不确定结果：在副作用调用返回未知后持久needs-reconciliation，下一轮不调用相同mutation；损坏queue不重置；锁重入busy、不删旧owner锁。若v4-B这批实现与卡其他条目仍缺失，报告如实，勿扩大卡且勿宣布完成。

## 检查限制

只读该卡、原v4-B卡和相关3源码/测试。唯一writer，不碰package.json/_project-ai其它业务文件、其它源码或用户内容；无env/token/HTTP/AI/Notion真实账号/上传/发布，不提交推送。仅一次单进程针对性 queue-v4.test.js + 必要CLI测试；具体失败最多一次不同假设定点修正，仅重跑失败项。目标ESLint/含untracked空白检查。禁止全量/build/server/watch/多进程。清理测试临时文件并明确释放写权。
