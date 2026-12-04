# Task: Linear-inspired reading theme preview

```yaml
id: linear-docs-theme-v0
type: visual-prototype
goal: Show the approved NotionNext reading theme direction in a standalone preview before integrating it.
priority: high
inputs:
  - https://linear.app/docs/linear-asks-web-forms
  - _project-ai/WORKFLOW.md
  - User approved a reading-first three-column layout, Linear Docs visual language, and SEO/GEO foundations.
deliverables:
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
acceptance:
  - '模型可验 M1: One self-contained HTML file, no network dependencies; desktop left site navigation, central article, right on-page outline; responsive rules collapse the two rails to accessible disclosures.'
  - '模型可验 M2: One H1, semantic main/article/nav, meaningful text and optional sample summary in source, outline hrefs resolve to unique existing heading IDs; no claim that a static fixture demonstrates production indexing.'
  - '模型可验 M3: Apply the design decisions below. No changes to live site, dependencies, site routes or shared metadata. Identify fixture content as sample.'
  - '模型可验 M4: The left rail has a distinct bottom-pinned section switcher separated by a hairline from its independently scrollable upper list. At least two sample sections are selectable using the keyboard; the selected section is apparent and changes the upper list, without hiding its last link or replacing the right-hand article outline. The switcher remains reachable on narrow screens. Formal-theme column navigation must use ordinary crawlable URL anchors, not same-article panel fragments.'
  - '必须人验 H1（判断）: Confirm the preview visual hierarchy, color/contrast and reading density before integration.'
limits:
  max_turns: 3
  max_retries: 1
  max_duration_minutes: 15
  max_cost_yuan: 0
blocked_format:
  reason:
  required_input:
  retry_scope:
```

## Design decisions

- Reading interface for blog readers, not a Linear clone; add a separate, opt-in theme in the integration phase. Dials: variance 2 (stable grid), motion 2 (state feedback only), density 6 (compact nav and generous body), assets 1 (type-led), fidelity 7 (Linear Docs color/spacing cues, retain blog identity).
- Quiet reference page, viewed on laptop or phone. Target desktop rails ~246px and ~200px; body ~680–720px max. Use regular links for the outline, with real local fragment targets, and disclose the rails where room is limited. No hero or decoration competing with text.
- Light adaptation of the Linear recipe: white ground, #F7F8F8 surface, #E7E8EB hairline, #16171C ink, #505461 secondary, #5E6AD2 accent, muted accent tint. Inter Tight/Geist Sans or matching system fallback for titles, system sans (incl. Chinese fallback) for reading, system monospace for code. Content body 16px, heading 40px, spacing 4/8/12/16/24/40/64/96. Radius 6/12, no decorative shadows; state transitions around 150ms (reduced-motion opt-out). No copying Linear brand assets or article text.
- Show representative fixture content (brief summary, section links, source link if factual), labeled as preview. GEO here means clear public HTML and attributable content, not an AI-ranking promise. Integration later preserves NotionNext URLs, access rules, and shared metadata.

## Result

```yaml
status: review
task_id: linear-docs-theme-v0
deliverables:
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
checks:
  - 'M1 单文件 / 零外网：<style> 1、内联 <script> 2、<link> 0；全文无 http(s)://、src=、@import、url(http) 命中；外部请求 0'
  - 'M1 桌面三栏：grid 246px / minmax(0,1fr) / 200px；正文 max-width 720px；左栏底部分区 + 上段独立滚动（height calc(100vh - 56px)、.rail-scroll overflow-y:auto）'
  - 'M1 窄屏：@media (max-width:1099px) 两栏 details.rail 转单列并默认收起（内联脚本按 matchMedia(1100px) 同步 open）；下段栏目以 border-top 细线分段、处于正常文档流末尾，不会覆盖列表最后一条'
  - 'M2 语义与锚点：h1=1；main 1 / article 1 / nav 4；id 13 个无重复；页内 fragment 16 条全部命中现存 id；目录 6 条 ↔ 6 个 h2 id 一一对应'
  - 'M2 结论边界：meta robots noindex,nofollow；页内无 Linear / linear.app 字样；示例标识 14 处；明确写明静态预览不构成索引或抓取效果证明；未改站点、依赖、路由、共享元数据'
  - 'M3 设计项：白底 #FFFFFF / 面 #F7F8F8 / 细线 #E7E8EB / 墨 #16171C / 次要 #505461 / 强调 #5E6AD2 + 弱底 #EEF0FB；正文 16px、h1 40px、间距 4/8/12/16/24/40/64/96、圆角 6/12、无投影、过渡 150ms、prefers-reduced-motion 关闭动效与平滑滚动'
  - '追补（截图红框）：左下角改为一级栏目切换——左栏底部独立分区（细线分隔、靠栏底、不随上段滚动）；「文章 / 笔记」2 个可键盘操作栏目，切换后上方显示对应导航、底部当前项带 aria-current + 强调竖线；预览内部 link 是指向对应导航 panel 的 fragment，无脚本时两段导航顺序展开、link 仍可定位。该片段仅用于演示布局/状态；正式主题必须将栏目渲染为普通可抓取路由链接，不使用 JS 同页面板代替真实导航。'
  - '静态检查：python html.parser 自检脚本（id 重复 / 锚点解析 / 外部引用 / 标签计数）+ node --check 两段内联脚本，全部通过；按派工未跑构建、全量测试、浏览器'
open_items:
  - '必须人验 H1：视觉层级、颜色对比度、阅读密度与栏目切换观感'
  - '本次追补只改预览 HTML 与本 Result，验收标准未动，待主会话补档'
blocked: none
```
