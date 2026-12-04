# Task: Polish Linear Docs visual details

```yaml
id: linear-docs-theme-v0-polish
type: visual-prototype-refinement
goal: Reduce roughness of the existing Linear Docs-like preview by correcting specific visual craft mismatches against the live reference, without changing the already-aligned page geometry or IA.
priority: high
inputs:
  - https://linear.app/docs/linear-asks-web-forms
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
  - _project-ai/PIPELINE/review/linear-docs-theme-v0-redo.md
  - _project-ai/REVIEWS/linear-docs-theme-v0-redo-review.md
  - User feedback: structure is close; polish feels rough; do not invent an alternative direction, refine to the reference.
deliverables:
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
acceptance:
  - '模型可验 M1: Reinspect reference and preview at identical 1440×900 and 906×1026 light-mode viewports. Preserve current frame geometry: rail 280px, headers 64px, main content container max 1024 centered if it fits, article 650px, TOC 250px only when space allows. Do not change responsive behavior or content routes.'
  - '模型可验 M2: Refine only observed craft deltas: typography rendering/hierarchy and antialias/fallback choices; accurate consistent spacing and separator contrast; sidebar row/icon alignment, state weight, control styling; article heading anchor affordance; right-rail TOC density. Avoid hand-drawn/rough icons and synthetic illustration treatments that visually compete with the text. Do not add decoration or invent a new visual system.'
  - '模型可验 M3: Keep exact existing structure, semantics, keyboard interactions, real page anchors, noindex,nofollow, zero external resource requests, and clearly labeled sample content. Existing aligned geometry and correct behavior must not regress.'
  - '必须人验 H1（判断）: User determines whether visual craft now feels sufficiently close/refined compared with Linear; this is a taste/fidelity judgment, not a technical test.'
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
task_id: linear-docs-theme-v0-polish
deliverables:
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
checks:
  - 'M1 几何未变（ego-browser 实测，1440×900 / 906×1026）：侧栏 280、品牌栏 64、topbar 64 且 x=280；1440 content 1024 @x=340.4、article 650 @x=364.4、TOC 250 @x=1090.4；906 content 611.2 @x=280、article 563.2 @x=304、TOC display:none。两档 scrollW==clientW（1425/1425、891/891）。另测 1320 内容区 1024 且 TOC 显示（article 仍 650）、1316 TOC 隐藏 article 仍 650、390 无横向溢出（375/375）。响应式断点、路由、结构未改'
  - 'M2-a 排版渲染：--font 首项改为 "Inter Variable"（原站 computed 字体栈首项），fallback 顺序 Inter → Segoe UI Variable Text → Segoe UI 保持不变；字重/字号/字距/抗锯齿（antialiased + optimizeLegibility）维持，未新增装饰'
  - 'M2-b 侧栏行与图标：普通行图标 ink@0.55（原站普通行图标实测最深 140、ink 131px；改前 217/90px → 改后 139/117px）；hover 仅文字转 --body、图标 0.72，去掉改前整行 #f5f4f5 填充（原站 hover 行 bg 为 transparent，仅 color 变化）；当前行改为深墨文字 + 图标 opacity 1（原站 /docs/start-guide 顶层当前行实测 color rgb(40,42,48)、icon opacity 1、无 ::before），删除改前发明的 1px×14px 竖线标记（原站该 1px×9px 引导线只出现在子级行，本页导航无层级故不适用）；行高 32 / 字号 14/21 / 圆角 8 / 内外边距与原站一致（14px 外边距、0 11 0 8 内距、gap 12、行文字 x=50）'
  - 'M2-c 控件与分隔：面包屑分隔符由 --line-strong 改为 --muted@0.75（原站分隔像素亮度 ~134–146，改前 220 过浅、中间值 132 过深）；底部 4 条一级导航移除 hover 底色填充（原站 footer 链接 hover bg 为 transparent）；topbar 内边距由 `0 16px 0 24px` 改为 `0 24px`，使右侧操作区距 header 右缘 24px（原站 Sign up 右缘 1400.8 与 header 右缘 1424.8 相差 24px），左侧面包屑仍 x=304 不动；已删除随之无用的 --hover 变量'
  - 'M2-d 标题锚点：锚点 hover 颜色由 --ink 改为 --muted（原站锚点 svg fill rgb(111,110,119)）；默认 opacity 0、hover/focus-within/键盘聚焦 opacity 1 行为不变（键盘聚焦实测 opacity 1、outline 2.4px）'
  - 'M2-e TOC：轨道 2px 圆角 999px、指示条改为 16px 高并在当前项内垂直居中（原站 ul::after 实测 2px×16px、radius 9999px、translateY(6)）；去掉 ul 顶部 3px padding，使轨道起点回到 y=112（与原站 ul y=112 一致）。逐像素复核 x=1091 列：y112–116 与 y136 起为 #e9e8ea 轨道、y121–133 为 #282a30 指示条，与原站同列取值一致；密度 13px/19.5px、行高 27.5 未改'
  - 'M2-f 插图：删除改前自制的深色 SVG“界面轮廓+路径节点”插图（与真实资产竞争、更像 AI 生成图），改为纯色 #0f1012 画框 + 居中低调标签“示例图 · 非真实截图”（rgba(255,255,255,0.38)、12/18）。原站首图底色实测 (16,17,19)，现画框 (15,16,18)；16:9、12px 圆角、650×365.6 / 563.2×316.8 几何不变；figure 内 svg 数量 0、img 数量 0'
  - 'M3 语义与行为未回归：h1=1、无重复 id、全部 fragment 命中现存 id、0 外链、0 img、performance resource entries=0、noindex,nofollow；键盘实测搜索展开/筛选“复盘”仅剩 1 组/Esc 复原、复制正文回显“已复制”+状态文本、标题锚点聚焦可见、TOC 滚动定位当前项为“修改时的检查清单”、390 下菜单开合（x -280 → 0 → -280，aria-expanded 同步）、prefers-reduced-motion 下 scroll-behavior auto 且过渡 1e-05s'
  - '自验工具：ego-browser（原站与本地 file:// 预览同 1440×900 / 906×1026 / 1320 / 1316 / 390 视口截图像素与 getComputedStyle 对照）+ python html.parser 静态检查（标签闭合、id、fragment、外链、noindex）+ node --check 内联脚本。未跑构建、全量测试、部署或推送；无新增依赖、无外网资源'
  - '最终值复核（1440×900）：rail [0,0,280,900]、brand [0,0,279.2,64]、topbar [280,0,1144.8,64]、content [340.4,0,1024]、article [364.4,112,650]、toc [1090.4,112,250]、rightInset 24、railScroll 651/933、footer y=715.2 h=184.8、h1=1、nav=4、dupIds=[]、missingTargets=[]、externalRefs=0、img=0、resources=0、robots=noindex,nofollow、figure 内 svg=0；906×1026：article [304,112,563.2]、toc display:none、railScroll 778/933，两档 scrollW==clientW'
open_items:
  - 'H1 人验：整体精致度是否已足够接近 Linear（审美判断）。本轮只做可证明的差异修正，未重构布局，故“像不像”仍由用户定夺'
  - '中文字形无法与 Linear 完全一致：原站使用 Inter Variable + cv01/ss03 特性，本机无 Inter 字体文件且不得引入外部请求，Windows 下中文落到 Microsoft YaHei；中文正文的观感差异属字体可用性限制，非本轮可修范围'
  - '原站首图与图标为 Linear 自有版权资产，未复制；预览按指令保留“非真实截图”诚实占位'
blocked: none
```