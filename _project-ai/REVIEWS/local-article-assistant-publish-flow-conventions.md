# Review: local-article-assistant-publish-flow-conventions

```yaml
task_id: local-article-assistant-publish-flow-conventions
status: accepted
deliverables:
  - _project-ai/DELIVERABLES/local-article-assistant-product.md
checks:
  - rule: 单篇工作流程明确以公开自动发布为业务目标
    result: 文档第 7–24 行说明编辑/粘贴、AI 填表、人工检查、一次发布、Notion 写入、现有站点发布条件及结果确认。
  - rule: 一次点击触发发布，不要求用户到 Notion 继续操作
    result: 第 21 行明示；没有把仅同步或草稿当作产品终点。
  - rule: 只有公开页面确认后才报已发布
    result: 第 22、56–61 行区分写入成功、公开确认和不确定结果。
  - rule: AI/Notion 配置、可编辑字段、结果模块与简洁 UI 均体现
    result: 第 26–69 行覆盖，且不擅自冻结供应商、目标库或字段映射。
  - rule: 作废旧队列 v0 并保留真实实现边界
    result: 第 71–86 行明确旧功能状态、尚未接通部分及旧 v0 作废。
  - rule: 不产生真实外部副作用
    result: 仅文档改动；未调用真实 AI、Notion 或发布流程。
failed_rules: []
retry_scope: []
notes:
  - 纯文档约定由规划会话直接复核，不派独立代码审计；无需人验。
  - 产品文档与任务卡均为 untracked 工作区文件；HEAD 仍为基准 ff31c9927f52f371a809c8f1f47b2443f4f3b55e，无新增提交。未运行测试或构建。
```
