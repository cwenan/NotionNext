# Task: Remove remaining rough prototype cues

```yaml
id: linear-docs-theme-v0-refine-2
type: visual-prototype-refinement
goal: Remove the most conspicuously unfinished visual elements from the current Linear Docs-inspired preview without inventing illustrations, brand assets, or new layout.
priority: high
inputs:
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
  - _project-ai/REVIEWS/linear-docs-theme-v0-polish-review.md
  - https://linear.app/docs/linear-asks-web-forms
  - User: Structure is close, but the current version still feels rough.
deliverables:
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
acceptance:
  - '模型可验 M1: Remove the giant empty black faux-cover block; never replace it with invented drawn UI. Make the article media region optional like a normal Notion cover (only render when a real cover asset exists); the no-cover preview should be typography-first and visually balanced, with the first section appearing at a natural position rather than an empty 16:9 black hole.'
  - '模型可验 M2: Review current handmade rail and wordmark SVGs against reference. Use small, consistent existing project icon assets/components only if locally available and legally appropriate; otherwise reduce obvious roughness by simplifying to native text/quiet neutral symbols without introducing a pseudo-Linear logo. No fabricated blog brand or fake icon detail; visibly mark all remaining sample data.'
  - '模型可验 M3: Do not change the measured shell/rail/topbar/content widths, color palette, type scale, route links, SEO noindex, semantics, or keyboard interaction contract. Keep all public reference requests and media out of the deliverable. Validate at 1440×900, 906×1026, and 390×844; no overflow and no stale cover/ARIA description.'
  - '必须人验 H1（判断）: Assess whether remaining sample identity and content still look unfinished after the conspicuous placeholder is removed; only user can judge taste/fidelity.'
limits:
  max_turns: 3
  max_retries: 1
  max_duration_minutes: 20
  max_cost_yuan: 0
blocked_format:
  reason:
  required_input:
  retry_scope:
```

## Result

