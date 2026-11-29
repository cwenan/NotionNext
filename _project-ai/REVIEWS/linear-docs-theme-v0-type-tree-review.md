# Review: type-tree — real Inter + Noto Sans SC, restrained rail tree

```yaml
task_id: linear-docs-theme-v0-type-tree
reviewer: executing agent self-verification (ego-browser computed/platform-font, geometry, pixel and interaction checks on the local file)
status: model-verifiable pass (M1-M3); H1 pending user judgment
deliverables:
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
scope_note: >
  This task originally said "system fonts only, no external font requests". The user overrode that on
  2026-11-28: English must genuinely load Inter, Chinese must prefer Noto Sans SC, reusing the project font
  provider or a restricted Google Fonts CSS import, and font CSS/font files are explicitly authorised. The
  task file acceptance was amended in place; older task records were not touched.
method: >
  file:// page driven by Ego Lite (Chrome 156). Font work was decided from measurement, not assumption: a
  canvas/missing-family probe first established what the old stack actually painted, then the new stack was
  re-measured after load. Evidence for "Inter is really loaded" uses two independent surfaces — FontFaceSet
  status plus CDP CSS.getPlatformFontsForNode (which names the font that actually rendered each glyph) — and a
  negative control (font CSS blocked) proves what the fallback looks like. Geometry, connector and interaction
  checks were then run at 1440x900, 906x1026 and 390x844.
checks:
  - rule: 'M1 baseline: what the previous declaration actually painted'
    result: >
      fail as suspected, and it was a fallback problem, not a taste problem. The old stack declared
      "Inter Variable", "Inter" first, but this machine has no Inter file (no inter*.ttf/otf in
      C:/Windows/Fonts, the user font dir, Program Files or the repo; only the Windows composite
      GlobalUserInterface.CompositeFont matched the name). Canvas proof: "Inter" measured exactly the
      missing-family width (1031.60 for the test string at 100px, identical to a guaranteed-absent family),
      while real faces sat on other widths (Segoe UI 965.43, system-ui 1051.37). So every "Inter" declaration
      was silently painted by a local face, and the non-standard weights snapped: system-ui measured 168.03 at
      400/500/510 and 177.80 at 550/590/600/700 - two bins, so the 510/590 design steps were fiction.
  - rule: 'M1 new source: real fonts, same provider the project already uses'
    result: >
      pass. Head now has two preconnects plus one stylesheet:
      https://fonts.googleapis.com/css2?family=Inter:wght@100..900&family=Noto+Sans+SC:wght@100..900&display=swap
      -- the same host already listed in conf/font.config.js FONT_URL (Bitter, Noto Sans SC, Noto Serif SC,
      loaded through WebFontLoader in components/SEO.js). This preview is a static file with no React runtime,
      so the CSS is linked directly instead of bootstrapping WebFontLoader; no new dependency, no new host.
      Both families are SIL Open Font License 1.1 (Inter: rsms.me/inter; Noto Sans SC: Google Fonts), so no
      unlicensed Anthropic OTF is involved (0 mentions of "anthropic" in the file).
      Why variable instantiations instead of the repo's static 300/400/500/700 list: headings are 590 and rows
      510. With static faces the browser would snap CJK 590 to 700 and 510 to 500; the variable axes make both
      steps real for Latin and Chinese. It is also lighter - 13 Noto subset files instead of 26 at the same
      viewport.
  - rule: 'M1 proof of load (positive and negative control)'
    result: >
      pass. Positive: after load, document.fonts reports Inter weight "100 900" with status loaded (1 face) and
      Noto Sans SC weight "100 900" status loaded (13 faces). CDP CSS.getPlatformFontsForNode on a temporary
      mixed-script node (Inter 山径 Noto 笔记, injected at runtime only, never written to the file) returns
      two entries: Inter, 12 glyphs, isCustomFont=true, and Noto Sans SC, 4 glyphs, isCustomFont=true - i.e.
      Latin glyphs paint with the downloaded Inter and CJK glyphs with the downloaded Noto Sans SC in the same
      node. Every element's computed font-family resolves to the same list with Inter first.
      Variable axes confirmed applied rather than synthesised: Latin advance in the live stack is 1031.74 /
      1044.24 / 1053.30 at 400 / 510 / 590 (before load: 1031.60 flat), and rendered ink of the h1 at 2x is
      2025 (400) < 2877 (590) < 3180 (700) dark pixels, so 590 sits where the axis says it should. CJK ink on
      canvas is 2620 / 3369 / 3599 / 3970 at 400 / 510 / 590 / 700.
      Negative control: with Network.setCacheDisabled + offline emulation and a reload, loaded faces drop to 0,
      the painted Latin width becomes 1007.78 (the generic fallback, no longer weight-sensitive) and the page
      still renders: article 650 at x=364.4, footer y=1623.6, scrollHeight 1771, horizontal overflow 0 - the
      same numbers as online, so the swap does not move the layout. Font weight in the CSS was not changed
      (400 body, 510 rail, 590 headings, 500/400 elsewhere), and no font-size, line-height or letter-spacing
      value moved.
  - rule: 'M1 external requests, source and count'
    result: >
      pass, 15 requests actually made, all font-related: 1 CSS request (fonts.googleapis.com) + 14 font-file
      requests (fonts.gstatic.com: 1 Inter subset, 13 Noto Sans SC subsets). RECORD CORRECTION (2026-11-28
      recheck, re-measured because FontFace count is a declaration count, not a request count): the served CSS
      declares 108 @font-face blocks - Inter 7 subsets (cyrillic-ext, cyrillic, greek-ext, greek, vietnamese,
      latin-ext, latin) and Noto Sans SC 101 subsets - not 14. FontFaceSet therefore reports 108 faces, of
      which 14 reached status=loaded (1 Inter + 13 Noto) and the rest stay "unloaded". The network evidence is
      the loaded set plus 1 CSS: `performance.getEntriesByType("resource")` on a file:// document exposes only
      the css2 stylesheet (encodedBodySize 31429); `page.cdp("Network.enable")` over a full reload showed no
      request to any host other than fonts.googleapis.com / fonts.gstatic.com, and the file's only external
      reference is that one stylesheet link. So the count stands at 15 requested / 14 font files fetched /
      108 declared faces; the earlier phrasing "14 FontFace entries reached loaded" is the accurate part and
      "1 Inter subset, 13 Noto" is "1 of 7 Inter subsets, 13 of 101 Noto subsets". The 6 unused Inter subsets are
      harmless: they are not fetched until a glyph outside the loaded latin range is painted. Verified by
      re-declaring the same Inter latin woff2
      (UcC73FwrK3iLTeHuS_nVMrMxCp50SjIa1ZL7.woff2) with the Google latin unicode-range and dropping the
      css2 link: the Latin advance for "Hamburgefonstiv 0123" stayed identical (1067.72 before and after) and
      document.fonts.check('400 16px Inter', 'Hamburgefonstiv') stayed true, so a latin-only declaration would
      render the same this page. It was NOT applied - the page currently contains no Cyrillic/Greek/Vietnamese
      text, but a future text edit on the same URL would silently fall back below the 3 subsets per script.
      The URL is unchanged, per the audit instruction not to trim requests without need.
      Hosts: only fonts.googleapis.com and fonts.gstatic.com; 0 other external href/src, 0 CSS url() in the file,
      0 <script src>, 0 <img>, 0 <figure>. robots stays noindex, nofollow.
  - rule: 'M2 tree treatment: parent row, indentation, thin neutral connectors'
    result: >
      pass, and deliberately minimal. The existing .rail-label stays the parent row at its original position
      (text x=22, 12/16.8 w510) with no invented marker, chevron or fake route; the existing <ul> is its child
      group, indented by one 8px padding on .rail-list. Hierarchy cues are two CSS pseudo-elements only:
      .rail-group::after draws a 1px var(--line) spine at x=17 from y=30 (2px under the label row) down to
      bottom:16px (the centre of the last child); .rail-list a::before draws a 10px horizontal turn at the row's
      vertical centre from x=17 to x=27. Both are pointer-events:none and are not links, not focusable and not
      in the tab order (tab order measured: skip link -> brand -> search toggle -> 站点介绍 -> 阅读指南).
      Nothing in the nav markup, hrefs, list semantics or script changed.
  - rule: 'M2 no overlap, no clipping, no new behaviour'
    result: >
      pass. Measured on all 17 rows in all 6 groups: the spine never enters an icon box (icons occupy x=30..46)
      and every turn stops exactly 3.0px before its row's icon; row text starts at x=58, i.e. 31px clear of the
      spine. Group heights are 99/165/132/132/132/99 px and in each group lastRow.bottom == group.bottom, so the
      spine terminates at the last row's centre. Scroll boundaries: at scrollTop 0 the first spine starts under
      its label; at scrollTop 281.6 (scroll end) the last group ends at y=651.4 inside the 715.2 rail box (64px
      bottom padding), with the 关于 spine ending at the 联系作者 row centre - no cut line, no stray line into
      the footer nav. Behaviour kept: hover switches the row to rgb(60,65,73) and the icon to opacity .72 while
      the turn stays painted; active row stays var(--ink) with icon opacity 1; focus ring is still 2px solid
      var(--ink) with 2px offset at the unchanged row box (x=22, w=243.2); search "复盘" leaves only the 复盘
      group with 2 rows and a correctly shortened spine (last row bottom == group bottom), Escape restores 6
      groups / 17 links and focus to #searchToggle; TOC scroll-spy still reports 概览 / 文章如何组织 /
      三个可操作的步骤 at scrollY 0 / 400 / 800; at 390 the drawer still moves -280 -> 0 -> -280 with
      aria-expanded, backdrop, body overflow hidden/visible and focus returning to #menuToggle, and the
      connectors render inside the drawer with horizontal overflow 0.
  - rule: 'M2 tree treatment in a filtered rail: hidden group leaves no stray spine'
    result: >
      checked explicitly, no change needed. Searching "ad" (0 hits in all 6 groups) sets `group.hidden = true`
      on every group, so `[hidden] { display: none !important; }` removes each group box and its ::after
      entirely - measured: every group display:none with a null rect and 0 visible links. The only shape where a
      group is still painted is a non-hidden group whose rows are all hidden; forced that at runtime (rows
      hidden, group left visible) and the group collapses to its 34px label box (top 84, bottom 118) while the
      spine computes height 0px, i.e. no line is drawn. Single-hit ("复盘") keeps 2 rows, spine height 53px and
      lastRowBottom == groupBottom (201 == 201). ESC restores 6 groups / 17 links, closes the panel and returns
      focus to #searchToggle. The filter also never hides the last row of an otherwise non-empty group while
      leaving the group visible, because `group.hidden` is set from the same visible count.
  - rule: 'M3 geometry, palette, type scale'
    result: >
      pass, measured after the edit. 1440x900: rail 280, brandbar 279.2x64, topbar 1144.8x64 at x=280, content
      1024 at x=340.4, article 650 at x=364.4, h1 650x36 at y=112, TOC 250 at x=1090.4, footer y=1623.6,
      scrollHeight 1771. 906x1026: topbar/content 611.2 at x=280, article 563.2 at x=304, TOC display:none,
      rail scroll 778/933, scrollHeight 1841. 390x844 (classic 15px scrollbar): clientWidth 375, article 335.2
      at x=20, topbar 375.2, rail off-canvas at x=-280, scrollHeight 2185. All three: scrollWidth ==
      clientWidth (1425/1425, 891/891, 375/375), 0 nodes crossing the right edge, rail-scroll clientW ==
      scrollW == 279, 0 rows clipping their text. Type scale and tokens unchanged: 15/24 body, 32/36 h1,
      24/32 h2, 20/32 h3, 14/21 rows and breadcrumbs, 13/19.5 TOC, 12/16.8 label, 17/27.2 brand, weights 400 /
      510 / 590, letter-spacing -0.011em / -0.013em / -0.022em; --bg #ffffff, --ink #282a30, --body #3c4149,
      --muted #6f6e77, --line #e9e8ea, --surface #f9f8f9, --rail 280px, --topbar 64px. The only intended
      geometry delta is the tree indent: child rows moved 14 -> 22 with width 251.2 -> 243.2, keeping the right
      edge at 265.2, the 32px height and the 8px radius.
  - rule: 'Recheck 2026-11-28: three viewports, fonts and offline fallback, unchanged file'
    result: >
      pass on the current file (no HTML edit in this pass). 1440x900 clientW 1425 scrollW 1425 overflow 0,
      0 nodes past the right edge, 1 Inter + 13 Noto faces loaded; 906x1026 891/891 overflow 0; 390x844
      390/390 overflow 0 with the rail at x=-280. Inter is demonstrably not a fallback at all three widths:
      canvas "Hamburgefonstiv" at 100px measures 813.09 with Inter vs 805.35 for a guaranteed-missing family.
      Mobile drawer: toggle opens -280 -> 0 with aria-expanded=true, backdrop shown, body overflow hidden,
      17 visible links and 10x1 connectors at pointer-events none, overflow 0; Escape/backdrop closes it with
      aria-expanded=false and focus back on #menuToggle. Offline (Network.setBlockedURLs on
      fonts.googleapis.com + fonts.gstatic.com): 0 font faces exist at all, Inter measures exactly the
      missing-family width (805.35), the page still renders with scrollHeight 1771, overflow 0, 6 groups /
      17 links, spine height 53px and row geometry unchanged - the fallback path works.
static_checks:
  - 'python html.parser: 0 nesting errors, 0 unclosed tags, h1=1, nav=4, 24 ids with 0 duplicates, 37 fragment links over 10 distinct targets, 0 unresolved fragments, 0 img, 0 figure, 0 css url(), 0 script src, robots noindex,nofollow'
  - 'external refs: only the two preconnects and the one font stylesheet (fonts.googleapis.com / fonts.gstatic.com); nothing else'
  - 'node --check on the extracted inline script: syntax OK'
visual_evidence:
  - '1440x900, 906x1026, 390x844 after the edit: Inter for Latin/punctuation, Noto Sans SC for Chinese, tree connectors visible but quiet; identical shell, article and TOC placement'
  - '3x crops of the 开始使用 / 写作 / 记录 groups and of the scrolled-to-bottom 专题 / 关于 groups: spine and turns are 1px, neutral, stop before the icons, and end at the last row of each group'
  - 'dpr 1.25 render (the real window scale): connectors stay crisp, no half-pixel smear'
  - 'offline fallback screenshot: system faces, same layout and height, connectors unchanged'
not_run:
  - 'No build, no full test suite, no deployment, no push (out of scope and prohibited). No reference site was fetched. One browser session, sequential measurements; no parallel heavy job and no other test process was running.'
cleanup:
  - 'Ego Lite task spaces used for this task were finished with task.finish({ keep: [] }).'
  - 'Temporary directory C:/Users/Always/AppData/Local/Temp/opencode/linear-typetree-20261128 (scripts and screenshots) deleted; no port, scheduled task or config change was created.'
  - '2026-11-28 recheck: one Ego Lite space used and finished with task.finish({ keep: [] }); temp dir C:/Users/Always/AppData/Local/Temp/opencode/treecheck-20261128 (scripts + an untouched orig.html copy) deleted. DevTools emulation overrides and blocked-URL lists were cleared before closing; no service, port or scheduled task was created.'
open_items:
  - 'H1: whether the type now reads refined and whether the tree is close enough to the supplied reference - the user''s judgment.'
  - 'The preview now depends on Google Fonts being reachable; offline it degrades to system faces with identical geometry (measured), which is a deliberate trade for a prototype. A production integration would keep the repo pattern (FONT_URL + WebFontLoader) and may want self-hosted subsets.'
  - 'Search opens an absolutely positioned panel over the first rail group; that overlap is pre-existing, unchanged by this task, and was left alone.'
failed_rules: []
retry_scope: []
```

## Scope held

Only `_project-ai/DELIVERABLES/linear-docs-theme-v0.html`, this task's own task file and this review were touched. The
pre-existing uncommitted polish/refine changes in the same HTML are preserved — the new hunks are additive (head font
links, the `--font` token, the rail tree rules) and no prior hunk was rewritten. `conf/font.config.js`, `components/SEO.js`,
theme code, shared CSS and other task records were read to avoid inventing a font source, not modified. Nothing was
committed or pushed.

## What was rejected on purpose

- Copying an Anthropic OTF (or any local font file without a project licence notice) into the preview: still forbidden.
- Pretending Inter is loaded by naming it first in the stack: measured as fallback before, so it was replaced with a real
  webfont request.
- Building the tree from new markup (extra wrapper divs, disclosure buttons, icon glyphs, or a fake parent link): the
  existing label/list already carried the hierarchy, so only indentation plus two pseudo-element connectors were added.
- Changing type sizes, weights, spacing, container widths or breakpoints to "look more like the screenshot": the measured
  scale already matched, and the brief says keep it.
