# Task: 增加本地字段草稿 API

```yaml
id: local-article-assistant-draft-api
type: development
goal: 将未保存的正文/表单值送入现有纯函数生成可审核字段草稿与校验，不落盘不冒充AI
priority: unblock-ui-form-integration
authorization:
  source: 用户已批准前后端成品目标；产品约定要求单篇正文→字段→发布
  decision: 仅实现离线确定性 metadata draft API，不发送文本到远端
inputs:
  - _project-ai/DELIVERABLES/local-article-assistant-product.md
  - lib/article-assistant/metadata-draft.js
  - lib/article-assistant/http.js
  - 项目内 API 单测约定 __tests__/pages/api/article-assistant.test.js
deliverables:
  - pages/api/article-assistant/draft.js
  - __tests__/pages/api/article-assistant-draft.test.js
acceptance:
  - 模型可验：POST 同源/loopback guarded JSON `{body,fields,options?}`，严格 schema 和 byte limits，响应调用 buildMetadataDraft 并标明 source=offline_deterministic，不写文件/配置/磁盘缓存，不读环境变量，不外联
  - 模型可验：保留手填字段优先，响应 readiness 永不宣称 schema verified/readyToSubmit/remote state已知；options 仅允许既有 URL preview options，不把客户端 options 当可信 URL 发布验证
  - 模型可验：尺寸、缺字段、畸形JSON/schema、跨源/非loopback按已有安全约束拒绝；不在日志输出正文/字段
  - 模型可验：新增单套 Jest --runInBand + lint/格式检查通过
  - 必须人验：无；纯离线可复现行为
limits:
  - 只改指定API和新测试；与正式UI writer文件不重叠；不改http共享逻辑/metadata核心算法/AI或Notion配置
  - 禁止联网/外部请求/真实稿/凭据/文件写入/发布，不提交、不跑全量或构建
blocked_format:
  reason: 记录实际权限/契约阻塞
  required_input: 仅必要的业务事实
  retry_scope: draft handler及目标测试
```

## Result

```yaml
status: review
task_id: local-article-assistant-draft-api
deliverables:
  - pages/api/article-assistant/draft.js
  - __tests__/pages/api/article-assistant-draft.test.js
verification:
  - 'API 专套：13/13 通过。'
  - '合并四套（本 API 套 + 既有 article-assistant API/相关套）：32/32 通过；通过前含有一次格式化 race 修正，修正后重跑为 32/32。'
  - '目标 JS ESLint：通过（仅保留既有 React missing 相关 warning，无 error）。'
  - 'Prettier --check：通过。'
  - 'git diff --check：通过。'
  - '未 commit / 未 live / 未跑全量 / 未 build。'
  - '独立审计：未完成，等待独立 OCR 审查；本卡状态据此保持 review，不代表已审计通过。'
blocked: none（无权限或契约阻塞；仅审计待独立 OCR 完成）
checks:
  - 'POST 同源/loopback guarded JSON、严格 schema/byte limits、调用 buildMetadataDraft 并标 source=offline_deterministic：经 13/13 专套覆盖。'
  - '手填字段优先、readiness 不宣称 schema verified/readyToSubmit/remote：经专套覆盖。'
  - '尺寸/缺字段/畸形 JSON/跨源/非 loopback 拒绝、日志不输出正文：经专套覆盖。'
  - '不落盘/不读环境变量/不外联：实现为纯离线确定性调用，未触碰磁盘或远端。'
```