```yaml
status: review
task_id: linear-docs-theme-v0-refine-2
blocked: none
deliverables:
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
checks:
  - 'M1 无伪造封面：删除 650×365.6 的深色 16:9 假封面（原 y=305.6，纯色 #0f1012 + 居中标签）。改后 figure=0、img=0、role=img=0、>40px 高的 #0f1012 色块=0、含“占位/封面/示例图/非真实截图”的 aria-label/alt/figcaption=0；媒体样式仅保留可选 `.article-col img`（block、max-width 100%、margin 20px 0、12px 圆角），无真实资产时不渲染。正向对照：内存中插入 650×366 图片后测得 650×366、圆角 12px，首节 341.6→727.6；刷新后回到 341.6 且 img=0，即该区域只在有资产时存在'
  - 'M1 无封面版式：1440 下 h1 y=112（650×36）→ lede y=172 → 示例说明 y=236 → 首节 y=341.6（间隔 56px，就是正文自身 h3/h2 上边距）；906 同为 236→341.6；390 为 234→363.6（该档在 layout viewport 375 下测得，见下面滚动条口径补记）。页高正好减少被删除的这块（1440 2157→1771、906 2177→1841、390 2329→2113）；对原封面区域做像素统计（1440 x364 y305 650×366）暗像素占比 0.612%（只剩文字抗锯齿），不再有实心深色块'
  - 'M2 字标：检查本地资产——public/brand/notionnext-logo.svg（项目 logo，与本虚构博客身份不符）、public/favicon.svg 与 public/avatar.svg（48px SVG 包 base64 PNG，无法当 20px 线标）、public/images/starter/logo/*.svg（第三方模板 logo）、public/svg/*.svg（社交品牌图标）；node_modules 不存在，无通用图标集。既无合适且授权明确的资产，故不替代。删除自制的山形线条“logo”（20×20 手绘路径 + 1px 分隔线），页头改为原生文字字标“山径笔记”（x=24，17px/27.2 w510 未变）+ x=103.2 的“示例”标签；品牌栏仍 279.2×64，下边线不变'
  - 'M2 侧栏图标：修正一处语义错误——“工具与流程”原用爱心（点赞/收藏语义，与工具无关），换成同一 16px / 1.3 描边体系的双滑杆字形；其余 20 个侧栏/页脚字形已一致且语义合理，未动。全部 30 个内联 svg 测得 ≤16px（bigSvg=0），未引入新图标家族、第三方图标路径或额外细节。行几何未变（行高 32、文字 x=50、图标 16px @x=22、gap 12）'
  - 'M2 示例标识：页头“示例”标签、正文上方“排版示例”说明（因已无图片，措辞由“正文与图片均为虚构”改为“正文与站点信息均为虚构”）、归档/关于本站/联系三处“（示例）”、标题与 meta description 的 示例/虚构 均保留；被删除的深色块是页面上唯一未标注的“像成品”的视觉体'
  - 'M3 几何/色彩/字号未变（改前后同视口实测对比）：1440×900 rail 280×900、brandbar 279.2×64、topbar 280,0 1144.8×64、content 1024 @x=340.4（padding 112/24/48，gap 76）、article 650 @x=364.4、TOC 250 @x=1090.4、h1 650×36 @y=112、footer x=364.4；906×1026 topbar/content 611.2 @x=280、article 563.2 @x=304、TOC display:none、gap 0、rail scroll 778/933；390×844 topbar 375.2、content padding 88/20/40、article 335.2 @x=20、TOC none、侧栏离屏 x=-280（layout viewport 375；同一 390 窗口在移动模拟 overlay 滚动条下 topbar 390.4、article 350.4，见补记）。三档 scrollWidth==clientWidth（1425/1425、891/891、375/375），maxNonFixedRight≤clientWidth+0.4，无越界非 fixed 节点。--bg/--ink/--body/--muted/--line/--surface 与 15/24 正文、32/36 h1、24/32 h2、20/32 h3、14/21 侧栏、13/19.5 TOC 均未动；仅删除已无用的 --line-strong 和 .figure/.figure-frame/.figure-tag/brand-mark/brand-divider 死规则'
  - 'M3 路由/语义/SEO/网络：同样的 10 个 fragment 目标（#about #archive #article-body #checklist #contact #overview #steps #structure #summary #top）、37 条 fragment 链接、24 个 id、0 重复 id、0 悬空 fragment；h1=1、nav=4、article[aria-labelledby=article-title] 可解析；所有 aria-controls/labelledby/describedby IDREF 均可解析（0 问题）；0 外链、0 CSS url()、0 img、performance resource entries=0；robots=noindex,nofollow；标题/描述除说明里的“图片→站点信息”外未改'
  - 'M3 键盘与交互：Tab 从跳转链接开始（焦点环可见，过渡结束后 top 10，Enter 落到 #article-body），随后 品牌 → 搜索 → 侧栏行。搜索展开 aria-expanded=true 并聚焦 #siteSearch，输入“复盘”只剩复盘组（周复盘/月复盘），Esc 恢复 6 组/17 链接并把焦点还给 toggle。标题锚点在 150ms 过渡后 opacity 1、outline 2.4px，5 个锚点全部命中。复制正文回显“已复制”并与 aria-live 状态文本同步。TOC 滚动定位 sweep（scrollY 0/200/400/600/800）按 scrollY+320 规则依次标记 概览/概览/文章如何组织/三个可操作的步骤/三个可操作的步骤；指示条 2px 宽、16px 高并在 27.5px 当前行内居中（偏差 0.25–0.75px）。390 下菜单 -280 → 0 → -280，backdrop 点击与 Esc 两条路径的 aria-expanded/backdrop 同步、焦点回到 #menuToggle，body overflow 恢复 visible，横向溢出保持 0。prefers-reduced-motion 下 scroll-behavior auto、过渡 1e-05s'
  - '390 档测量口径补记（auditor 复核差异）：本机 Windows/Chromium 按桌面经典滚动条模拟 390×844（mobile=false）时 innerWidth=390 而 layout viewport clientWidth=375，垂直滚动条占 15px；正文 .article-col 宽 = 375 − content 左右 padding 40 = 335.2，scrollWidth==clientWidth==375，maxNonFixedRight=375.2，无横向溢出。同一窗口切到移动模拟/overlay 滚动条（mobile=true）时 clientWidth=scrollWidth=390，正文 350.4，页高 2113，与初记录逐值一致。375 宽实测再验证：mobile=true → client 375、正文 335.2；mobile=false → client 360、正文 320。viewport meta 为 width=device-width, initial-scale=1，html/body overflow 均为 visible。结论：正文宽度由 layout viewport 与 CSS 盒模型决定，无横向溢出；差异仅来自经典滚动条占 15px 的测量口径，非布局错误。'
  - '静态检查：python html.parser 无嵌套错误/未闭合标签，h1=1，nav=4，24 id 无重复，0 悬空 fragment，0 外链，0 css url()，0 img，0 figure，0 role=img，30 个内联 svg 全部 ≤16px，robots noindex,nofollow，示例图/非真实截图/占位/figure-frame/brand-mark/brand-divider 命中数均为 0；node --check 内联脚本语法 OK'
  - '视觉证据：三个视口截图确认正文从标题、导语、示例说明直接进入首节，无深色带、无空 16:9 洞、无伪造 logo；dpr=4 裁切品牌栏与侧栏确认文字字标与替换后的滑杆字形在 16px 下描边与相邻图标一致'
not_run:
  - '未构建、未跑全量测试、未部署、未推送（超出范围）。未重新抓取参考站：本轮是删除伪造元素，不是追新的实测差异。只开了一个浏览器会话、一次 HTML 解析，无并行重活'
cleanup:
  - 'Ego Lite TaskSpace 12（linear refine2 cover removal）已 task.finish({ keep: [] }) 关闭'
  - '临时目录 C:/Users/Always/AppData/Local/Temp/opencode/linear-refine2-20261128（脚本与截图）已删除；未创建计划任务、端口或配置改动'
open_items:
  - 'H1 人验：深色块移除后，其余示例身份与虚构内容是否仍显得没做完，由用户判断'
  - '按设计没有真实封面资产（虚构文章、无授权图片），可选 .article-col img 路径用内存对照证明，交付物本身不含任何媒体'
  - '侧栏字形仍为手绘内联 SVG（16px、1.3–1.4 描边），现已做过语义核对且彼此一致；真实产品会使用设计好的图标集，但那属于新的资产决策，超出本任务'
review_record: _project-ai/REVIEWS/linear-docs-theme-v0-refine-2-review.md
```
