# Task: Rebuild theme preview against Linear Docs

```yaml
id: linear-docs-theme-v0-redo
type: visual-prototype-revision
goal: Replace the generic v0 composition with a close light-mode visual reproduction of Linear Docs, adapted only where required for a NotionNext article page.
priority: high
inputs:
  - https://linear.app/docs (inspect via browser; user's supplied light-mode screenshot is the canonical palette reference)
  - https://linear.app/docs/linear-asks-web-forms (article/content page reference)
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html (replace, do not preserve its invented visual language)
  - _project-ai/REVIEWS/linear-docs-theme-v0-review.md
  - User instruction: pixel-level reference; do not invent design, reproduce what Linear does.
deliverables:
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
acceptance:
  - '模型可验 M1: At 1440×900 and 906×1026, visually match reference light mode: fixed left rail ~280px with 64px brand/search header; 64px top bar begins at main column edge and contains breadcrumb/actions; preserve the Linear docs content container behavior: width up to 1024px including 24px side padding, centered in the post-sidebar main viewport when it fits (1440 reference article x≈364px, TOC x≈1090px); at 906 reference article x≈304px because container is no longer centered in the narrower viewport. Match original type scale, line height, whitespace, border/radius and neutral palette. Remove the prior unrelated top bar, invented large summary card, and invented type/color treatment.'
  - '模型可验 M2: Left rail reproduces grouped documentation navigation, its divider, and bottom-pinned real-link section navigation (Docs/Developers/Learn/Contact equivalent, relabeled for sample blog); upper navigation scrolls independently; active page appears as such. Use original simple link rows and compact native-looking controls, not decorative replacements.'
  - '模型可验 M3: Adapt Linear article detail structure: breadcrumbs and page actions in the content topbar, article h1 + short description + optional notice + featured visual region (clearly synthetic placeholder; no external image) + body headings with native anchor links. Add a discreet right TOC only in the blank space at wide viewports without shrinking/moving the reference article. At narrower viewports, collapse TOC/nav in unobtrusive ways matching Linear responsiveness.'
  - '模型可验 M4: Preserve accessible semantics, one H1, keyboard-operable links/disclosures, current-page state, exact working local heading anchors, reduced motion. Keep standalone preview noindex,nofollow and no network requests; no fabricated SEO/GEO claims.'
  - '必须人验 H1（判断）: The composition is now close enough to the supplied/reference Linear page; user decides final fidelity before any project integration.'
limits:
  max_turns: 4
  max_retries: 1
  max_duration_minutes: 25
  max_cost_yuan: 0
blocked_format:
  reason:
  required_input:
  retry_scope:
```

## Result

```yaml
status: review
task_id: linear-docs-theme-v0-redo
deliverables:
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
checks:
  - 'M1 几何（ego-browser 实测，director 几何对比后修正）：1440×900 侧栏 280 / 品牌栏 64 / topbar 64 且 x=280；main 宽 1144.8，content max-width 1024 在 main 内居中（x=340.4，左右各 60.4），含 24px padding 后文章 x=364.4 宽 650，TOC x=1090.4 宽 250；906×1026 content x=280 宽 611.2，文章 x=304 宽 563.2，TOC 隐藏；390×844 文章 x=20 宽 335；三档均无横向滚动（scrollW=clientW）'
  - 'M1 视觉：对照 linear.app/docs 实时亮色（2026-11-28）实测 #FFFFFF 底 / #282A30 主墨 / #3C4149 正文 / #6F6E77 次墨 / #E9E8EA 细线 / #F9F8F9 提示面；h1 32/36 w590、h2 24/32、h3 20/32、正文 15/24、导航 14/21、组标签 12/16.8；圆角 8/12/999、0.8–1px 边框；已移除上版 1360px 全站居中壳与全站顶栏；现仅按原站将 1024 内容区在 main 内居中'
  - 'M2 侧栏：6 组 17 条分组导航 + 底部 4 条一级导航（博客首页/归档/关于/联系）；上段独立滚动（1440 可视 651 / 内容 933；906 可视 778 / 内容 933）；当前页 aria-current=page + 深墨 + 1px 标记；底部 4 条为普通可解析锚点 #top/#archive/#about/#contact，不是面板切换'
  - 'M3 文章：topbar 面包屑+操作；h1+导语+提示条（1440/906 均 50px 单行）+16:9 深色占位图（内嵌 SVG、徽标“示例图·非真实截图”、无 img/外链）+ h3/h2 原生锚点；1440 下 h3“概览”y=727、正文 y=765 与原站同高；TOC 仅在 main≥1024 时显示：1319/1320 实测 content 1024、文章保持 650、TOC 250 不挤压，1316–1318 隐藏且文章 650，1315 及以下隐藏；906 隐藏'
  - 'M4 语义与边界：h1=1、main/article=1、nav=4；26 个 id 无重复；37 条 fragment 全部命中现存 id；noindex,nofollow；0 外链、0 资源请求（performance entries 0）；prefers-reduced-motion 下 scroll-behavior auto、过渡 0.01ms；键盘实测搜索展开/筛选/Esc、复制正文、移动端菜单开合、标题锚点聚焦后 opacity 1'
  - '自验工具：python html.parser 静态检查（标签/ID/锚点/外部引用）+ node --check 内联脚本 + ego-browser 1440×900、906×1026、390×844 渲染与几何；未跑构建、全量测试、部署或推送'
  - '修正轮（2026-11-28，director 几何对比）：原稿 .content 仅设 max-width:1024 未居中，1440 下文章 x=304/TOC x=1030；本轮仅新增 .content { margin: 0 auto }，其余 CSS/内容不动。复测 1440 content x=340.4/文章 x=364.4/TOC x=1090.4，906 content x=280/文章 x=304/TOC 隐藏，与原站一致'
open_items:
  - 'H1 人验：与用户附图/原站的整体接近程度（容器居中偏差已按 director 要求修正，1440 文章 x=364/TOC x=1090 与原站同几何）'
  - '用户附图未随本会话提供；对照对象为 linear.app/docs 与 /docs/linear-asks-web-forms 的实时亮色渲染'
blocked: none
```
