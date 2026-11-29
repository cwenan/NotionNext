# Review: linear-docs-theme-v1-nav-emoji-index-fix

```yaml
task_id: linear-docs-theme-v1-nav-emoji-index-fix
status: awaiting-independent-audit
deliverables:
  - themes/linear-docs/components/navData.js
  - themes/linear-docs/components/navData.test.js
  - _project-ai/PIPELINE/review/linear-docs-theme-v1-nav-emoji-index-fix.md
checks:
  - rule: M1 — decoded code points (incl. surrogate pairs) mapped to their source `%XX` run; never skips subsequent encoded source chars
    result: pass
  - rule: M2 — reject emoji/supplementary Unicode before encoded `/ . \ ? # : @`; exact auditor repros + mixed multi-byte + literal controls
    result: pass
  - rule: M3 — safe percent-encoded Chinese/emoji without structural suffix preserved; prior protection intact
    result: pass
  - rule: M4 — navData.test.js once (shim; jest absent) + node --check; no build/full suite
    result: pass
failed_rules: []
retry_scope: []
notes:
  - Executor self-review; independent auditor should replay exact repros.
  - jest not installed; ran via minimal describe/it/expect shim in temp dir once.
```

## Root cause (confirmed)

In `canonicalizePath` the per-character attribution walk kept two cursors:

```js
let di = 0 // index into decoded
let ci = 0 // index into current (source)
```

For a source `%XX` run it computed `runLen` correctly from the code point
(12 / 9 / 6 / 3) and advanced `ci += runLen`, but advanced the decoded cursor with
`di += 1`. For a supplementary code point (emoji, e.g. U+1F600) `decoded` holds a
**surrogate pair = 2 UTF-16 units**, while the source run is 12 chars. Advancing
`di` by only 1 leaves `di` on the low surrogate while `ci` already points at the
*next* encoded unit — the two cursors desync. The next iteration sees
`current[ci] === '%'`? No: the stale low surrogate is treated as a "literal
source char" (`di += 1, ci += 1`), consuming one `%` of the following encoded run
as ordinary text, so the structural char it encodes (`/ . \ ? # : @`) is never
tested against `STRUCTURAL` and the link is accepted.

Traced behaviour before the fix (real module):

```
/%F0%9F%98%80%2fabc    => "/%F0%9F%98%80%2fabc"   (accepted — bug)
/%F0%9F%98%80%2e%2e/x  => "/%F0%9F%98%80%2e%2e/x" (accepted — bug)
/%F0%9F%98%80%5cx      => "/%F0%9F%98%80%5cx"     (accepted — bug)
/%F0%9F%98%80%3f       => accepted ; %23 accepted  (bug)
```

(`/%F0%9F%98%80` alone and encoded Chinese already behaved correctly, so the
regression is exactly "supplementary Unicode *before* an encoded structural char".)

## Fix (targeted, root-cause only)

`themes/linear-docs/components/navData.js`, inside `canonicalizePath`'s while loop,
the `current[ci] === '%'` branch. No other logic changed.

```js
const cp = decoded.codePointAt(di)
const utf16Len = cp > 0xffff ? 2 : 1
// 1/2/3/4 UTF-8 bytes → 3/6/9/12 source chars (`%XX` each).
const runLen = cp > 0xffff ? 12 : cp > 0x7ff ? 9 : cp > 0x7f ? 6 : 3
const produced = String.fromCodePoint(cp)
...
di += utf16Len
ci += runLen
```

Why this is the whole fix:

- The decoded cursor now advances by the **code point's UTF-16 length** (2 for a
  surrogate pair, 1 otherwise) in lockstep with the source cursor skipping the
  full `%XX` run length. Both cursors stay aligned to the same code point, so
  every encoded unit that follows is evaluated against `STRUCTURAL`.
- `String.fromCodePoint(cp)` replaces `decoded.slice(di, di + 1)`, which for a
  surrogate pair yielded a **lone high surrogate** — a correct code point is now
  what gets attributed to the run and appended to `nextLayer`.
