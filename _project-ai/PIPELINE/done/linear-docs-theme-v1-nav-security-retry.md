# Task: Tighten remaining navigation URL edge cases

```yaml
id: linear-docs-theme-v1-nav-security-retry
type: security-hardening-retry
goal: Close two residual edge cases reported during independent review of the navigation href sanitizer.
priority: critical
inputs:
  - _project-ai/REVIEWS/linear-docs-theme-v1-nav-security-fix-review.md
  - themes/linear-docs/components/navData.js
  - themes/linear-docs/components/navData.test.js
  - Auditor residuals: leading/trailing whitespace is silently trimmed and accepted; two decode passes do not guarantee rejection of arbitrarily deep percent-encoded traversal.
deliverables:
  - themes/linear-docs/components/navData.js
  - themes/linear-docs/components/navData.test.js
acceptance:
  - '模型可验 M1: Reject, rather than trim-and-accept, any href with leading/trailing whitespace or control/format characters. Keep ordinary valid explicit URLs unchanged.'
  - '模型可验 M2: Reject path traversal through nested percent encodings without relying on a too-small fixed decode count. Either safely canonicalize with a bounded strategy that rejects unresolved encoded dot/slash/backslash/percent forms, or reject ambiguous encoded separators/percent forms. Preserve ordinary encoded Unicode taxonomy paths.'
  - '模型可验 M3: Add regression tests for whitespace, 1/2/3/8+ layers of encoded traversal, encoded slash/backslash traversal combinations, safe encoded Unicode path, and existing javascript/data/vbscript/protocol-relative tests.'
  - '模型可验 M4: Run navData.test.js once via available Jest or a documented Node shim; node --check. Do not build/full-suite. Independent auditor will rerun critical edge probes.'
  - '必须人验: none; security boundary is machine-verifiable.'
limits:
  max_turns: 2
  max_retries: 1
  max_duration_minutes: 15
  max_cost_yuan: 0
blocked_format:
  reason:
  required_input:
  retry_scope:
```

## Result

```yaml
status: done
task_id: linear-docs-theme-v1-nav-security-retry
blocked: none
delivered:
  - themes/linear-docs/components/navData.js
  - themes/linear-docs/components/navData.test.js
review_record: _project-ai/REVIEWS/linear-docs-theme-v1-nav-security-retry-review.md
notes: >
  Closed both audit residuals. sanitizeHref now rejects (instead of trimming and
  accepting) any leading/trailing whitespace; canonicalizePath replaces the fixed
  two-pass decode with a bounded, layered decoder that inspects only bytes an
  actual %XX expansion produced and fails closed on any structural result
  (. / \ ? # : @), on invalid %, on >16 layers, and on >2048 chars. %25 collapses
  to a new layer so arbitrarily deep %2525.. nesting is still caught. Safe
  encoded Unicode/space/query/hash paths pass unchanged. Targeted navData.test.js
  run once via node shim (jest absent): 19 passed / 0 failed. node --check OK.
  No build/full suite. Temp shims deleted. Independent audit still required.
```
