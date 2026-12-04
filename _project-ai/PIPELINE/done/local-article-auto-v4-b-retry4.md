# v4-B 局部修复 4：阻断后重试 invalidate prepare cache

- id: local-article-auto-v4-b-retry4
- type: development
- priority: current
- status: running
- base: ff31c9927f52f371a809c8f1f47b2443f4f3b55e
- branch: article-auto-v4
- worktree: D:/Coding/Notion_blog-article-auto-v4
- input: B retry3 error分类执行完成；工作树本来为untracked scripts目录，父只读审查确认修改已在。当前 `queue-v4.test.js` 第395–410行修复schema后手工清 `cache.articles`，表明系统未自动invalidate已ready准备缓存。
- goal: 确定性sync/preflight/media阻断后，下次修复配置即可自然重新准备并处理；已发布/needs-reconciliation终态仍不可重试。
- deliverables: 仅 `scripts/publish-articles/lib/auto-runner.js`, `lib/auto-prepare.js` 必要小改, `__tests__/queue-v4.test.js`, `__tests__/auto-prepare.test.js` 必要回归。

## acceptance

1. 移除queue-v4恢复测试中对内部 `cache.articles` 手工清空。首次 schema/preflight 确定性失败写 queue stage=blocked；修正 schema/config 后不触碰queue/cache内部字段，单次后续 `runOnce` 自动重新产prepare并完成sync/publish。必要时在确定性错误后让auto-runner返回invalidateSources给autoPrepare或仅清除对应source cache，不清其它文章cache；缓存失效需原子持久化并与queue一致。
2. needs-reconciliation、published、synced等不可重试状态保持no-mutation；修复仅限可重试blocked项。仍需重复运行测试证明无重复AI/create。文章本地内容改变仍依v4-A changed-needs-review规则，不自动覆盖已发布。
3. 加一项多文章回归：单篇preflight fail形成blocked，另一篇独立文章成功推进；修复前项输入后复跑可成功，不需手工改JSON cache。
4. 准确保留retry3错误分类：只有journal明确needs-recovery进入reconciliation；schema-recovery-incomplete-input等确定性错保持blocked可修复。

## checks / limits

只改上面列出的publisher文件。不更改task/docs/package config；不提交、推送、联网、env/token、真实AI/Notion/上传/发布。一次单进程`queue-v4.test.js` + 必要`auto-prepare.test.js`，ESLint目标、含untracked diffcheck；局部错误最多一次针对修复，只重跑失败文件。不得清全部state来假证恢复；fixture/queue只清自己创建。三行交付命令次数、测试数字、剩余与释放写权。
