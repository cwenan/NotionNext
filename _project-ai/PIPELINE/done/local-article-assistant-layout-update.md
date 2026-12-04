# Task: 更新单篇发布表单上下布局

```yaml
id: local-article-assistant-layout-update
type: documentation
status: done
goal: 将用户确认的紧凑表单在上、Markdown 正文在下写入已确认的单篇公开自动发布产品约定
priority: unblock-form-preview
authorization:
  source: 用户 2026-12-01 对话明确决定
  decision: 上方紧凑表单，下方正文；表单占较小空间，正文获得主要编辑区域
inputs:
  - _project-ai/DELIVERABLES/local-article-assistant-product.md
  - _project-ai/PIPELINE/blocked/local-article-assistant-layout-decision.md
deliverables:
  - 更新产品约定界面段落
  - 移动已由用户决定的 layout-decision 清单至 done，保留决策记录
  - 本任务卡进入 review 并附交付结果
acceptance:
  - 模型可验：桌面结构明确为上方紧凑 AI 填表、下方正文编辑
  - 模型可验：保留一次发布到公开自动发布、结果规则不变
  - 模型可验：窄屏规则简洁可用，不增加未确认的多栏/队列主流程
  - 模型可验：记录 layout decision 已由用户确定；真实 AI/Notion/发布仍未接通
  - 必须人验：无
limits:
  - 只改产品约定的界面段落、layout-decision 状态/清单与本卡；不改代码、不扩验收范围、不另立任务
  - 不联网、不访问凭据、不触发真实 AI/Notion/发布，不提交/推送，不跑测试/构建
blocked_format:
  reason: 与用户最新决定或已有主流程冲突
  required_input: 只列缺失业务输入
  retry_scope: 布局文档段落与对应待决清单
```

## 交付结果

- `_project-ai/DELIVERABLES/local-article-assistant-product.md`：
  - 第 67 行“界面（简洁重设计）”布局条目改为：单篇流程，上方紧凑字段表单占较小空间，下方正文主编辑区占主要空间；明确字段与正文不左右并排，窄屏维持上下同序，字段检查入口不因窄屏消失。
  - 第 68 行按用户补充产品原则新增条目：默认只呈现必要、有限字段，复杂度由工具承担；AI 供应商/API 参数、Notion 属性映射/schema、发布预检放入配置/高级细节，平时不打扰；仅缺失或校验错误时就地给出可操作说明；不因技术复杂度新增用户字段，不让用户处理内部队列状态。
  - 未改“一次显式发布→Notion 写入并完成站点发布条件→结果”的目标、setup/结果规则与“未接通”边界；文档仍写明真实 AI/Notion/发布未接通。
- `_project-ai/PIPELINE/blocked/local-article-assistant-layout-decision.md` → `_project-ai/PIPELINE/done/local-article-assistant-layout-decision.md`：status 改 done，记录用户 2026-12-01 的选择（上方紧凑表单、下方正文、非左右并排）与关闭原因（原仅阻塞会固化桌面结构的 v0，现结构已定）。
- 本卡 ready→running→review，附结果。
- 验证：仅文档编辑；`grep -n` 核对第 67/68 行与“单次发布”“未接通”段落保留，未跑测试/构建（无代码变更）。
- 未改代码/UI、未扩验收范围、未联网/凭据/live、未提交；无临时进程或资源需清理。
