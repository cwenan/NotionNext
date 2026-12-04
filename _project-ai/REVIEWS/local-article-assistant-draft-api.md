# Review: local-article-assistant-draft-api

```yaml
task_id: local-article-assistant-draft-api
status: review
deliverables:
  - pages/api/article-assistant/draft.js
  - __tests__/pages/api/article-assistant-draft.test.js
checks:
  - rule: POST 同源/loopback guarded、严格 schema 与 byte limits，响应调用 buildMetadataDraft 并标明 source=offline_deterministic
    result: API 专套 13/13 覆盖该行为；不落盘、不读环境变量、不外联。
  - rule: 手填字段优先，readiness 不宣称 schema verified/readyToSubmit/remote state 已知，options 仅限既有 URL preview
    result: 专套覆盖该行为；未把客户端 options 当可信 URL 验证。
  - rule: 尺寸/缺字段/畸形 JSON/schema、跨源/非 loopback 按既有安全约束拒绝，日志不输出正文/字段
    result: 专套覆盖拒绝路径与日志约束。
  - rule: 合并相关套与静态检查
    result: 合并四套 32/32（格式化 race 修正后重跑）；目标 JS ESLint 通过（仅既有 React missing warning）；Prettier --check 通过；git diff --check 通过。
  - 必须人验：无；纯离线可复现行为
    result: 无人工判断项。
failed_rules: []
retry_scope: []
notes:
  - 独立 OCR 审计尚未完成，等待独立 OCR 审查；status 保持 review，不代表审计已通过。
  - 未 commit、未 live、未跑全量、未 build。
  - 本文件按 WORKFLOW.md 与既有 REVIEWS 模板简短记录，只改项目卡，不触碰源码/测试，不提交。
```
