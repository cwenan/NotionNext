# Task: 按用户最新纠正重写本地文章助手主流程约定

```yaml
id: local-article-assistant-publish-flow-conventions
type: documentation
status: review
goal: 将产品主流程改为单篇“编辑/粘贴正文 → AI 语义自动填表 → 用户检查/修改 → 点一次发布 → 程序写入 Notion 并完成站点发布条件 → 结果”，业务目的为公开自动发布，并作废旧队列 v0 主流程
priority: unblock-single-article-publish-design
inputs:
  - _project-ai/DELIVERABLES/local-article-assistant-product.md（旧稿）
  - 用户 2026-12-01 纠正：主流程为编辑/粘贴正文→AI 语义自动填表→用户检查/修改→提交 Notion→结果；明确 AI 配置、Notion 配置、可编辑字段、提交结果、简洁 UI；旧队列 v0 作废，队列/筛选/演示不做主流程，不要求 YAML 或先落盘
  - 用户 2026-12-01 澄清：调试并接通后写入 Notion 的业务目的就是公开自动发布，不在草稿或仅同步即停止；一次点击后程序写 Notion 并完成现有站点发布条件，不要求用户再到 Notion 操作；只有公开页面确认后才报已发布，未确认给真实状态；不擅定库配置或站点实现，不触发实际发布
  - 仓库现状：lib/article-assistant/、pages/api/article-assistant/、pages/article-assistant.js、components/article-assistant/ 与既有 review 证据
deliverables:
  - _project-ai/DELIVERABLES/local-article-assistant-product.md
  - _project-ai/PIPELINE/review/local-article-assistant-publish-flow-conventions.md（本卡）
acceptance:
  - 模型可验：主流程五段齐全且顺序为用户输入→AI 填表→用户检查→一次发布→结果，业务目的明确为公开自动发布
  - 模型可验：分别写明 AI 配置、Notion 配置、可编辑表单字段、发布结果状态、简洁 UI 重设计
  - 模型可验：明确一次点击后程序写入目标 Notion 并完成现有站点发布条件，不要求用户再到 Notion 操作
  - 模型可验：结果只以公开页面确认报“已发布”，未确认时给真实中间状态；不把 Notion 写入成功或预计 URL 当已发布
  - 模型可验：旧队列 v0 标记作废，队列/筛选/演示不再作为主流程，不要求 YAML/front matter 或先落盘
  - 模型可验：既有底层能力与未接通状态如实保留，不宣称 AI/Notion/发布已实现
  - 模型可验：不预定 AI 供应商、表单字段映射、目标库配置或站点实现细节，不触发实际发布
  - 必须人验：无（本次仅文档变更）
limits:
  - 只改 _project-ai/DELIVERABLES/local-article-assistant-product.md 与本源任务卡，不另立文档
  - 不改 TASK_BOARD.md、REPORTS.md、代码、测试或配置
  - 不联网、不访问凭据、不触发真实 AI/Notion/发布副作用、不提交、不跑测试/构建
blocked_format:
  reason: 与用户确认或项目规则冲突时报告
  required_input: 只列具体缺失的业务事实或授权
  retry_scope: 产品约定中与主流程、配置、结果状态和 UI 直接相关的段落
```

## 交付结果

- `_project-ai/DELIVERABLES/local-article-assistant-product.md`：
  - 主流程改为“编辑/粘贴正文 → AI 语义自动填表 → 用户检查/修改 → 点一次发布 → 程序写入 Notion 并完成站点发布条件 → 结果”；写入 Notion 的业务目的明确为公开自动发布，不停在草稿或仅同步，不要求用户再到 Notion 操作。
  - 新增/改写 AI 配置、Notion 配置、可编辑表单字段、发布与结果状态、简洁 UI 重设计；结果只在公开页面确认后报“已发布”，未确认显示真实中间状态。
  - 旧队列 v0、队列/筛选/演示预览、YAML/front matter 与先落盘要求标记为作废或历史；既有页面/API/metadata draft/CAS 能力与未接通状态按仓库现状保留。
  - 用户澄清已落实：写入 Notion 即公开自动发布的业务目的；一次点击后程序写 Notion 并完成站点发布条件，不要求用户再到 Notion 操作；只有公开页面确认后才报“已发布”。
  - 不预定 AI 供应商、字段映射、目标库配置或站点发布实现，不触发实际发布。
- 未改代码、TASK_BOARD、REPORTS 或其他文档；未联网、未访问凭据、未触发副作用、未提交。
- 验证：`grep -n "策略未定\|不预设\|仅同步\|公开自动发布\|已写入 Notion 待公开确认\|不擅自设定\|不在本文决定"` 复核无“发布策略未定”残留且结果状态一致；解析本卡 YAML 得 10 个键、8 条 acceptance、3 条 limits；`git status --short -- <两个交付文件>` 仅显示这两项为未跟踪；对照 `lib/article-assistant/`、`pages/api/article-assistant/`、`pages/article-assistant.js` 核对“已存在/未接通”。未跑测试与构建（无代码变更）。
- 缺口：AI/Notion 配置与真实发布链仍未实现；目标库、站点发布条件与真实写入/发布授权待定。
