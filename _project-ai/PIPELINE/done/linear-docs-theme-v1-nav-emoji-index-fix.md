# Task: Fix Unicode surrogate indexing in href canonicalization

```yaml
id: linear-docs-theme-v1-nav-emoji-index-fix
type: security-fix
goal: Close the independently reproduced P1 where supplementary Unicode before percent-encoded structural characters desynchronizes decoded UTF-16 indexes and source percent-run indexes.
priority: critical
inputs:
  - themes/linear-docs/components/navData.js
  - themes/linear-docs/components/navData.test.js
  - _project-ai/REVIEWS/linear-docs-theme-v1-nav-encoded-format-fix-review.md
  - Auditor repros: `sanitizeHref('/%F0%9F%98%80%2fabc')` and `sanitizeHref('/%F0%9F%98%80%2e%2e/x')` currently accept ambiguous encoded structure due to `di += 1` advancing one UTF-16 unit while `ci` skips the full UTF-8 sequence.
deliverables:
  - themes/linear-docs/components/navData.js
  - themes/linear-docs/components/navData.test.js
acceptance:
  - '模型可验 M1: Correctly map decoded Unicode code points (including surrogate pairs) to their source `%XX` runs. The mapping must never skip subsequent encoded source characters or bypass structural-character rejection.'
  - '模型可验 M2: Reject emoji/supplementary Unicode followed by encoded `/`, `.`, `\\`, `?`, `#`, `:`, `@` where the encoded structural char is ambiguous; include the exact auditor repros for `%2f` and `%2e%2e`, plus mixed multi-byte sequences and literal Unicode controls.'
  - '模型可验 M3: Preserve safe percent-encoded Chinese and emoji paths without structural suffixes; retain prior protection for encoded ZWSP/bidi/C0/DEL, traversal nesting bounds, malformed URLs, whitespace, external protocol policy, query/hash behavior, and all href data paths.'
  - '模型可验 M4: Run navData.test.js once (Jest if available, else clearly documented shim), plus node --check. No build/full suite. Independent auditor reruns exact bypass repros and related Unicode boundary probes.'
  - '必须人验: none; URL sanitizer security is machine-verifiable.'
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
task_id: linear-docs-theme-v1-nav-emoji-index-fix
blocked: none
```
