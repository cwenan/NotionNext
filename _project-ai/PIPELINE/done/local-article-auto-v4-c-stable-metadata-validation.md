# v4-C1：校验有效摘要而不是拒绝空的原字段

- id: local-article-auto-v4-c-stable-metadata-validation
- type: development
- priority: current
- inputs: `D:/Coding/Notion_blog-article-auto-v4`，`article-auto-v4`，HEAD/base `ff31c9927f52f371a809c8f1f47b2443f4f3b55e`；上一 writer 明确释放。依赖 `local-article-auto-v4-c-metadata-audit-fixes.md` 的冻结验收，不改标准。
- goal: 让合法空摘要完成本地准备和 mock 发布，保留非法类型与空正文阻断；恢复正文首段摘录行为。
- deliverables: 仅 `scripts/publish-articles/lib/auto-prepare.js`、`lib/auto-metadata.js` 与相应 `__tests__/auto-prepare.test.js` 新增回归；不改现有断言、queue/runner/CLI 或仓库配置。未跟踪文件不得清空；先读，再用精确局部 edit。

## 证据与方法

父已用指定 Jest 串行跑 `auto-prepare.test.js queue-v4.test.js`：65 passed / 4 failed。缺失元数据两轮、缓存合法对照、重准备及队列假发布失败；先前 slug 重复后缀、括号图片链接测试已通过，不重做模块。父用合法手填标签、`slug:''`、`summary:''`、纯中文标题及普通正文做两轮最小探针：`blocked/metadata-unavailable`，唯一诊断 `metadata.summary-invalid`。`auto-prepare.js` 约 999 行直接拒绝空原摘要，与 `resolveMetadata` 补空值契约冲突。**改变验证位置与判据，不更改 fixture 规避故障。** 对现有摘录纯函数用两个正文段落做定点探针，确认不会拼上后段、图片说明。模拟发布已有精确 `正文第一段。` 断言，不得弱化。

## 冻结验收（模型可验）

1. 缺失/空白字符串按现有约定可生成；非法非字符串（如数组）阻断；合法手填摘要逐字保留。空白正文独立阻断，手填摘要不应一概拒绝合法图文或代码文章。两轮快照和同一副本绑定保持，正文及文件不写。
2. 摘录按段落而非整篇扁平拼接；以首段可读正文为摘要，结构过滤及括号链接已有覆盖不能退化。若输出语义改变，升级摘要算法版本；slug 算法不要再变。补首段与后续图注，以及封闭空摘要/非法类型两侧回归；保留已有 cache/e2e 测试原断言。
3. 每条 shell 显式指定隔离 workdir，读卡一律绝对路径。用 `NODE_PATH='D:/Coding/Notion_blog-linear-docs-v1/node_modules' node 'D:/Coding/Notion_blog-linear-docs-v1/node_modules/jest/bin/jest.js' scripts/publish-articles/__tests__/auto-prepare.test.js scripts/publish-articles/__tests__/queue-v4.test.js --runInBand --reporters=default` 修后执行一次。目标 ESLint 用同目录 `eslint/bin/eslint.js`；未跟踪文件用 `git diff --no-index --check /dev/null <file>` 或等效只读检查，勿暂存。

## limits / blocked_format

仅本地 fixture/mock；不联网、不读真稿件、真实配置或凭据，不接真实 AI/Notion，不发布；不扫目录、不跑全量/build、不提交推送。失败只报精确断言与剩余断点，不靠放宽测试。实际提交链、命令与数字、未解决/临时资源清理及明确释放写权，三行回报。通过后由独立 auditor 按 OCR delegation 复验；真实文章质量及发布确认留到获授权后。
