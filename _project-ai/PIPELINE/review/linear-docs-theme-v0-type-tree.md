# Task: Refine typography and navigation hierarchy

```yaml
id: linear-docs-theme-v0-type-tree
type: visual-prototype-refinement
goal: Address the user's identified roughness source: local font fallback and missing small tree-style hierarchy cues in the left navigation, while preserving the existing Linear Docs-like shell and link semantics.
priority: high
inputs:
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
  - _project-ai/REVIEWS/linear-docs-theme-v0-refine-2-review.md
  - User feedback: font appears to be key; add the restrained parent/child connector treatment shown in the supplied Start Guide screenshot.
  - Local font inventory: no Inter font files; Anthropic OTFs exist but have no project-local license notice and must not be reused for this preview.
  - 'User override 2026-11-28 (supersedes the "system-only" wording below): do not accept this machine''s installed fonts as the target. English must genuinely load Inter and Chinese must prefer Noto Sans SC, reusing the project''s existing font provider (conf/font.config.js FONT_URL / WebFontLoader) or a restricted Google Fonts CSS import for this preview. Font network requests (font CSS and font files only) are now explicitly authorised; record source, licence and request count. Other external requests stay forbidden. Anthropic OTFs stay forbidden.'
deliverables:
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
acceptance:
  - '模型可验 M1 (amended per user override): Reinspect the actual computed/loaded fonts in the local browser. English must render with a genuinely loaded Inter and Chinese with a genuinely loaded Noto Sans SC (loaded faces or platform-font evidence, not a system fallback that only looks like Inter), reusing the repo font provider / Google Fonts CSS. Font CSS and font files are the only permitted external requests; record source, licence and request count. Do not use the unlicensed Anthropic OTF files. Keep Chinese readable and Latin/CJK proportions calm and deliberate; preserve the established type scale unless measurement requires a small correction. Document the fallback when the font CSS cannot load.'
  - '模型可验 M2: Add a restrained tree-navigation cue to the existing grouped rail: a visually clear parent/group row, child indentation, and thin neutral vertical/turn connectors similar to the supplied screenshot. Do not fabricate new routes, remove links, replace semantic nav/list structure, or turn decorative connectors into interactive elements. Keep current active, hover, focus, search filtering, mobile drawer, and bottom navigation behavior.'
  - '模型可验 M3 (amended per user override): Preserve shell geometry, content article/TOC geometry, color palette, noindex, sample labels, anchors, and keyboard contracts. External resources are limited to the authorised font CSS/font files (no other hosts, no scripts, no images). Validate 1440x900, 906x1026, and 390x844 with no horizontal overflow; verify sidebar connectors do not overlap text or clip at scroll boundaries.'
  - '必须人验 H1（判断）: User decides whether typography now feels refined and whether the tree hierarchy matches the supplied reference closely enough.'
limits:
  max_turns: 3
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
task_id: linear-docs-theme-v0-type-tree
blocked: none
files_changed:
  - _project-ai/DELIVERABLES/linear-docs-theme-v0.html
summary: >
  M1: the previous stack declared Inter first but nothing loaded it, so text silently fell back to this
  machine's faces; a canvas probe showed Inter resolving to a missing-family width (1031.6 = generic), and
  the 510/590 weights snapped to 400/700. The preview now loads real webfonts from the same provider already
  listed in conf/font.config.js FONT_URL: Inter (variable wght 100-900) + Noto Sans SC (variable wght
  100-900), both SIL OFL 1.1. Evidence: 1 Inter face + 13 Noto faces report status=loaded, and CDP platform
  fonts for a mixed node list Inter (12 Latin glyphs, isCustomFont) plus Noto Sans SC (4 CJK glyphs). Ink and
  advance measurements separate 400/510/590/700, so the variable axes apply; no system font is pretending to
  be Inter. Offline (font CSS blocked) the stack degrades to the system families with identical page height
  and geometry.
  M1 request count (corrected 2026-11-28): 1 CSS request + 14 font-file requests actually made; the served
  CSS declares 108 @font-face blocks (Inter 7 subsets, Noto Sans SC 101) of which 14 are loaded, so the face
  count is a declaration count, not a request count. The 6 unused Inter subsets are never fetched; a
  latin-only re-declaration was measured identical (advance 1067.72, fonts.check true) but was not applied,
  because the URL stays as authored.
  M2: the existing group label is the parent row and the existing list its children; children are indented by
  8px of list padding and joined by one 1px --line spine plus a 10px per-row turn, both CSS pseudo-elements
  with pointer-events none. No href, list, nav, route, icon, or script changed. Filtered rail rechecked with 0
  hits ("ad") and 1 hit ("复盘"): hidden groups are display:none so their ::after paints nothing, a
  non-hidden group with all rows hidden collapses to its label with a 0px spine, single-hit groups keep a
  spine ending at the last row, ESC restores 6 groups / 17 links.
  M3: geometry, palette, type scale and behaviour are unchanged at 1440x900 / 906x1026 / 390x844
  (scrollWidth == clientWidth, 0 overflowing nodes); the only external requests are the font CSS and its
  font files. Validation recorded in _project-ai/REVIEWS/linear-docs-theme-v0-type-tree-review.md.
```
