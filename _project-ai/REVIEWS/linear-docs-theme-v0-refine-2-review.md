# Review: refine-2 — remove remaining rough prototype cues

```yaml
task_id: linear-docs-theme-v0-refine-2
reviewer: executing agent self-verification (ego-browser geometry/pixel + interaction checks on the local file)
status: model-verifiable pass (M1–M3); H1 pending user judgment
deliverables:
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
method: >
  The deliverable was opened as file:// in Ego Lite at 1440×900, 906×1026 and 390×844 (device scale 1, dpr 4 zooms for
  icon inspection). Before the edit the same three viewports were measured for the baseline geometry recorded by the
  previous polish review; after the edit the same measurements were re-taken and diffed. No reference site was re-fetched;
  this round removed an invented element instead of matching new measured deltas.
checks:
  - rule: 'M1 no fabricated cover, media region optional'
    result: >-
      pass. The 650×365.6 figure (baseline y=305.6, solid #0f1012 16:9 frame plus a centred label) is gone: after the
      edit the document contains 0 <figure>, 0 <img>, 0 [role=img], 0 nodes painting rgb(15,16,18) larger than 40px tall,
      and 0 aria-label/alt/figcaption text mentioning 占位/封面/示例图/非真实截图. Media CSS is reduced to an opt-in
      `.article-col img` rule (block, max-width 100%, margin 20px 0, 12px radius); nothing renders without a real asset.
      Positive control (inserting a 650×366 img into the article in-memory, then reloading): img renders 650×366 with
      border-radius 12px, the first section moves 341.6 → 727.6, and after reload the page returns to 341.6 with 0 img —
      i.e. the region only exists when an asset exists.
  - rule: 'M1 no-cover layout is typography-first and starts naturally'
    result: >-
      pass. At 1440 the article now reads h1 y=112 (650×36) → lede y=172 → sample notice y=236 → first section y=341.6,
      a 56px gap after the notice which is the article's own h3/h2 top margin; at 906 the same rhythm (notice y=236,
      first section y=341.6); at 390 notice y=234 → first section y=363.6 (the 390 page height 2113 originally recorded is the
      overlay-scrollbar rendering; the classic-scrollbar rendering reflows to 375 wide / 2185 tall - see the
      measurement note below). Page height drops by exactly the removed block
      (1440: 2157 → 1771; 906: 2177 → 1841; 390: 2329 → 2113), and pixel stats over the old cover band
      (1440: x364 y305 650×366) show dark-pixel share 0.612% (antialiased heading/text only) instead of a solid fill.
  - rule: 'M2 wordmark: no pseudo-Linear or fabricated brand mark'
    result: >-
      pass. Local asset check: public/brand/notionnext-logo.svg (project logo, wrong identity for this fictional blog),
      public/favicon.svg and public/avatar.svg (48px SVG wrapping a base64 PNG, unusable as a 20px line mark),
      public/images/starter/logo/*.svg (third-party template logos, not this project's), public/svg/*.svg (social brand
      icons only); no general-purpose icon set is installed (node_modules absent). Nothing suitable and legally
      appropriate, so no mark was substituted. The fabricated mountain-line "logo" (20×20 hand-drawn path plus 1px
      divider) was deleted; the header is now the native text wordmark 山径笔记 at x=24 (17px/27.2 w510, unchanged) with
      the 示例 tag at x=103.2 — brandbar stays 279.2×64 and its bottom border is unchanged.
  - rule: 'M2 rail icons: quiet, consistent, semantically honest'
    result: >-
      pass. One semantic error was fixed: 工具与流程 used a heart glyph (a like/favourite symbol with no relation to
      tools). It is replaced by a neutral two-slider glyph in the same 16px / 1.3 stroke system as its neighbours
      (baseline icons are 16px with 1.3–1.4 strokes; all 30 remaining svg nodes measure ≤16px, bigSvg=0). No new icon
      family, no third-party icon path, no invented detail was introduced; the other 20 rail/footer glyphs were left
      untouched because they were already consistent and semantically plausible. Row geometry is unchanged (row 32px,
      text x=50, icon 16px at x=22, gap 12).
  - rule: 'M2 sample data visibly marked'
    result: >-
      pass. 示例 tag in the header, 排版示例 notice above the first section (copy adjusted from 正文与图片 to
      正文与站点信息 because the page now has no image), （示例） labels on 归档 / 关于本站 / 联系, title and meta
      description still say 示例 / 虚构. The removed placeholder was the only unlabelled-looking dark mass.
  - rule: 'M3 geometry, palette, type scale unchanged'
    result: >-
      pass, measured before/after at identical viewports. 1440×900: rail 280×900, brandbar 279.2×64, topbar 280,0
      1144.8×64, content 1024 at x=340.4 (padding 112/24/48, gap 76), article 650 at x=364.4, TOC 250 at x=1090.4,
      h1 650×36 at y=112, footer x=364.4. 906×1026: topbar/content 611.2 at x=280, article 563.2 at x=304, TOC
      display:none, gap 0, rail scroll 778/933. 390×844: topbar 375.2, content padding 88/20/40, article 335.2 at
      x=20, TOC none, rail off-canvas at x=-280, measured in the classic-scrollbar emulation (layout viewport 375 - see
      the measurement note below). All three report scrollWidth == clientWidth (1425/1425, 891/891, 375/375),
      maxNonFixedRight ≤ clientWidth + 0.4 and 0 non-fixed nodes crossing the right edge. Tokens --bg/--ink/--body/--muted/--line/--surface and the
      15/24 base, 32/36 h1, 24/32 h2, 20/32 h3, 14/21 rail, 13/19.5 TOC sizes are untouched; only the now-unused
      --line-strong and the dead .figure/.figure-frame/.figure-tag/brand-mark/brand-divider rules were removed.
  - rule: '390×844 viewport measurement note (auditor reconciliation)'
    result: >-
      not a defect; measurement-convention difference only. Reported discrepancy: an auditor session saw innerWidth=390
      but clientWidth=scrollWidth=375 and article 335.2, while this record says article 350.4 and scrollWidth/clientWidth
      390. Reproduced once in Ego Lite on the local file with CDP Emulation.setDeviceMetricsOverride at 390×844,
      deviceScaleFactor 1: (a) mobile=false (desktop classic scrollbars) gives innerWidth 390, clientWidth
      scrollWidth 375, article-col 335.2 at x=20, scrollHeight 2185, maxNonFixedRight 375.2 - the vertical scrollbar
      consumes 15px, and 375 − 40px content padding = 335.2 exactly, so there is no horizontal overflow;
      (b) mobile=true (mobile overlay scrollbars) on the same page gives innerWidth 390, clientWidth scrollWidth 390,
      article-col 350.4 at x=20, scrollHeight 2113, matching the original numbers value for value. A 375-wide control
      confirms the formula: mobile=true → client 375 / article 335.2; mobile=false → client 360 / article 320.
      viewport meta is width=device-width, initial-scale=1; the article width is purely the layout-viewport width
      minus the .content side padding, and html/body overflow is visible (no horizontal scrolling container
      masking overflow);
      scrolling container hiding overflow). At 390 CSS px the delivery target is article 350.4 (mobile/overlay
      scrollbar) or 335.2 (classic 15px scrollbar); both fit inside the layout viewport with no horizontal overflow,
      and the records above now carry the classic-scrollbar figures for the checks that used that convention.
  - rule: 'M3 routes, semantics, SEO, network'
    result: >-
      pass. Same 10 distinct fragment hrefs (#about #archive #article-body #checklist #contact #overview #steps
      #structure #summary #top), 37 fragment links, 24 ids, 0 duplicate ids, 0 unresolved fragments; h1=1, nav=4,
      article[aria-labelledby=article-title] resolves; every aria-controls/aria-labelledby/aria-describedby IDREF
      resolves (0 problems); 0 external href/src, 0 CSS url(), 0 <img>, performance resource entries 0;
      meta robots = noindex, nofollow; title/description unchanged apart from the word 图片→站点信息 inside the notice.
  - rule: 'M3 keyboard and interaction contract'
    result: >-
      pass. Tab order starts at the skip link (focus ring visible, slides to top 10, Enter lands on #article-body), then
      brand → search toggle → rail rows. Search opens with aria-expanded=true, focuses #siteSearch, filtering "复盘"
      leaves only the 复盘 group (周复盘/月复盘), Escape restores 6 groups / 17 links and returns focus to the toggle.
      Heading anchor focus after 150ms transition is opacity 1 with a 2.4px outline; all 5 heading anchors resolve.
      Copy-article shows 已复制 plus the aria-live status text. TOC scroll-spy sweep (scrollY 0/200/400/600/800)
      marks 概览/概览/文章如何组织/三个可操作的步骤/三个可操作的步骤 exactly by the scrollY+320 rule; indicator is
      2px wide, 16px tall, centred within the active 27.5px row (offset 0.25–0.75px). At 390 the menu moves
      -280 → 0 → -280 with aria-expanded and backdrop in sync for both backdrop click and Escape, focus returning to
      #menuToggle; body overflow returns to visible and horizontal overflow stays 0. prefers-reduced-motion yields
      scroll-behavior auto and 1e-05s transitions.
static_checks:
  - 'python html.parser: no nesting errors, no unclosed tags, h1=1, nav=4, 24 ids, no duplicate ids, 0 unresolved fragments, 0 external refs, 0 css url(), 0 img, 0 figure, 0 role=img, 30 inline svg all ≤16px, robots noindex,nofollow, 0 hits for 示例图/非真实截图/占位/figure-frame/brand-mark/brand-divider'
  - 'node --check on the extracted inline script: syntax OK'
visual_evidence:
  - '1440×900 / 906×1026 / 390×844 screenshots after the edit: article opens with title, lede, sample notice, then first section; no dark band, no empty 16:9 hole, no fabricated logo'
  - 'dpr-4 crops of the brandbar and the rail confirm the text wordmark and the replacement sliders glyph render cleanly at 16px and match the neighbouring stroke weight'
not_run:
  - 'No build, no full test suite, no deployment, no push (out of scope). No reference-site re-fetch: this round removed an invented element, it did not chase new measured deltas. Only one browser session and one HTML parse were run; no parallel heavy job.'
cleanup:
  - 'Ego Lite TaskSpace 12 ("linear refine2 cover removal") closed with task.finish({ keep: [] }).'
  - 'Temporary directory C:/Users/Always/AppData/Local/Temp/opencode/linear-refine2-20261128 (scripts, screenshots) deleted; no scheduled task, port or config change was created.'
open_items:
  - 'H1: whether the sample identity and remaining fictional content still look unfinished now that the black block is gone. That is the user''s taste judgment.'
  - 'The preview has no real cover asset by design (fictional article, no licensed image); the optional .article-col img path is proven by an in-memory control, not by shipped media.'
  - 'Rail glyphs remain hand-drawn inline SVG (16px, 1.3–1.4 stroke). They are now semantically checked and consistent, but a real product would ship a designed icon set; that would be a new asset decision, outside this task.'
failed_rules: []
retry_scope: []
```

## Scope held

Only `_project-ai/DELIVERABLES/linear-docs-theme-v0.html`, the task file move and this review were touched. The existing
uncommitted polish changes in the same HTML were preserved (the diff is additive to them, not a rewrite); no other file,
no shared CSS, theme or SEO code was modified, and nothing was committed or pushed.

## What was rejected on purpose

- Drawn stand-in artwork, a generic gradient block, or a "coming soon" card in place of the cover: all remain invented media.
- Copying `public/brand/notionnext-logo.svg` or a starter-template logo as the sample blog's mark: wrong identity, and reusing it would still be a fabricated blog brand.
- Rebuilding the rail icon set from a new icon library: no icon dependency is installed locally, and importing one would add third-party assets the task does not license or need.
- Changing type scale, container widths, TOC breakpoint, routes or interactions to "look more finished": those were already aligned and out of scope.
