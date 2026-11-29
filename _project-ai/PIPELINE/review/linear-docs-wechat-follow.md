# Task: Linear Docs 公众号关注卡片

```yaml
id: linear-docs-wechat-follow
type: theme-ui-extension
goal: 在已验收 Linear Docs 主题侧栏增加真实公众号关注入口，并准备用户授权的推送和部署预览。
priority: high
inputs:
  - 用户 2026-11-29 确认当前文章页视觉通过验收。
  - 用户提供公众号观棋marketing二维码，430px和258px两个JPEG文件。
  - 用户确认做完后推送部署供查看，并明确将 linear-docs 设为默认主题。
  - 用户明确：本项目为其个人 fork；不向上游原仓库推送/提 PR；不创建新分支；允许推送本地现有 `linear-docs-theme-v1` 到个人 fork。
  - themes/linear-docs/components/Sidebar.js
  - themes/linear-docs/style.js
deliverables:
  - themes/linear-docs/components/WechatFollow.js
  - themes/linear-docs/components/Sidebar.js
  - themes/linear-docs/style.js
  - public/images/wechat/guanqi-marketing.jpg
  - _project-ai/REVIEWS/linear-docs-wechat-follow-review.md
acceptance:
  - '模型可验 M1: 卡片位于侧栏滚动导航分组之后、底部快捷链接之前；不改变已冻结正文/目录，并将 linear-docs 设为仓库默认主题（保留 NEXT_PUBLIC_THEME 显式覆盖）。'
  - '模型可验 M2: 使用用户430px二维码原图，复制后SHA256一致；图片保留白边、alt和固有尺寸，无外部请求、不接入解锁/登录/支付/统计。'
  - '模型可验 M3: 显示关注公众号、观棋marketing、微信扫码关注/长按识别提示；点击图片可查看本地原图。基础键盘可访问且有焦点样式。'
  - '模型可验 M4: 沿用主题token，卡片不挤占导航可用性；桌面与移动抽屉可滚动访问，定向lint及相关检查通过。'
  - '模型可验 M5: 仅推送明确范围至用户个人 fork 的现有分支并部署 Vercel Preview，提供远端 SHA/部署 URL/页面及二维码资产 HTTP 状态；不推上游原仓库、不建新分支、不合并 main。'
  - '必须人验 H1（判断）: 部署页面中卡片位置、大小和实际微信扫码关注体验；用户已提供二维码并授权公开展示和推送部署。'
limits:
  max_turns: 5
  max_retries: 1
  max_duration_minutes: 60
  max_cost_yuan: 0
blocked_format:
  reason:
  required_input:
  retry_scope:
```

## 人验与历史状态

当前主题的主观视觉验收已获用户确认；本记录不把尚未通过的 build、共享加载器边界覆盖和文章窄屏横向溢出自动结案。公众号卡片属于扩展，不重新设计整页。执行者不推送/部署；规划方核对远端目标及规则后操作。

## Result

```yaml
status: review
task_id: linear-docs-wechat-follow
blocked: none
delivered:
  - themes/linear-docs/components/WechatFollow.js (new)
  - themes/linear-docs/components/Sidebar.js
  - themes/linear-docs/style.js
  - public/images/wechat/guanqi-marketing.jpg (byte-identical 430px original)
review_record: _project-ai/REVIEWS/linear-docs-wechat-follow-review.md
notes: >
  M1-M4 implemented and checked locally: targeted ESLint exit 0 with 0 errors
  (2 no-img-element warnings), navData.test.js 25/25 in one Jest process. The
  card sits in the rail scroll body after all nav groups and before the pinned
  footer links. M5 (commit/push/deployment preview) is planner-owned and was not
  performed; H1 visual/scan judgement remains for the user after deployment.
```
