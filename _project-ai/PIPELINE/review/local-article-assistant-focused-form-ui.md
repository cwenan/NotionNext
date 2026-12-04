# Task: 将已批准单篇表单原型接入文章助手页面

> 执行范围纠正（2026-12-01）：按产品约定第 18、43–44 行，正文可直接编辑/粘贴，不要求先落盘或配置待发布目录；目录与 document CAS 只作为“已打开单篇 article.md 后”的可选写盘动作，不能成为编辑、离线预填或检查字段的前置门槛。主页面在 root 未配置时仍保持本地草稿状态、字段检查与离线 draft 预填可用；发布按钮按 Notion 未配置/未授权禁用。代码改动仍限定在原定文件范围内。

```yaml
id: local-article-assistant-focused-form-ui
type: development
goal: 将用户已批准的单篇发布表单 v0 结构接入正式文章助手，突出正文与少量字段，不延续旧队列UI
priority: approved-ui-integration
authorization:
  source: 用户明确批准隔离原型“同意，就这样”；产品约定记录单篇流程及上方紧凑表单/下方正文布局
  decision: 按冻结原型实现用户可见布局与安全本地编辑，不触发 live AI/Notion
inputs:
  - _project-ai/DELIVERABLES/local-article-assistant-product.md
  - _project-ai/PIPELINE/done/local-article-assistant-publish-flow-conventions.md
  - _project-ai/PIPELINE/done/local-article-assistant-layout-update.md
  - C:/Users/Always/AppData/Local/Temp/opencode/article-assistant-form-v0/index.html （仅冻结UI参考，不复制不作为实现代码）
  - pages/api/article-assistant/document.js, lib/article-assistant/metadata-draft.js
  - 用户指定的 D:/Coding/markdown_editor 保存/冲突机制已定位证据
deliverables:
  - pages/article-assistant.js
  - styles/article-assistant.module.css
  - 必要的局部组件/测试（先限制在 components/article-assistant 和对应 test paths）
acceptance:
  - 模型可验：正式页面用单篇发布表单替代旧队列主工作台；桌面与手机均为上方紧凑字段、下方宽大正文编辑区；无队列筛选/统计卡/装饰功能
  - 模型可验：正文可直接编辑/粘贴；用户编辑表单值可保留、字段来源可辨；仅显式保存写本机文章（若接入现有文档API，必须基于GET的hash并明确本地目录配置依赖，冲突保留输入，不自动覆盖）
  - 模型可验：已有的离线 metadata draft 可用于确定性预填/审核，不得冒称 AI 语义生成；AI未配置则明确显示未连接并禁用真实AI调用
  - 模型可验：真实Notion发布未配置/未授权则发布禁用，显示直白的缺失项；不执行mock/真实写入，不生成“已发布”结果
  - 模型可验：隐藏高级映射和内部队列技术细节，表面保留原型范围内有限字段；不伪称 Notion schema 已核验
  - 模型可验：相关单套页面/API/metadata测试通过，ESLint/格式检查通过；只跑点名相关测试 --runInBand，不跑全量/构建
  - 必须人验：页面操作是否符合写作习惯（用户体验判断，交付时只列此项）
limits:
  - 仅改 pages/article-assistant.js、styles/article-assistant.module.css、必要的 article-assistant 组件与测试；不改其他API、Notion/AI配置实现或凭据路径
  - 不接live AI/Notion、不读写真实文章外的远端数据、不调用真实发布；不提交/推送
  - 默认速度型 executor；若测试失败按证据最多一次定向修正，仍失败则升级
blocked_format:
  reason: 记录具体依赖或验收失败
  required_input: 仅列真实缺失的供应商/目标库/授权等输入
  retry_scope: 本任务UI文件与点名的相关验证
```
