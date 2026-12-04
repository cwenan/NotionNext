# Blocked: 真实 Notion 写入授权与目标配置

```yaml
id: local-article-assistant-live-publish-config
type: integration
status: blocked
goal: 在用户显式发布后，只把用户确认的正文与字段写入已配置的目标 Notion 库；Notion 确认写入即成功，可返回真实 Notion 页面链接
scope_basis:
  decided_by: 用户（本轮）
  meaning: 推送到 Notion 之后就结束，不需要程序或人工再去核验
  not_in_scope:
    - 不访问、抓取、核验公开站点
    - 不加发布后核验或人验步骤
    - 不设「已写入 Notion、发布待确认」类公开站点中间状态
  write_content: 只推送用户确认过的正文与字段，不代补、不改写未确认内容
  unknown_result: 写入结果未知时不报成功、不自动重试，提示结果待确认并给人工核对入口
blocked_by:
  - Notion 官方授权方式未提供（OAuth 或用户明确配置的本机安全凭据路径）
  - 目标 Notion database/data source/page 未指定且 schema/选项未做真实只读预检
required_human_authorization:
  - 使用真实 Notion 账号/集成
  - 真实写入用户确认的正文与字段
gates_retained:
  - Notion 授权与目标库配置（唯一保留的推送门；目标库未确认、schema 不匹配或凭据缺失时发布入口不可用）
  - AI 授权独立，不是推送 Notion 的前提；每篇文章发布前仍由用户显式点击 = 本次写入授权
safe_progress_while_blocked:
  - 完成正式单篇表单 UI 与本地编辑/CAS接线
  - server-side AI provider adapter/config validation 接口及其离线 fixture 与缺配置状态（不存真实 secret、不发请求）；AI 只是填表能力，不作为推送前提
  - Notion 官方 client 适配 fixture 与只读 schema/preflight 离线验证，复用既有 live hard gates
  - 用离线 fixtures 测试字段校验和状态机，不生成假成功
  - 未配置/未获授权时发布入口保持禁用；只推送用户确认内容，写入未知报待确认且不自动重试
  - 上述安全能力已拆分为 review 卡：PIPELINE/review/local-article-assistant-live-integration.md
resume_at: 用户提供 Notion 授权与目标库后，从只读 schema 预检开始；预检通过后再实现一次真实端到端写入
superseded:
  - 旧口径「Notion 写入成功后继续核验公开页面、确认后才算已发布」及「必须人验公开页结果」——已按用户本轮口径废止
  - 公开页核验支线（review/local-article-assistant-public-page-http-transport、ready/local-article-assistant-public-ip-global-range-filter）不再执行、不阻塞本卡；卡片原位保留历史结果，不移动不删除
removed_blockers:
  - 站点公开发布条件与部署刷新/公开页核验接口未确认 —— 新口径下整个公开页核验不属于本流程，不再是阻塞
  - AI 服务地址/模型/密钥/外传授权 —— 移出本卡阻塞，归到 AI 填表能力自身（AI 授权独立，不是推送前提）
```
