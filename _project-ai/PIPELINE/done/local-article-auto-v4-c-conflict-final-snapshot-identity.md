# C1 最终冲突复扫的稿件身份绑定

- id: local-article-auto-v4-c-conflict-final-snapshot-identity
- type: development
- priority: current
- goal: 最终冲突判断须将本轮拟写入的 sourceId/slug 与最终复扫同目录实际 sourceId/slug身份绑定；目录身份改变时撤销本轮ready缓存，不能只报告blocked却留下旧ID ready entry。
- inputs: 冲突重扫retry2 writer已释放，83测试与lint报告通过。独立 OCR 28/28发现中风险源码路径：`auto-prepare.js` preparedSlugs存入场 id→slug；最终cache删除按报告旧id、另以当前 source.frontmatter.id删除；如果tagger等待期间 A id/slug改了，B新稿占用A旧拟写slug，A按preparedSlug被标冲突而两处删除键都错过本轮新旧cache之一，可能把不可安全复用的ready条目写回。审计因next/jest和eslint插件未完成，父应使用已验证兄弟依赖绝对bin路径补环境验证。目标 worktree `D:/Coding/Notion_blog-article-auto-v4`，branch `article-auto-v4`，base/HEAD ff31c9927f52f371a809c8f1f47b2443f4f3b55e；每条命令显式该workdir。
- deliverables: 仅 `scripts/publish-articles/lib/auto-prepare.js`、`scripts/publish-articles/__tests__/auto-prepare.test.js`。先读C冲突复扫旧卡、此卡；唯一writer。不得动其他未跟踪/旧文件。

## 冻结验收（模型可验）

1. prepared identity保留 `{initialSourceId,dir,preparedSlug}`。最终复扫同一受信任root并读同目录文章，若当前ID不等于入场ID，或当下slug不同于本轮prepared slug，则撤销该入场id的readyCacheEntries并从preparedArticles移除；报告只对事实可证明的冲突用duplicate-slug，否则用snapshot changed/review类阻断，不能指称虚假冲突。已处理过的其他state/cache不删。
2. 冲突双方及动态新增冲突只删除/抑制本轮 `readyCacheEntries`，不能delete `nextCache.articles` 内的历史已绑定记录（依前审计契约）；新增conflictOnly不跑tagger/cache。
3. 新的时序回归：A tagger await期间将同目录frontmatter id和slug换成 id-a2/new-slug，同时新增 B id-b使用A的入场旧slug；断言 A旧ID无本轮ready缓存/无prepared，A报告阻断原因为snapshot变更（或按有效最终身份冲突的准确状态），B冲突证据且tagger一次。另控制无B情形：目录id/slug变化时不得发布入场prepared、下一轮不得由误绑旧cache判unchanged。且普通历史已ready缓存不受冲突扫荡删除；使用独立root且两个历史ID验证。
4. 还原结果：旧suite基础80、冲突修复suite83类用例保持；报告结构化，不泄漏正文。明确身份冲突时queue consumer没有prepared item可以写。

## 验证 / 限制

使用工作区外已有依赖 `D:/Coding/Notion_blog-linear-docs-v1/node_modules/jest/bin/jest.js` 及 eslint直接路径，设 NODE_PATH，不尝试npx/node_modules/.bin；运行 `auto-prepare.test.js queue-v4.test.js --runInBand --reporters=default` 一次单进程。先处理仅一条新时序用例/最小代码，其余测试不可因其他改动跑两遍。目标ESLint、含untracked whitespace。若测试/ESLint环境报错，提供精确输出，不搞依赖安装。no 全量/build/搜索扫描/服务/网络/真实AI或Notion/commit/push。fixture cleanup。三行报告实际路径/证据、命令数字、剩余/释放。
