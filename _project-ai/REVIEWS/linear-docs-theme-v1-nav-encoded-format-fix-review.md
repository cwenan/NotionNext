# Review: linear-docs-theme-v1-nav-encoded-format-fix

```yaml
task_id: linear-docs-theme-v1-nav-encoded-format-fix
status: accepted
deliverables:
  - themes/linear-docs/components/navData.js
  - themes/linear-docs/components/navData.test.js
  - _project-ai/PIPELINE/review/linear-docs-theme-v1-nav-encoded-format-fix.md
checks:
  - rule: M1 — reject decoded C0/DEL/zero-width/bidi/format after each decode layer, keep valid Chinese
    result: pass
  - rule: M2 — tests for encoded ZWSP/bidi/C0/DEL, safe Chinese, and via customMenu/latestPosts
    result: pass
  - rule: M3 — fail-closed length + decode-pass bounds preserved and documented; bounded work noted
    result: pass
  - rule: M4 — targeted navData.test.js once (shim, jest absent) + node --check; no build/full suite
    result: pass
failed_rules: []
retry_scope: []
notes:
  - Self-review by executor; independent audit should replay encoded-format probes.
  - jest not installed in worktree; ran via minimal describe/it/expect shim in a temp dir.
```

## Scope actually touched

- `themes/linear-docs/components/navData.js`
- `themes/linear-docs/components/navData.test.js`
- `_project-ai/PIPELINE/ready→running→review/linear-docs-theme-v1-nav-encoded-format-fix.md`
- this review file (new)

No other file modified. No branch switch, commit, merge or push. Temporary shim,
runner, test-copy and probe files were created under
`C:/Users/Always/AppData/Local/Temp/opencode/navtest/` and **all deleted** after
the run (verified gone).

## Fix

`canonicalizePath` re-checked structure but never re-ran `UNSAFE_CHARS` on the
*decoded* layer. The only control/format check lived in `sanitizeHref` against the
source string, where UTF-8 control/format chars appear only as innocent `%XX`
text. So `/%E2%80%8B` (U+200B) etc. bypassed the policy and were emitted verbatim
(the auditor's reproduced gap).

Added, right after `decoded = decodeURIComponent(current)` and before the
per-character `%XX` attribution walk:

```js
if (UNSAFE_CHARS.test(decoded)) return null
```

Consequences:

- Any layer whose decode produces a C0/DEL (`\u0000-\u001f\u007f`), zero-width
  (`\u200b-\u200f`), bidi (`\u202a-\u202e`), word-joiner (`\u2060-\u2064`) or
  `\ufeff` char is rejected — the **same** `UNSAFE_CHARS` set, no new policy
  invented.
- It runs on the produced/decoded string only; literal source chars are not
  affected, and legitimate encoded Unicode (CJK, emoji) does not match the
  regex, so safe paths are preserved verbatim.
- Multi-layer cases (`/%25E2%2580%258B` double-encoded) are caught on the layer
  where U+200B actually appears.

### URL API note (confirmed)

`new URL('/%E2%80%8B', base).pathname` keeps `/%E2%80%8B` as percent-encoding
(did not decode to a path that leaks the raw char); browsers percent-encode these
in the path, so the *original* `sanitizeHref` returned the encoded string
unchanged and downstream rendering/decoding could surface the ZWSP. The fix
rejects at the canonicalization stage regardless of what `pathname` does. C0/DEL
such as `%00`,`%1F`,`%7F` also stay percent-encoded in `pathname`; all are now
rejected by the decoded-layer check. (`%C2%80` — U+0080 C1 control — is **outside**
the existing `UNSAFE_CHARS` policy and was intentionally not added to stay within
"same policy"; see unresolved note.)

### M3 — bounds unchanged, documented

- `MAX_HREF_LENGTH = 2048`: longer inputs rejected before any parse/decode.
- `MAX_DECODE_PASSES = 16`: a payload still decoding after 16 layers → `null`
  (fail closed). Verified deterministically with an 18-layer-wrapped ZWSP that
  never resolves within the cap → `null`.
- These are **bounded-work fail-closed limits, not DoS defects**. This is
  explicitly **not** unlimited-depth normalization: depth beyond 16 layers is
  rejected, not normalized.

## Acceptance evidence (machine-verified)

### M1 — direct probes
`sanitizeHref` now returns `null` for: `/%E2%80%8B`, `/%E2%80%AE`, `/%00x`,
`/%1F`, `/%7F`, `/%25E2%2580%258B` (double-encoded), triple-encoded
`/%2525E2%252580%25258B`, and the 18-layer wrap. Safe `/…%E6%A0%87%E7%AD%BE`
and `/…%E4%B8%AD%E6%96%87/%E7%AB%A0%E8%8A%82` returned **verbatim**.

### M2 — tests added in navData.test.js
- `rejects percent-encoded control / zero-width / bidi / format chars`: U+200B,
  U+200C, U+200D, U+200E, U+200F, U+202E, U+202D, double-encoded U+200B, U+FEFF,
  U+2060, `%00`, `%1F`, `%7F`, and encoded ZWSP before traversal → all `null`.
- `fails closed when encoding depth exceeds the decode-pass bound`: 18-layer ZWSP
  → `null`.
- `drops percent-encoded format chars through customMenu and latestPosts`:
  customMenu submenus with `%E2%80%8B`/`%E2%80%AE`/`%7F` dropped, `/guide/install`
  kept; latestPosts ZWSP/bidi dropped, safe encoded Chinese `/<中文>/post` kept.
- Existing `preserves safe percent-encoded Unicode taxonomy paths` unchanged.

### M4 — run environment (honest)
- `node_modules/.bin/jest` **absent** (no jest installed in this worktree).
- Ran `navData.test.js` **once** via a minimal describe/it/expect shim (temp dir,
  test copy imports `./navData.mjs` only to satisfy node ESM extension rules;
  repo file/test untouched by the shim). Result: **22 passed / 0 failed**, single
  process.
- `node --check navData.js` → OK; `node --check navData.test.js` → OK.
- No build, no full suite, no parallel heavy work. (Confirmed no other node test
  processes were running before the run.)

## Unresolved / notes

- Independent audit still required per M4 — this is the executor self-review; the
  auditor should replay encoded-format probes directly.
- `%C2%80` (C1 controls, U+0080–U+009F) are **not** in `UNSAFE_CHARS` and remain
  accepted (percent-encoded). Out of scope: task said "matching the existing
  UNSAFE_CHARS policy". Flag for planner if C1 expansion is wanted.
- Policy is fail-closed on ambiguous encoded separators (unchanged) and bounded to
  16 decode passes (fail closed beyond) — not unlimited-depth normalization.
- Real jest runs at planner integration; test file remains plain jest syntax.
