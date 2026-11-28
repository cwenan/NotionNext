# Review: Linear Docs theme preview redo

```yaml
task_id: linear-docs-theme-v0-redo
reviewer: independent executor re-verification (browser + static checks)
status: model-verifiable pass; H1 pending
deliverables:
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
checks:
  - rule: 'M1 geometry at 1440×900 and 906×1026'
    result: 'pass. 1440: rail 280×900, brand header 64, topbar 64 starting at x=280, article x=304 w=650, TOC x=1030 w=250, no horizontal overflow. 906: article x=304 w=563, TOC display:none, no horizontal overflow. 390: article x=20 w=335, rail off-canvas, no horizontal overflow.'
  - rule: 'M1 type / palette / whitespace / radius'
    result: 'pass. Live light theme sampled: #FFFFFF, #282A30, #3C4149, #6F6E77, #E9E8EA, #F9F8F9. h1 32/36 w590; h2 24/32; h3 20/32; body 15/24; nav 14/21; group label 12/16.8; radii 8/12/999; 0.8–1px hairlines. Notice 50px high, featured region 650×366 at 1440 / 563×317 at 906. Overview heading at y=727 and body at y=765 at 1440, matching the reference article.'
  - rule: 'M2 grouped rail and bottom section navigation'
    result: 'pass. Six labelled groups, 17 ordinary link rows (251×32 at 1440), independent scroll (client 651 vs content 933 at 1440; 778 vs 933 at 906), active row dark with aria-current="page" and 1px marker. Bottom-pinned 4-link block (博客首页/归档/关于/联系) sits at y=715 h=185 at 1440 and y=842 h=185 at 906, matching the reference footer geometry; links are ordinary anchors to existing local targets, not panel switching.'
  - rule: 'M3 article structure and responsive TOC'
    result: 'pass. Breadcrumb + actions in the 64px content topbar; one h1, 24px lede, 50px notice, 16:9 synthetic dark placeholder (inline SVG, “示例图 · 非真实截图” badge, no img/external URL), h3/h2 with native anchor links. TOC only on wide screens; at 1319/1320 article stays 650 and TOC 250 without horizontal overflow, at 1310 and below TOC is hidden; at 906 hidden and the article takes the full 563px column.'
  - rule: 'M4 semantics, anchors, network, motion, keyboard'
    result: 'pass. h1=1, main=1, article=1, nav=4; 26 unique ids; all 37 fragment hrefs resolve; meta robots noindex,nofollow; zero external hrefs; performance resource entries 0; prefers-reduced-motion gives scroll-behavior auto and 0.01ms transitions; keyboard checks passed for search open/filter/Escape, copy-article feedback, mobile menu open/close, and heading-anchor focus (opacity 1, visible focus outline).'
failed_rules: []
retry_scope: []
notes:
  - 'Reference: linear.app/docs and /docs/linear-asks-web-forms were rendered live at 1440×900 and 906×1026 on 2026-11-28; the user-supplied screenshot was not available inside this executor session, so the live light-mode site supplied the palette and geometry.'
  - 'Deliberate deviation from the reference at 1440: Linear centers a 1024px content area, so its article starts at x=364 and TOC at x=1090. This preview honours the frozen x≈304 instruction, so the article starts at 304 and TOC at 1030; left whitespace is ~60px tighter. The type scale, vertical rhythm and rail/footer geometry still match.'
  - 'Defects found and fixed during self-verification: h1 rule initially missed the article wrapper (UA 30px bold); search close did not restore filtered rows; TOC scroll-spy threshold hid the clicked section; TOC breakpoint allowed the article to shrink between 1100–1319; heading anchor was invisible on programmatic focus until :focus-within was added.'
  - 'Minor, not a defect: Chromium media-query rounding shows the TOC at 1319 but hides it at 1310; in both cases there is no horizontal overflow and the article stays 650px.'
  - 'Cleanup: Ego Lite task space closed via task.finish({keep:[]}); temporary reference/verification scripts and screenshots removed. No build, full test run, deployment, push, server, Notion credential or external request was used.'
```

## H1 remains a human decision

The composition is close to the live Linear Docs light article page: 280px rail, 64px brand/search header, 64px content topbar, 650px article column, neutral palette, compact grouped navigation, pinned section footer, breadcrumb/actions, notice, dark 16:9 placeholder and a discreet right TOC.

The one visible judgement call is the 60px left inset. Linear's 1440 layout centers a 1024px content area (article x=364, TOC x=1090). The frozen acceptance asks for x≈304, so this version starts the article at 304 and keeps the TOC in the right whitespace at 1030. If the user prefers the exact reference inset, centering the 1024px content area is a single CSS change; no other geometry needs to move.

No P0–P2 defect was found. The preview remains standalone `noindex,nofollow`, makes no network requests, and does not claim indexing or GEO outcomes.
