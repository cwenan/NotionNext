# Review: Linear Docs 公众号关注卡片 (M1–M4)

```yaml
status: review
task_id: linear-docs-wechat-follow
task_file: _project-ai/PIPELINE/review/linear-docs-wechat-follow.md
base: 9380aa76fd4a32e267ac31c49d22cc79f53eefab
branch: linear-docs-theme-v1
delivered:
  - themes/linear-docs/components/WechatFollow.js (new)
  - themes/linear-docs/components/Sidebar.js
  - themes/linear-docs/style.js
  - public/images/wechat/guanqi-marketing.jpg (new)
scope_check: >
  Only the four listed deliverables plus this review file and the task-card move
  were written. No change to other themes, shared loaders (themes/theme.js,
  themes/theme-loaders.js), config, package.json/yarn.lock, or any already
  modified/untracked file outside the task; no branch switch, commit, merge,
  push or deployment. M5 (push + bound deployment preview) is planner-owned and
  was not performed.
```

## Files and hashes

| File | SHA256 |
| --- | --- |
| `themes/linear-docs/components/WechatFollow.js` (new) | `2b5f6f724f1148a2546b1239e630e1c421055e0b2ce6857696e4fe748be651b3` |
| `themes/linear-docs/components/Sidebar.js` | `268cf194c592b9be3e29c3324b1939ceef56097abb84772a3855e6f81fa073c9` |
| `themes/linear-docs/style.js` | `0e74163da43de22e6215911f264c1afc33e4dcb9e70bb76f0a7854333a23594e` |
| `public/images/wechat/guanqi-marketing.jpg` (new) | `c35a970b44898487aa3c2ecefbde2be4a91820895e78fb5e1715344a451b4a91` |

Image source: `C:/Users/Always/Downloads/qrcode_for_gh_7310a21bd67e_430.jpg`,
same SHA256 (`c35a970b…4b4a91`) on both sides, 40026 bytes, PIL reports
`(430, 430) RGB`. Copied bytes unchanged; the 258px variant was not used.

## M1 — placement

- `themes/linear-docs/components/Sidebar.js:157` opens `.ld-rail-body` (the
  single scrolling region), `:159` keeps the documentation `<nav
  className='ld-rail-scroll'>`, `:202` renders `<WechatFollow />` right after
  that `</nav>`, and `:206` starts the pinned footer `<nav
  className='ld-rail-footer'>`. So the card is after every nav group and before
  the bottom quick links.
- `themes/linear-docs/style.js:241` gives `.ld-rail-body` `flex:1 1 auto;
  min-height:0; overflow-y:auto` and `:255` makes `.ld-rail-scroll` `flex:none`,
  so the card is reached by scrolling the rail (desktop column and mobile
  drawer both reuse this markup/CSS). Footer stays `flex:none` (`:440`).
- No article, prose, TOC, topbar or global-theme rule was touched; the only
  style edit is the rail-scroll block above plus the new `.ld-wechat*` rules
  (`style.js:241–309`).

## M2 — image / no side effects

- `WechatFollow.js:9` uses the local path `/images/wechat/guanqi-marketing.jpg`;
  no `http(s)` URL, fetch, script, cookie or analytics anywhere in the new file.
- `WechatFollow.js:23-25` keeps `width={430} height={430}` and alt
  `观棋marketing 微信公众号二维码`, so intrinsic size and square aspect are
  preserved; CSS (`style.js:296`) only scales the frame to 160×160 without
  cropping, so the
  source's built-in white border stays visible. `loading='lazy'` keeps it from
  loading until the rail is scrolled on short screens.
- No unlock/login/payment/statistics code, no config key, no dependency, no
  external request added.

## M3 — copy and interaction

- `WechatFollow.js:13` `关注公众号`, `:14` `观棋marketing`, `:29`
  `微信扫码关注 / 长按识别`.
- The QR is wrapped in a real link (`WechatFollow.js:15-19`) to the same local
  JPG with `target='_blank' rel='noopener noreferrer'`, so clicking opens the
  original image locally; it is keyboard focusable and has an explicit
  `:focus-visible` outline (`style.js:292`), plus the theme-wide focus rule at
  `style.js:75`.

## M4 — tokens / responsiveness / checks

- Card uses only existing tokens: `--ld-line`, `--ld-surface`,
  `--ld-radius-card`, `--ld-ink`, `--ld-muted`, `--ld-bg`; 14px margins match
  nav rows, so the 280px rail keeps a 252px card and 160px QR with no
  horizontal overflow. Rail scroll region keeps `overscroll-behavior: contain`.
- `./node_modules/.bin/eslint themes/linear-docs/components/Sidebar.js themes/linear-docs/components/WechatFollow.js themes/linear-docs/style.js`
  → exit 0, **0 errors**, 2 warnings, both `@next/next/no-img-element`
  (Sidebar.js:109 is the pre-existing brand icon; WechatFollow.js:21 is the
  intentional local QR `<img>`).
- `./node_modules/.bin/jest themes/linear-docs/components/navData.test.js --runInBand`
  → **1 suite / 25 tests passed**, 0 failed, 2.5s. Run sequentially (one Jest
  process, after ESLint); no full suite, build, server or browser was started.

## Not done / unresolved

- **M5 is untouched**: no commit/push and no deployment preview, per dispatch.
  Planner must handle remote target/branch rules and report remote SHA, deploy
  URL and HTTP status.
- **H1 remains human**: actual on-deploy QR scan, card size/position judgement.
  This review claims no visual/scan verification beyond markup and CSS facts.
- Warnings above are warnings only; the project lint config treats
  `no-img-element` as warn and the theme already ships a static `<img>`.
- No temp files, servers or tasks were created; no write permissions or
  worktrees to release beyond stopping edits on this branch.
