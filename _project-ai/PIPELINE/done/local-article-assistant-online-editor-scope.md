# Task: 更新本地文章助手在线编辑器范围约定

```yaml
id: local-article-assistant-online-editor-scope
type: documentation
status: review
goal: 将已获用户确认的本地网页 Markdown 编辑器纳入产品约定，并保持真实 Notion 仍关闭
priority: unblock-editor-preview-integration
inputs:
  - _project-ai/DELIVERABLES/local-article-assistant-product.md
  - 用户于 2026-12-01 明确确认网页编辑器范围及暖纸白/森林绿编辑审核布局
  - 已实现的本地 document CAS API 与 metadata draft 边界（以现状为准，不宣称已集成）
deliverables:
  - _project-ai/DELIVERABLES/local-article-assistant-product.md
  - 本任务状态移动到 PIPELINE/review 并附结果
acceptance:
  - 模型可验：更新“暂不做在线编辑器”冲突，明确本地网页 Markdown 编辑/审核台已纳入当前范围
  - 模型可验：记录已确认桌面/窄屏布局及显式保存/冲突保护的原则
  - 模型可验：真实 Notion、AI 服务和目标库仍未获授权/未接通；不能声称在线编辑器或发布链已经实现
  - 必须人验：无
limits:
  - 只改产品约定中与本目标直接相关的段落和本任务卡状态/结果，不改验收标准、不重写其他 roadmap
  - 不改代码、不接 UI、不联网、不访问凭据、不触发真实副作用、不提交
blocked_format:
  reason: 报告与现有用户确认或项目规则冲突
  required_input: 只列具体缺失业务事实/授权
  retry_scope: 产品约定中与网页编辑器范围直接相关的条目
```

## 交付结果

- `_project-ai/DELIVERABLES/local-article-assistant-product.md`：
  - 状态行补记 2026-12-01 用户确认编辑/审核台纳入当前范围。
  - 第 7 行删除“暂不做在线编辑器”冲突，改述为“可用自己的编辑器或面板内编辑”，并指向网页面板第 4 条；“暂不做”仅保留云端后台、桌面安装包、多用户权限、复杂排期。
  - “网页面板”新增第 4 条：暖纸白/森林绿视觉方向、队列+编辑预览+字段审核结构、桌面/窄屏显式切换、显式保存、冲突保留输入；并写明当前实现边界（document CAS 与 metadata draft 已存在、页面未接通，真实 AI/Notion/schema 未配置未授权）。
  - “当前非完成项”补记网页面板现有能力与编辑台未完成、schema 未接通。
- 未改代码、未接 UI、未联网、未访问凭据、未触发真实副作用、未提交；未改其他 roadmap 与“分批落地”条目。
- 验证：仅文档编辑，用 `git diff`/重读目标段落核对文字，未跑测试与构建（无代码变更）。
- 缺口：编辑/审核台页面端到端实现与真实 AI/Notion/schema 接通仍待后续任务与授权。