- The `runLen` derivation is unchanged in outcome for 1–4 byte sequences
  (explicit `> 0x7f ? 6` branch makes ASCII's 3 vs multi-byte 6/9/12 unambiguous),
  so ASCII / 2-byte / 3-byte attribution is byte-identical to before; only the
  4-byte (supplementary) case moves `di` by 2 instead of 1.
- `%` (from `%25`) and the source literal-char branch are untouched, so layer
  continuation (`%25…`) and plain-character passthrough behave as before.

Nothing was rewritten beyond this branch. The `//` collapse check, traversal
segments, `UNSAFE_CHARS` decoded-layer check, bounds (`MAX_HREF_LENGTH`,
`MAX_DECODE_PASSES`), external protocol policy and query/hash handling are all
unchanged.

## Acceptance evidence (machine-verified)

All probes ran against a **copy** of the edited `navData.js` as ESM
(`navData_fixed.mjs`) so as not to disturb the repo during exploration; the final
suite run copied the exact repo file.

### M1 / M2 — exact auditor repros + related Unicode boundary probes

Rejected (→ `null`):

| input | encodes |
|---|---|
| `/%F0%9F%98%80%2fabc` | 😀 + `%2f` (auditor repro) |
| `/%F0%9F%98%80%2e%2e/x` | 😀 + `%2e%2e` (auditor repro) |
| `/%F0%9F%98%80%5cx` | 😀 + `%5c` |
| `/%F0%9F%98%80%3f` / `%23` / `%3a` / `%40` | 😀 + `? # : @` |
| `/%F0%9F%98%80%F0%9F%98%81%2f` | two emoji then `%2f` |
| `/%F0%9F%9A%80%2f%2e%2e` | 🚀 + `%2f%2e%2e` |
| `/%F0%9F%98%80%252f` / `%252e%252e` | 😀 + double-encoded `/` / `..` |
| `/%E6%A0%87%E7%AD%BE%2f..` | 标签 + `%2f` |
| `/%E4%B8%AD%E6%96%87%2e%2e` / `%3f` | 中文 + `%2e%2e` / `%3f` |
| `/%F0%9F%98%80%E2%80%8B` | 😀 + encoded ZWSP |
| `/%F0%9F%98%80%00` | 😀 + `%00` |

Preserved verbatim (safe, no structural suffix):

| input | notes |
|---|---|
| `/%F0%9F%98%80` | 😀 only |
| `/%F0%9F%98%80/abc` | 😀 + literal `/` |
| `/%F0%9F%98%80%F0%9F%98%81` | two emoji |
| `/%F0%9F%98%80%20x` | 😀 + encoded space (non-structural) |
| `/😀/abc/中文` | literal emoji + Chinese |
| `/%E6%A0%87%E7%AD%BE` / `/%E4%B8%AD%E6%96%87/%E7%AB%A0%E8%8A%82` | encoded Chinese taxonomy |
| `/category/%E6%A0%87%E7%AD%BE?sort=asc#top` | encoded Chinese + query/hash |
| `/a%20b/%E6%A0%87` | ascii `%20` + Chinese |

### M3 — prior protection intact

The full existing suite (all traversal/encoded-format/surrogate/unicode/external
tests) passed unchanged — see M4 count. Specifically still rejected:
`/%E2%80%8B`, `%00/%1F/%7F`, double-encoded ZWSP, bidi, 18-layer fail-closed,
nested `%2e%2e%2f`, `//host`, `javascript:`/`data:`/`vbscript:`, whitespace,
`%C2%80`-class unchanged (out of scope, as before).

### M4 — run environment (honest)

- `node_modules/.bin/jest` **absent** (no jest in this worktree) — no `npm install`
  attempted.
- `navData.test.js` run **once**, single process, via a minimal
  `describe/it/expect` shim in a temp dir; the test file's `from './navData'`
  import rewritten to `./navData.mjs` (repo test file untouched by the shim) and
  `navData.mjs` is an exact copy of the edited repo file.
  Result: **25 passed / 0 failed** (22 pre-existing + 3 new tests).
- `node --check themes/linear-docs/components/navData.js` → OK.
- `node --check themes/linear-docs/components/navData.test.js` → OK.
- No build, no full suite. No other test/full-suite was running when the single
  shim run executed.

### Tests added to navData.test.js

Three focused cases, appended before `accepts valid same-origin paths…`:

- `rejects supplementary Unicode (emoji) before encoded structural chars` — the
  exact auditor repros plus `%5c %3f %23 %3a %40`, two-emoji, `%252f`,
  `%252e%252e`.
- `rejects multi-byte CJK before encoded structural chars` — 标签/中文 + encoded
  `/ .. ?`.
- `preserves safe emoji and Chinese paths with no structural suffix` — emoji-only,
  emoji+literal slash, two emoji, emoji+`%20`, literal emoji+Chinese, encoded
  Chinese + query/hash.

## Scope touched

- `themes/linear-docs/components/navData.js` (canonicalizePath loop only)
- `themes/linear-docs/components/navData.test.js` (3 new tests)
- `_project-ai/PIPELINE/ready→review/linear-docs-theme-v1-nav-emoji-index-fix.md` (status → review, moved to `review/`)
- this review file (new)

No other file modified. No branch switch / commit / merge / push. Temp shim,
test copy, module copy and probe scripts lived under
`C:/Users/Always/AppData/Local/Temp/opencode/navemoji/` and `/tmp/`; **all
deleted** (temp dir verified gone).

## Unresolved / notes for auditor

- Independent audit still required per M4 — this is the executor self-review.
  Replay exactly `sanitizeHref('/%F0%9F%98%80%2fabc')` (expect `null`) and
  `sanitizeHref('/%F0%9F%98%80%2e%2e/x')` (expect `null`), plus the preserved
  safe cases above.
- Pre-existing, **separate** observation (not the root cause of this task, and
  out of scope): the source-level literal-`\` guard covers literal backslash
  only; `%5c` relies on `canonicalizePath`'s `STRUCTURAL` set (which does reject
  the non-supplementary `%5c` correctly — `/a%5cx` → `null`). The emoji+`%5c`
  bypass this task closes was purely the index-desync path; no backslash-set
  change was made.
- `%C2%80` (C1 controls) remain outside `UNSAFE_CHARS` — unchanged, flagged
  previously; not part of this task.
