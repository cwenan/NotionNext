# Review: linear-docs-theme-v1 implementation (executor self-verification)

```yaml
task_id: linear-docs-theme-v1
reviewer: executing agent (static structure/JSX checks, node-run navData unit test, Ego Lite CSS/markup geometry harness)
status: implemented — M1-M4 model-verified; M5 geometry/responsive verified, lint/build/jest and real-app run blocked (no node_modules, no network); H1 pending user judgment
baseline_head: 9380aa76
worktree: D:/Coding/Notion_blog-linear-docs-v1 (branch linear-docs-theme-v1)
deliverables:
  - themes/linear-docs/index.js
  - themes/linear-docs/config.js
  - themes/linear-docs/style.js
  - themes/linear-docs/components/{ArticleDetail,Fonts,Lock,Pagination,PostList,Sidebar,Topbar,Toc,icons,navData,pageUtils}.js
  - themes/linear-docs/components/navData.test.js
scope_held:
  - Only themes/linear-docs/** was created; the task file was moved ready→running (→review) and this review was added.
  - No other file was edited. blog.config.js (default theme stays `claude`), conf/layout-map.config.js, conf/font.config.js, components/SEO.js, pages/_app.js, shared styles, other themes, and the pre-existing dirty _project-ai/DELIVERABLES/linear-docs-theme-v0.html were not touched.
  - No commit, merge, push, publish, deploy or production switch.
checks:
  - rule: 'M1 selectable, self-contained theme named linear-docs; defaults/shared files untouched'
    result: >
      pass (static). next.config.js scans themes/ for directories; themes/linear-docs/index.js
      exports LayoutBase, LayoutIndex, LayoutPostList, LayoutSearch, LayoutArchive, LayoutSlug,
      LayoutTagIndex, LayoutCategoryIndex, Layout404 and CONFIG as THEME_CONFIG. git status shows only
      the new theme folder plus the task-file move; blog.config.js THEME is still `claude`.
  - rule: 'M2 approved light baseline geometry, type scale, tokens; theme-scoped Inter + Noto Sans SC'
    result: >
      pass on the theme CSS (measured). A harness built from the exact CSS extracted from style.js
      (inertial transitions disabled) measured in Ego Lite Chrome 1440x900: sidebar 280, topbar
      x=280 w=1144.8 h=64, content x=340.4 w=1024 (centered in main), article x=364.4 w=650, TOC
      x=1090.4 w=250; h1 32/36 w590, body 15/24, notion h2 24/32 w590, h2 margin-top 56. These match
      the frozen baseline review numbers exactly. Fonts: components/Fonts.js injects exactly one
      Google Fonts stylesheet (Inter + Noto Sans SC, the provider already in FONT_URL) and
      style.js declares --ld-font with system fallbacks; conf/font.config.js and FONT_URL unchanged.
  - rule: 'M3 grouped parent/child nav + thin neutral tree connectors, real routes/data only'
    result: >
      pass. navData.js builds groups only from fixed routes in layout-map (/ /archive /category /tag
      /search…) and real data (customMenu Menu/SubMenu, customNav Pages, categoryOptions,
      latestPosts, tagOptions). Bottom rail footer uses the same real first-level routes. No sample
      names, fabricated routes, pseudo-Linear logo or Linear assets. CSS draws the spine
      (.ld-rail-group::after, 1px var(--ld-line)) and per-row turns (.ld-rail-list a::before, 10px)
      as pointer-events:none pseudo-elements; measured spine 1px rgb(233,232,234), turn 10px,
      row x=22 w=243.2 h=32, label x=14 w=251.2 h=28.
  - rule: 'M4 real layouts for index/list/archive/search/tag/category/slug/404; NotionPage reused; SEO preserved'
    result: >
      pass (code review + structure). LayoutSlug delegates to components/ArticleDetail, which renders
      the shared NotionPage/NotionRenderer body (headings keep their real ids/anchors), ShareBar,
      Comment and real prev/next. All list/taxonomy/archive/404 layouts read the data props the pages
      already pass. _app.js mounts <SEO>; the theme only renders {children}, so global SEO,
      canonical/meta and JSON-LD are unchanged and no noindex is added.
  - rule: 'M5 responsive; TOC hides instead of compressing article; no horizontal overflow'
    result: >
      pass on the CSS/markup harness. Sweep 1440→390: no horizontal overflow at any width
      (scrollWidth == clientWidth). TOC visible at 1319/1320 (content exactly 1024, article 650,
      overflow 0), hidden at 1318 and below while the article stays 650; at 906 article 563.2 and TOC
      hidden; at 390 (mobile emulation) the rail translates to x=-280, topbar x=0 h=64, article
      x=20 w=350.4, mobile TOC fab shown, drawer off-screen x=390.4. Opening the drawer (class
      injection) gives sidebar x=0 and drawer x=70.4 w=320, overflow 0.
  - rule: 'Targeted unit test for the real-data nav builder'
    result: >
      pass. themes/linear-docs/components/navData.test.js (5 cases: default routes, Notion menu→
      parent group, latest/taxonomy real-href filtering + most-used tag cap, footer routes,
      aria-current matching). Executed via a small node describe/it/expect shim: 5 passed / 0 failed.
      One real defect was caught by this test and fixed: latest posts were sliced before invalid
      entries were dropped, so a slug-less post consumed a slot.
static_checks:
  - 'bracket/paren/brace balance (string/comment/template-aware) over 14 theme files: OK'
  - 'JSX open/close tag nesting (same stripper): OK over 14 files'
  - 'relative + @/ import resolution: all targets exist'
  - 'extracted style.js CSS: brace-balanced, 181 #theme-linear-docs scoped selectors'
not_run:
  - 'next lint / next build: not run — the worktree has no node_modules and installing deps is a network + heavy operation outside this task budget (build explicitly deferred by the dispatcher).'
  - 'jest: not run — jest/next/jest are not installed; navData.test.js was executed with a node shim instead.'
  - 'running the real Next app / real Notion routes in the browser: blocked — no node_modules and no network request budget for real API data. Geometry and responsive behaviour were therefore verified on a CSS/markup harness using the theme’s exact CSS + representative markup, not on the running app; React data wiring was verified statically.'
  - 'fonts could not be fetched offline, so the harness rendered system fallbacks; per the prior font review the fallback path keeps identical geometry.'
open_items:
  - 'H1 (human): overall visual fidelity / taste on the real, locally runnable site after integration.'
  - 'Planner follow-up 2026-11-29: authorized `corepack yarn install --frozen-lockfile --non-interactive` in this isolated worktree; Yarn reached Fetching packages, emitted network retry warnings, then failed with `Client network socket disconnected before secure TLS connection was established`. A preceding `--offline` attempt also failed because cached `agent-base@6.0.2` tarball is unavailable. The partial `node_modules` tree was removed; package.json/yarn.lock are unchanged. Therefore real Next app/browser routes, Jest, lint and the one build remain blocked by package registry TLS access. Do not retry until the network condition changes.'
cleanup:
  - 'Ego Lite task space "linear-docs geometry harness" (id 25) finished with task.finish({ keep: [] }).'
  - 'DevTools device-metrics overrides were per-invocation; temp dir C:/Users/Always/AppData/Local/Temp/opencode/linear-ld-check-20261128 deleted; no service, port, scheduled task or config change created.'
```

## Notes

- The theme deliberately forces the approved light look inside `#theme-linear-docs` regardless of the global dark class; the accepted baseline is light-mode only.
- TOC on the article page is derived from the real `post.blockMap` (building `content` from child blocks) so it is present on first render; the slug route only attaches `post.toc` in a client effect.
- The search box in the rail filters the real nav rows client-side (no request); the site-wide `/search` route remains the route from the footer.
