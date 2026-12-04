# Review: Linear Docs theme preview craft polish

```yaml
task_id: linear-docs-theme-v0-polish
reviewer: executing agent self-verification (ego-browser pixel + computed-style comparison against live reference)
status: model-verifiable pass (M1–M3); H1 pending user judgment
deliverables:
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
method: >
  Live reference https://linear.app/docs/linear-asks-web-forms was rendered in Ego Lite at 1440×900 and 906×1026
  (device scale 1 and 2), measured with getComputedStyle + getBoundingClientRect, and compared pixel-by-pixel
  against the local file:// preview at the same viewports. Only differences proven by that comparison were changed.
checks:
  - rule: 'M1 geometry preserved at 1440×900 and 906×1026'
    result: 'pass. 1440: rail 280×900, brand header 64, topbar 64 @x=280 w=1144.8, content 1024 @x=340.4, article 650 @x=364.4, TOC 250 @x=1090.4, footer y=715.2 h=184.8, rail scroll 651/933. 906: topbar/content 611.2 @x=280, article 563.2 @x=304, TOC display:none, rail scroll 778/933. No horizontal overflow (scrollW==clientW: 1425/1425 and 891/891). Also re-checked 1320 (content 1024, TOC visible, article still 650), 1316 (TOC hidden, article still 650) and 390 (article 335.2 @x=20). No responsive breakpoint, route or markup structure was changed.'
  - rule: 'M2 typography rendering'
    result: 'pass. --font first family changed from "Inter" to "Inter Variable" to match the reference computed stack head ("Inter Variable", "SF Pro Display", -apple-system…); later fallbacks unchanged. Sizes, weights, letter-spacing, antialiased + optimizeLegibility untouched. Reference feature settings "cv01","ss03" were measured to have no effect on available local fonts, so no fake feature was added.'
  - rule: 'M2 sidebar rows, icons and state weight'
    result: >-
      pass, with one measured correction of a previous invention. Reference measurements: ordinary rows have 16px icons at
      opacity-driven ~#9d9ea3 (darkest 140, 131 ink px in a 16×16 box) and blue-grey 14/21 w510 text; hover raises only text
      colour to #3c4149 and icon opacity to 0.68, background stays transparent; the pattern row for the current page on
      /docs/start-guide is #282a30 text with icon opacity 1 and no left marker, while the 1px×9px #dcdbdd guide line exists
      only on nested child rows. Preview now: ordinary icon color #282a30 @0.55 (darkest 139, 117 ink px — was 217/90),
      hover colour #3c4149 + icon 0.72 with the previous #f5f4f5 row fill removed, current row #282a30 text + icon opacity 1
      with the previously invented 1px×14px marker removed (::before content "none"). Row box unchanged: 251.2×32 at x=14,
      padding 0 11 0 8, gap 12, text x=50, radius 8.
  - rule: 'M2 controls and separators'
    result: 'pass. Breadcrumb separator changed from --line-strong (#dcdbdd, sampled 220) to --muted @0.75 (sampled 134–147, matching reference 134–146). Bottom 4-link section nav no longer paints a hover background (reference footer hover bg transparent). Topbar padding 0 16 0 24 → 0 24 so the actions cluster sits 24px from the header right edge (reference: Sign up right 1400.8 vs header right 1424.8 = 24px); breadcrumbs remain at x=304. Unused --hover token removed.'
  - rule: 'M2 article heading anchor affordance'
    result: 'pass. Reference anchor icon uses fill rgb(111,110,119); preview hover colour changed from --ink to --muted. Default opacity 0 and reveal on hover/focus-within/programmatic focus unchanged (keyboard focus measured opacity 1, visible outline).'
  - rule: 'M2 right-rail TOC density'
    result: >-
      pass. Reference ul::after is a 2px×16px radius-9999px indicator vertically centred in the active item, over a 2px
      radius-9999px #e9e8ea track starting at y=112. Preview now matches: track 2px/999px, indicator 16px tall and centred
      via offsetTop + (rowHeight-16)/2, the 3px list top padding removed so the track starts at y=112. Column x=1091 sampled at
      y=112–116 and y≥136 gives #e9e8ea and y=121–133 gives #282a30 in both reference and preview. 13px/19.5px text and 27.5px
      row rhythm unchanged; TOC stays gated on width and hidden at 906.
  - rule: 'M2 illustration no longer competes with text'
    result: >-
      pass. Removed the previous hand-drawn dark SVG (interface outline + node path + dot pattern + "SAMPLE" label), which
      imitated a product screenshot and read as synthetic. Replaced by a quiet, honest placeholder: solid #0f1012 frame
      (reference artwork background sampled 16,17,19), 16:9, 12px radius, one centred label "示例图 · 非真实截图" at
      rgba(255,255,255,0.38) 12/18. Geometry unchanged (650×365.6 at 1440, 563.2×316.8 at 906); svg count inside the figure is
      now 0 and the page contains 0 <img> elements. Reference-owned artwork and logos were not copied.
  - rule: 'M3 semantics, anchors, network, keyboard, no regression'
    result: >-
      pass. h1=1, nav=4, no duplicate ids, every fragment href resolves to an existing id, 0 external href/src, 0 img,
      performance resource entries 0, robots noindex,nofollow. Keyboard/interaction re-tested after the change: search opens and
      focuses the input, filtering "复盘" leaves only the 复盘 group, Escape restores all 6 groups; copy-article shows "已复制" plus
      the live status text; heading anchor focus is visible; TOC scroll-spy marks 修改时的检查清单 with the indicator at the same
      16px height; at 390 the off-canvas menu moves -280 → 0 → -280 with aria-expanded kept in sync; prefers-reduced-motion yields
      scroll-behavior auto and 1e-05s transitions.
static_checks:
  - 'python html.parser: no tag nesting errors, no unclosed tags, h1=1, no duplicate ids, no unresolved fragments, 0 external refs, 0 img, 31 inline svg (all icon-sized), meta robots noindex,nofollow'
  - 'node --check on the extracted inline script: syntax OK'
not_run:
  - 'No build, no full test suite, no deployment, no push (out of scope and not requested); no production theme, shared CSS or SEO files touched.'
cleanup:
  - 'Ego Lite TaskSpace 9 ("linear docs polish compare") closed with task.finish({keep: []}) and verified absent from listTaskSpaces; TaskSpace 10 belongs to another session and was left alone.'
  - 'Temporary directory C:/Users/Always/AppData/Local/Temp/opencode/linear-polish-20261128 (all measurement scripts and reference/preview screenshots) deleted; no temporary scheduled task, port or config change was created.'
open_items:
  - 'H1: whether the result now feels refined/close enough to Linear. This is the user’s taste judgment; the round deliberately changed only measured deltas and did not redesign.'
  - 'CJK glyph rendering cannot match the reference exactly: Linear serves Inter Variable with cv01/ss03, the machine has no Inter font file, and external fonts are forbidden, so Chinese text falls back to Microsoft YaHei. The Latin-side stack now matches; the CJK difference is a font-availability limit, not a CSS defect this task can fix.'
  - 'The reference hero image and icons are Linear-owned copyrighted assets and were not reproduced; the preview keeps the labelled non-screenshot placeholder.'
failed_rules: []
retry_scope: []
```

## Scope held

Only `_project-ai/DELIVERABLES/linear-docs-theme-v0.html` was edited, plus this task file move and this review. The prior
task `linear-docs-theme-v0-redo` review and done states were not touched, no shared CSS, production theme or SEO file was
modified, and nothing was committed or pushed.

## What was rejected on purpose

- Redrawing the hero with "nicer" abstract graphics: forbidden by the brief and still synthetic; a quiet labelled placeholder is the honest option.
- Re-creating Linear's logo, icons or hero image: third-party assets.
- Changing spacing/typography scale, container widths, TOC breakpoint or navigation semantics to "look better": geometry and IA were already aligned and out of scope.
- Adding the reference's nested-child guide line to the sample nav: the sample navigation is flat, so the line would describe hierarchy that does not exist.
