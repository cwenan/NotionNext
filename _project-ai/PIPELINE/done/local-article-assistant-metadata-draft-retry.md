# Task: 修正离线字段草稿的标题和预计链接边界

```yaml
id: local-article-assistant-metadata-draft-retry
type: development
goal: 修复独立审计复现的标题围栏误判与纯空白 registeredSlug 误解析
priority: blocking-metadata-integration
inputs:
  - _project-ai/DELIVERABLES/local-article-assistant-product.md（字段优先级、本地边界）
  - 审计发现：Tab 缩进或带反引号 info 的无效围栏吞掉真实 H1；空白 registeredSlug 绕过缺 slug 防护
  - article-auto-v4, base ff31c9927f52f371a809c8f1f47b2443f4f3b55e
deliverables:
  - lib/article-assistant/metadata-draft.js
  - __tests__/lib/article-assistant/metadata-draft.test.js
acceptance:
  - 模型可验：不会把 Tab 缩进或带反引号 info 的无效反引号围栏当作开围栏；合法反引号与波浪线围栏内的 H1 仍被忽略
  - 模型可验：只有纯空白 registeredSlug 且无草稿 slug 时，预计链接 unresolved，URL 与路径为 null；合法登记值沿用既有规则
  - 模型可验：原文不变，手填优先，远端未验证且不可提交，相关 Jest 单套通过并独立复核边界
  - 必须人验：无
limits:
  - 只改交付清单内的源码和测试；按项目流程更新本卡状态，不改验收标准
  - 不接 UI、不提交、不使用真实稿、无凭据和外部请求；不跑全量或构建
blocked_format:
  reason: 记录具体失败证据
  required_input: 仅实际缺失的权限或依赖
  retry_scope: 两处复现边界及对应测试
```

## 交付结果

- 状态：review。只改 `lib/article-assistant/metadata-draft.js` 与 `__tests__/lib/article-assistant/metadata-draft.test.js`，验收标准未改。
- 围栏：开围栏限定最多 3 个空格缩进（Tab 计 4 列，不算开围栏）；反引号围栏的 info 含反引号时按普通文本处理。合法反引号围栏（含 1-3 空格缩进）与波浪线围栏（info 允许反引号）内的 H1 仍被忽略。
- registeredSlug：纯空白登记值视为缺失；无草稿 slug 时 status unresolved、URL 与 path 为 null 并提示缺少 slug；有草稿 slug 时仍按草稿 slug 推算，不写“已登记”。非空白登记值沿用既有规则。
- 测试单进程一次：`NODE_PATH='D:/Coding/Notion_blog-linear-docs-v1/node_modules' node 'D:/Coding/Notion_blog-linear-docs-v1/node_modules/jest/bin/jest.js' --runInBand --reporters=default --runTestsByPath __tests__/lib/article-assistant/metadata-draft.test.js` → 1 suite / 21 tests passed，0 snapshots；未遇到缓存 mkdir 权限失败。
- 清理与边界：未新建临时目录、服务或计划任务；`test-results/` 为既有 gitignored 产物，本次未改写。未提交、未切分支、未跑全量/构建/联网/真实数据。
- 缺口：`scripts/publish-articles/lib/auto-metadata.js` 的摘要围栏正则仍用 `\s{0,3}`，属兄弟模块，本卡未改；围栏与空白登记边界待独立复核。

