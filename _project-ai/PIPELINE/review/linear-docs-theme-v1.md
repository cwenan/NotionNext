# Task: Implement the approved Linear Docs-inspired NotionNext theme

```yaml
id: linear-docs-theme-v1
type: new-notionnext-theme
goal: Integrate the user-approved visual baseline as a selectable NotionNext theme, using real site data and existing routes while preserving current defaults and shared SEO behavior.
priority: high
inputs:
  - _project-ai/REVIEWS/linear-docs-theme-visual-baseline.md
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
  - docs/user-guide/development/own-theme.md (theme directory/export contract only)
  - themes/next/index.js (layout patterns only)
  - themes/next/components/ArticleDetail.js (article rendering pattern only)
  - components/NotionPage.js (NotionRenderer integration only)
  - conf/layout-map.config.js (route-to-layout contract only)
  - components/SEO.js and pages/_app.js (preserve global metadata, structured data and existing font loading behavior; do not alter shared files)
  - User confirmation: current preview's visual standard is approved for formal implementation.
deliverables:
  - themes/linear-docs/ with the required self-contained theme components, config.js, index.js and style.js
acceptance:
  - '模型可验 M1: Add a new auto-discovered/selectable theme named linear-docs. Do not change blog.config.js default theme, shared route mappings, shared SEO/metadata, global fonts, app shell or other existing themes. No deployment, publishing, production switch, merge or push.'
  - '模型可验 M2: Implement the approved light-mode baseline: 280px left rail, 64px header bars, centered 1024px content region when it fits, 650px article column, 250px TOC only when space allows; preserve the compact type scale and restrained spacing/borders. Use actual Inter for Latin and Noto Sans SC for Chinese via theme-scoped font loading with system fallback; do not alter global FONT_URL or other themes.'
  - '模型可验 M3: Build the grouped navigation with parent/child indentation and thin neutral tree connectors matching the supplied screenshot, but populate links only from real NotionNext site configuration/data and valid existing routes. The bottom first-level navigation also uses valid existing routes. Never ship sample names, fabricated routes/content, pseudo-Linear logo, or Linear-owned assets.'
  - '模型可验 M4: Render real index/list/archive/search/tag/category/slug/404 layouts through existing NotionNext data and NotionPage/NotionRenderer patterns as appropriate. Preserve all route behavior, article headings/anchors, search and mobile navigation semantics. Preserve the shared SEO mount, canonical/meta and structured data behavior; do not add noindex to production theme.'
  - '模型可验 M5: Responsive layout at desktop/tablet/mobile; TOC hides rather than compressing article when room is insufficient; no horizontal overflow. Relevant lint/targeted tests and build must pass; executor runs only relevant test files and one build if feasible, never full suite in parallel. Report any unavailable validation honestly.'
  - '必须人验 H1（判断）: User acceptance of the integrated theme's visual fidelity on real NotionNext routes/content after it is locally runnable; only this is a subjective visual judgment. No real account, deployment or production side effect is requested.'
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

## 后续授权与状态（2026-11-29）

以下为后续用户授权，取代初版 M1 中“不改默认主题/不推送”的范围限制，其他标准不自动放宽：

- 用户确认实际文章页面视觉通过验收；详见 `../../REVIEWS/linear-docs-user-acceptance-20261129.md`。
- 用户已授权修复共享主题加载 hydration、增加真实公众号二维码卡片、将 `linear-docs` 设为默认主题，并提交推送个人 fork 的现有分支。
- 不向上游推送/提 PR，不新建其他分支，不直推或合并 main。此轮为分支交付，不声称生产切换完成。
- 下方 Result 是初次执行历史，不是最新验证结论：依赖后来已可用，真实导航 Jest 25/25、加载器选择器 5/5、主题定向 ESLint 0 errors；完整 build 曾超时，文章窄屏溢出尚未结案。
- 当前证据、审计限制及待验项见 `../../REVIEWS/linear-docs-release-20261129.md`；任务保持 review，不整体关闭。

## Result

```yaml
status: review
task_id: linear-docs-theme-v1
blocked: none
delivered:
  - themes/linear-docs/ (index.js, config.js, style.js, components/*, navData.test.js)
review_record: _project-ai/REVIEWS/linear-docs-theme-v1-review.md
notes: >
  Implemented as an auto-discovered, selectable theme without touching the default
  theme, shared route map, SEO, global fonts or other themes. Geometry/responsive
  behaviour verified on a CSS/markup harness in Ego Lite; nav builder has targeted cases run via Node shims (not Jest). Planner authorized `corepack yarn install --frozen-lockfile --non-interactive` in the isolated worktree; package fetching failed after retries with `Client network socket disconnected before secure TLS connection was established`. The partial node_modules tree was removed; package.json/yarn.lock remain unchanged. Therefore real-app routes, Jest, lint and build remain blocked pending registry TLS/network availability; do not retry unchanged. H1 visual acceptance remains for the user.
```
