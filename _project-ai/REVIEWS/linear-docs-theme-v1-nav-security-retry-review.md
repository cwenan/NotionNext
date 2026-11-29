# Review: Tighten remaining navigation URL edge cases

Task: `linear-docs-theme-v1-nav-security-retry`
Branch: `linear-docs-theme-v1` (baseline uncommitted; worktree `Notion_blog-linear-docs-v1`)
Type: security-hardening-retry (executor self-review; independent audit still required)

## Scope actually touched

- `themes/linear-docs/components/navData.js`
- `themes/linear-docs/components/navData.test.js`
- `_project-ai/PIPELINE/{ready→running→review}/linear-docs-theme-v1-nav-security-retry.md`
- this review file (new)

No other file modified. No branch switch, commit, merge or push. One-off
`_shim.mjs` and throwaway `_dbg*.mjs` / `_nav_probe.mjs` / `_test_copy.mjs` were
created for verification and **all deleted**.

## Fix

### M1 — reject, not trim, surrounding whitespace / control/format chars

`sanitizeHref` previously did `const value = input.trim()`, which silently
accepted `' javascript:...'` or `'/guide '` by validating a *different* string
than the one emitted. Now:

- `if (input !== input.trim()) return null` — any leading/trailing whitespace
  (space, tab, CR, LF) is rejected outright. Interior `%20` on a real segment
  (`/foo%20bar`) is unaffected and still accepted.
- Control (C0+DEL) and zero-width/bidi/format chars remain rejected via
  `UNSAFE_CHARS` (unchanged), so `/a/\u200b..` and `java\u0000script:` fail.

Ordinary valid explicit URLs (`/guide/install`, `/`, `https://good.example/path`,
`http://good.example`) are unchanged.

### M2 — bounded layered canonicalization instead of a fixed 2-pass decode

The old `hasTraversal` decoded **at most twice** then split on `/`; an 8-layer
`%2525…2e%2525…2e` survived. Replaced with `canonicalizePath(raw)`:

- Each pass calls `decodeURIComponent` **once** and compares to the previous
  string; equality means no `%XX` remains → done.
- It then re-walks the decoded string and, **only where a real `%XX` (or UTF-8
  `%XX%YY…` run) was expanded**, inspects the produced character:
  - produced char is `%` (`%25` → `%`) → that is just the next layer, kept for
    the following pass (so `%252e` becomes `%2e` then `.` across passes);
  - produced char is structural (`. / \ ? # : @`) → **reject** (ambiguous — a
    browser/router decoding again sees a separator / dot-segment);
  - produced char is ordinary text (CJK, space, `+`, …) → carry through.
- Literal source chars (real `/`, real `.`) are carried through unchanged and
  are **never** flagged — this is why safe paths with legitimate slashes/dots
  are not misrejected (the earlier draft that flagged any structural char in the
  whole decoded string was caught and corrected by the test run).
- Fail-closed bounds: invalid `%` (decodeURIComponent throws) → `null`; still
  decodable after `MAX_DECODE_PASSES = 16` layers → `null`; input longer than
  `MAX_HREF_LENGTH = 2048` rejected before any parse/decode → caps CPU.

`sanitizeHref` now inspects only the **path** (`value.split(/[?#]/)[0]`)
canonicalized once, plus rejects a canonical form starting with `//` (encoded
`/%2f%2fhost` → `//host`). Query/hash are never decoded, so `?q=a%2Fb`,
`?path=../x`, `v=1.2.3#sec.one` are preserved verbatim.

## Acceptance evidence (machine-verified)

### M1
- `' /guide'`, `'/guide '`, `'\t/guide'`, `'/guide\n'`, `'/archive?x=1#y '`,
  `' javascript:alert(1)'`, `'javascript:alert(1) '`, `'\n/guide'`,
  `'/guide\t?x=1'` → **null** (test: "rejects leading/trailing whitespace
  instead of trimming-and-accepting").
- `/foo%20bar` → `'/foo%20bar'` (unchanged, still accepted).
- `javascript:`, `data:`, `vbscript:`, uppercase/whitespace variants →
  **null** (existing + extended test).

### M2
- Programmatic `nest(layers)` builds `/<%2f×layers><%2e%2e×layers><%2f×layers>evil`;
  layers **1,2,3,8,12,32,64** → all **null** (test: "rejects arbitrarily deep
  nested percent-encoded traversal (1/2/3/8 layers)").
- Deep-`%`-tail `'/'+ '%25'×200 + '2e'` → **null** (cap / invalid-tail fail-closed).
- Mixed encoded dot/slash/backslash: `/a/%2e/..`, `/a/%2e%2f..`, `/a/..%2fb`,
  `/a%2f..%2fb`, `/%2e%2e%5cevil`, `/a/%252e%252e%255cevil`, `/a/%2e/b`,
  `/%2e%5c..%5c`, `/guide/%2e%2e%2f%2e%2e%2fevil` → **null**.
- Safe encoded Unicode / spaces preserved:
  `/category/%E6%A0%87%E7%AD%BE`, `/tag/%E5%89%8D%E7%AB%AF`,
  `/guide/%E4%B8%AD%E6%96%87/%E7%AB%A0%E8%8A%82`,
  `/category/%E6%A0%87%E7%AD%BE?sort=asc#top`, plus 4-byte
  `/guide/%F0%9F%98%80/x` → returned **verbatim**.
- Query/hash dots not misrejected: `/archive?file=a.b&path=../x`,
  `/search?q=a%2Fb`, `/archive?v=1.2.3#sec.one` → verbatim.
- Encoded host confusion `/%2f%2fevil.com` → **null**.

### M3 — regression tests added (navData.test.js)
New/updated cases: leading/trailing whitespace (9 inputs) + interior `%20`
preserved; extended dangerous-scheme list (trailing-space + mixed-case
`JaVaScRiPt:%61lert(1)`); deep-nesting 1/2/3/8/12/32/64 + deep-`%` tail; mixed
encoded dot/slash/backslash (9 inputs); safe encoded Unicode taxonomy (4 paths);
query/hash-with-dots preserved (3). Existing default-nav/footer/aria, latest-posts
validation, encoded-taxonomy `..` drop, `javascript:`/`data:`/`vbscript:`/
protocol-relative tests are all retained and still pass.

### M4 — run environment (honest)
- `node_modules/.bin/jest` **absent** (no jest installed in this worktree).
- Ran `navData.test.js` **once** via a small node describe/it/expect shim
  (temp `_shim.mjs`; it also writes a throwaway `_test_copy.mjs` next to the
  test only to add a `.js` extension to `import './navData'`, since node ESM
  needs the extension and jest does not; both removed after the run).
- Result: **19 passed / 0 failed**, single process, no full suite, no build, no
  parallel heavy work.
- `node --check navData.js` → OK; `node --check navData.test.js` → OK.

## Unresolved / notes

- Independent audit is still required per acceptance — this is a self-review; the
  auditor should re-probe deep-nesting and whitespace cases directly.
- jest / next build not runnable here (no node_modules); planner runs real jest
  at integration. The test file remains plain jest syntax.
- A design note for reviewers: the policy is **fail-closed on ambiguous encoded
  separators** rather than "decode-to-fixed-point and canonicalize". This means
  a path deliberately containing an encoded dot/slash inside a segment (e.g. a
  literal `/a/b` written as `/a%2Fb`) is rejected — acceptable because Notion
  navigation hrefs are routes, and the alternative (silent re-interpretation) is
  the exact class of bug being closed. Legitimate encoded Unicode taxonomy
  (`%E6…`) is explicitly preserved.
