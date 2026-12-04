# 验证 C1 审计发现：身份变更后是否留本轮失效 cache

- id: local-article-auto-v4-c-verify-identity-cache-finding
- type: development
- priority: current
- goal: 以最小内存/临时fixture探针验证独立审计称“tagger等待期间 A ID/slug改变，无B冲突时，nextCache会留下 id-a2 本轮ready缓存”的反例；成立才安排最小修复，否则准确关闭误报。
- inputs: 审计 28/28、本地只读指出 `readyCacheEntries` map key按入场 prepared id；最终 identity branch删除 initialSourceId与map key；审计者未运行探针。target worktree `D:/Coding/Notion_blog-article-auto-v4` branch `article-auto-v4` HEAD/base ff31c9927f52f371a809c8f1f47b2443f4f3b55e；唯一writer已释放。
- deliverables: 首先只读探针/新增最小测试；只有确凿复现后才允许改该指明的测试与 `lib/auto-prepare.js`。不得清缓存对象整个articles，不得删除历史键，不碰其他文件。

## 探针与验收

1. 最小 fixture先两次稳定含 `id-a/tags:[manual]/slug:old-slug/summary:manual` 文章至ready，并由测试记录当前历史 cache。随后重新run且提供能await tagger的另一候选，tagger等待时改原稿目录article frontmatter `id-a→id-a2`,`slug old→new`，tagger成功。无 B 冲突情形：预期当前 `report.articles` 对A阻断`identity changed`、无prepared；`nextCache.articles` 必须保留此前的历史`id-a` cache（如果是从已ready缓存开始），但不得出现本轮为`id-a2`生成的ready。若审计的说法是id-a2 entry，由清晰断言精确查看 status/id/preparedAt与开始前快照区分。
2. 对照带 B 占用旧slug，再观测冲突分支。区分“历史id-a ready保留”与“当次新增entry”。不得把预先从用户cache来的历史项算成本轮新entry。串行隔离多个测试临时root。
3. 用指定目标测试单文件一次单进程，带上完整失败/通过输出。无需改变实现来做验证。如果最小测试证明报告 / 临时文件状态有问题，只提交回报证据，不在本次卡改代码；规划收回后再安排新的安全最小修复。

## limits

准确workdir绝对指定。只改 `__tests__/auto-prepare.test.js`（若确认add regression），初步只读时可先node内存简探针但不能扫盘。Jest使用既存 sibling node_modules 绝对路径并NODE_PATH。无eslint必跑除有test edit时；whitespace只读不暂存。无全量/build/server/后台扫描/网络/真实稿件、凭据/AI/Notion/commit。最后清理fixture，释放writer；3行报告：关键键before/after及根因、命令数字、结论和释放。
