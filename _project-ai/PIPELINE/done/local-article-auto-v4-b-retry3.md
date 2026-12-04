# v4-B 局部重试 3：确定性与未知写入结果分类

- id: local-article-auto-v4-b-retry3
- type: development
- priority: current
- status: running
- base: ff31c9927f52f371a809c8f1f47b2443f4f3b55e
- branch: article-auto-v4
- worktree: D:/Coding/Notion_blog-article-auto-v4
- input: 独立审计报告指出 `auto-runner.js:19,123` 使用 broad substring regex 判断恢复状态，确定性 error code 如包含 `recovery`/`incomplete` 可错误进入永久terminal `needs-reconciliation`。审计未运行时复现该具体码；这是分类风险与覆盖缺口，不宣称已复现缺陷。审计者已释放。
- goal: 以显式业务结果/来源分类外部写入不确定状态；确定性 preflight/schema/media/本地错误持久 blocked；已确认Unknown mutation进入needs-reconciliation且禁止重跑。
- deliverables: `scripts/publish-articles/lib/auto-runner.js`, `__tests__/queue-v4.test.js`，必要README章节。

## 验收（模型可验）

1. 删除根据 error.message/code 的宽泛子串regex。基于 `runSync`/`runPublish`明确 result.kind、SyncBlockedError/JournalError/特定错误 code 或journal事务status来判unknown；确定性输入错误即使code包含 recovery/incomplete仍blocked。若错误来源无法证明mutation已发出，不能凭字串升级成needs-reconciliation。
2. 回归配对：一个确定性错误 code `schema-recovery-invalid` / `sync.journal-incomplete-input`（不会调用mutation）→ blocked，修正输入后允许再一次；真实明确 unknown create/append/update结果→ needs-reconciliation；第三轮零同类mutation。审计的create-unknown pageId null必须清楚标为未绑定/人工查找，不声称可自动回查；没有pageId仍永不重建。
3. 复用现有queue-v4和cli测试，只跑queue-v4.test.js单进程一次，目标ESLint auto-runner/test 与含untracked diffcheck。前一轮 queue-v4/cli 已30/30，OCR coverage 0/27且ESLint没成功；本次小卡不重新派全OCR，父仅对新增/修改目标调用工具核代码。随后第三方audit需要OCR全覆盖后再结案。
4. 单独报告v4-B整卡剩余缺口：create/pageId无法确定后的人工reconciliation workflow、状态心跳/暂停等；不扩 scope，不称完整自动产品。

## limits

只改上述脚本路径；唯一writer，不改task/docs/包配置，不提交推送。mock only；无env/token/HTTP/真实AI/Notion/上传/发布。失败最多一次新假设定向修正只跑失败项。清理测试fixture，释放写权。
