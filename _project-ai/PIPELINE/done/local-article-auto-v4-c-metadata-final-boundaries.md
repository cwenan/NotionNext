# C1 收尾：摘要结构边界与缓存副本校验

- id: local-article-auto-v4-c-metadata-final-boundaries
- type: development
- priority: current
- inputs: 同目录 `local-article-auto-v4-c-metadata-audit-fixes.md` 的原冻结验收 2、4；上一 writer 已释放；父用两套定向 Jest 实测 87/87，覆盖最终稿件身份变更与动态冲突。此卡收此前独立审计剩余 Medium；最终冲突复扫不再重构，统一交独立复审。目标 `D:/Coding/Notion_blog-article-auto-v4`，`article-auto-v4`，HEAD/base `ff31c9927f52f371a809c8f1f47b2443f4f3b55e`；每条工具明确此目录。
- goal: 让发布器已识别的非正文 Markdown 结构不会成为摘要，完整验证缓存投影并保持手填 tags 优先及历史兼容。
- deliverables: 仅 `scripts/publish-articles/lib/auto-metadata.js`、`lib/auto-prepare.js`、`__tests__/auto-prepare.test.js`、`README.md` 对应小节。优先局部 edit，禁止清空或覆盖不相干代码；不改 runner、state/journal、博客、共享 Markdown 解析器或任务卡。

## 模型可验

1. 摘录使用与 `lib/markdown.js` 已有发布结构一致的边界：独立缩进代码、分隔线不成为摘要；围栏内同类标记若带语言或其他非空后缀不能关闭围栏。以仅结构得到 null、结构后正常正文为对照；保持现有括号图片地址、Unicode、首段和实际 mock payload 断言。算法语义有变化时升级摘要版本，生成 slug 不变、不改稿。
2. `cachedMetadataIssue` 对缓存顶层/内部投影独立检查；存在冲突的 sources/hash/算法不得被另一份合法字段掩盖。生成值需验证当前算法及该字段的完整证明（slug 也检查 algo，摘要验证双份 hash）；缺证据停在复核，不重跑 tagger。对于历史人工值缺新元数据字段仍按原副本 hash、tags、cover、URL 核验命中，不把缺字段的历史人工值升级为不兼容；有冲突字段则停。
3. 重建副本使用当前可信快照手填 tags（经同一校验）而非任意缓存 tags。缓存替换手填标签并同步重算 hash 不得 `unchanged` 或让 blocked retry 产出篡改后的副本。保留正常生成标签的缓存命中与确定性阻断恢复。回归覆盖单改内部 sources/hash、生成 slug 算法变更、改手填标签和全部副本 hash、历史手填条目缺新增字段的 JSON round-trip。
4. README 与行为一致：本地队列的内部有效 front matter 包含生成摘要（没有正文、凭据或 AI 原始响应）；公开 JSON 无摘录或正文。不动已有空摘要生成、冲突保留历史、公开脱敏和共享 fake 发布测试。不写入真实文章。

## 验证、边界、阻塞

只用临时 fixture/mock，串行一次 `NODE_PATH='D:/Coding/Notion_blog-linear-docs-v1/node_modules' node 'D:/Coding/Notion_blog-linear-docs-v1/node_modules/jest/bin/jest.js' --runInBand --reporters=default --runTestsByPath scripts/publish-articles/__tests__/auto-prepare.test.js scripts/publish-articles/__tests__/queue-v4.test.js`；一次具体失败才允许定点修正、仅复验受影响文件。目标 ESLint（同目录 `eslint/bin/eslint.js` 与 NODE_PATH）、含未跟踪文件空白检查（不暂存）。无全量、构建、扫描、服务、真实文章/凭据/网络、提交推送。报命令、结果、未验项、清理和明确释放。阻塞提供精确证据→归属→恢复点。代码边界由独立 auditor 按 OCR delegation 复核；真实输出偏好和发布效果不在本卡。
