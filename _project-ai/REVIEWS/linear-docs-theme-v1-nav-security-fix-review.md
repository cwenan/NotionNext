# Review: Validate navigation hrefs safely

Task: `linear-docs-theme-v1-nav-security-fix`
Branch: `linear-docs-theme-v1` (baseline uncommitted implementation)
Type: security-fix (executor self-review; independent audit still required)

## Scope actually touched

- `themes/linear-docs/components/navData.js`
- `themes/linear-docs/components/navData.test.js`
- `_project-ai/PIPELINE/{ready→running→review}/linear-docs-theme-v1-nav-security-fix.md`
- this review file

No other theme/task/preview/data/shared/SEO file was modified. No branch switch, merge, commit or push.

## Fix

Added one central `sanitizeHref(input, { allowExternal = true })` and routed **every**
data/user-provided href/slug source through it:

- `toRow` (customMenu parents, subMenus, customNav) — `href || /slug || to`.
- `latestPosts` rows (previously built its own href and bypassed `toRow`).
- categoryOptions / tagOptions `encodeURIComponent` routes (defense-in-depth, since
  `encodeURIComponent('..')` is still `..`).

`sanitizeHref` policy:

1. Reject non-string / empty / whitespace-only.
2. Reject any control chars (C0+DEL) or zero-width/bidi chars — blocks
   `java\u0000script:` and `/\u200b..` obfuscation.
3. Reject `\` anywhere; reject `//host` (scheme-relative) and `/\host`.
4. Reject bare relative strings (`foo/bar`) — same-origin must be an absolute
   `/path`.
5. Parse against fixed dummy base `https://notionnext.invalid`:
   - **External**: only if `allowExternal`; protocol ∈ {http:, https:}; non-empty
     host; no embedded username/password. Returns original string.
   - **Same-origin**: protocol https with dummy base, must start with `/`,
     decoded path must not start with `//`, and no traversal segment after up to
     two decode passes (`%2e%2e`, `%252e%252e`, backslash-separated, `.`/`..`).
     Returns original value so query/hash/percent-encoding survive verbatim.
6. Anything failing returns `null` → caller drops the link; never falls back to
   the raw unsafe value.

No fabricated allowlist of routes. Legitimate dynamic Notion prefix/slug paths
(`/guide/install`, encoded Chinese taxonomy `/category/%E6%A0%87%E7%AD%BE`, best
`/archive?x=1#y`) pass unchanged; only traversal / dangerous schemes are blocked.

External link `target/rel`: rows may set `target` (e.g. `_blank`) via
`item.target`; the actual `<a>` render is delegated to the shared `SmartLink`,
which for `http...` externals already renders `target="_blank"` +
`rel="noopener noreferrer"`. This fix guarantees only explicit http/https
externals reach that path (scheme-relative `//host` is rejected upstream), so
`target=_blank` externals always carry safe `rel`.

## Acceptance evidence

### M1 — reject dangerous schemes / protocol-relative / traversal / malformed / non-http(s)
- `sanitizeHref('javascript:alert(1)')` → null; `JavaScript:`/leading-space variants → null.
- `data:text/html,...`, `data:,hello`, `vbscript:msgbox(1)` → null.
- `//evil.com`, `/\evil.com`, `\\evil.com` → null.
- `../evil`, `/a/../b`, `/%2e%2e/evil`, `/a/%2E%2E/b`, `/a/%252e%252e/b`,
  `/a/.`, `/a\..\b` → null.
- `/\u0000/x`, `/a/\u200b..`, `java\u0000script:...` → null.
- Non-string (`null`, `undefined`, `123`), empty, whitespace → null.
- Auditor repro `buildRailGroups({customMenu:[{name:'x',href:'javascript:alert(1)'}],useCustomMenu:true})`
  no longer emits the dangerous href (test "drops unsafe custom menu hrefs but keeps real ones").

### M2 — preserve valid same-origin / encoded / query+hash / explicit http(s)
- `/guide/install`, `/`, `/category/%E6%A0%87%E7%AD%BE`, `/archive?x=1#y`,
  `/foo%20bar` all pass unchanged.
- `https://good.example/path`, `http://good.example` pass; `//good.example/path`
  → null; `https://...` rejected when `{ allowExternal:false }`.

### M3 — regression cases preserved
- Existing default nav/footer/aria tests still pass (rows `['/','/archive','/category','/tag']`,
  footer same, `isActiveHref` nested 6 assertions).
- Latest-posts test now filters `javascript:`, `//evil.com`, `../evil`, `%2e%2e/evil`
  and keeps `/first` → proves `latestPosts` flow is validated (the leak the fix
  targets), not just `toRow`.
- Valid custom submenu preserved: `Guide` group keeps only `/guide/install`,
  label `labelHref === '/guide'`.
- Encoded taxonomy with `..` name dropped; legit `Notes`/`ts` kept.

### M4 — run environment (honest)
- `node_modules/.bin/jest` **absent** (no jest/next tester installed here), so the
  targeted `navData.test.js` was executed **once** with a small node ESM
  describe/it/expect shim (temporary `_shim.mjs` + `_resolve.mjs`, both deleted
  afterward). The test file itself is unmodified jest syntax
  (`import './navData'`) and needs no shim-specific change.
- Result: **14 passed / 0 failed** (5 baseline + 9 new security cases), single
  process, no full suite, no build, no parallel heavy work.
- `node --check navData.js` → OK; `node --check navData.test.js` → OK.

## Unresolved / notes

- Independent audit (separate from this self-review) still required per
  acceptance M1/M2 "must be independently audited".
- jest/next build not runnable in this worktree (no node_modules); planner runs
  the real jest/build at integration. Behavior verified via node shim + `--check`.
- `themes/linear-docs/` and the task file remain untracked/uncommitted by design
  (baseline is uncommitted; no commit performed per dispatch).
