# v4-C1 metadata module 定点重试

- id: local-article-auto-v4-c-metadata-module-retry
- type: development
- priority: current
- base: ff31c9927f52f371a809c8f1f47b2443f4f3b55e
- inputs: module在上轮被清空后由executor-accuracy按 `_project-ai/PIPELINE/ready/local-article-auto-v4-c-metadata-rebuild.md` 重建；writer已释放。该次真实 Jest 1 suite / 55 tests：50 pass、5 fail，失败类别 slug digest重复、括号图片链接解析、缓存准备等；完整failure trace未报告，不能盲猜。
- goal: 先取得确切5项失败断言与最小根因，再修唯一 metadata module 使指定 `auto-prepare.test.js` 全绿。
- deliverables: 仅 `scripts/publish-articles/lib/auto-metadata.js`。其它四个审计反例 module 相关逻辑和测试仍待后续任务；不可顺便改文件。README/task card不改。

## 验收

1. 在准确worktree `D:/Coding/Notion_blog-article-auto-v4`、branch `article-auto-v4`、HEAD/base `ff31c9927f52f371a809c8f1f47b2443f4f3b55e` 开始。先确认目标文件非空，并检查导出和测试当前版本。
2. 第一步可重跑一次 auto-prepare.test.js（仅一次、单进程）记录完整所有失败标题/行号/expected/received；只根据其证据作最小算法修复。不得改期望、清空/删除、或编辑卡外文件。测试重跑成功则本卡修复结束；若修后另有剩余测试失败，不允许第二次无证据重跑，准确回报阻塞。
3. ESLint 用绝对存在路径 `NODE_PATH=D:/Coding/Notion_blog-linear-docs-v1/node_modules node D:/Coding/Notion_blog-linear-docs-v1/node_modules/eslint/bin/eslint.js scripts/publish-articles/lib/auto-metadata.js`。whitespace用只读检查，不git add。
4. 不执行全量/build/scan；仅fixture/mock，不联网、env/token、真实AI/Notion/文章、不commit/push。确认并报告fixture清理和写入权释放。

blocked格式：实测命令和完整断言 / 环境或代码根因 / 所需恢复动作。