# Task: Reject percent-encoded control/format characters in href paths

```yaml
id: linear-docs-theme-v1-nav-encoded-format-fix
type: security-boundary-fix
goal: Close the independently reproduced sanitizer gap where percent-decoded Unicode control/format characters bypass the source-string UNSAFE_CHARS check.
priority: critical
inputs:
  - themes/linear-docs/components/navData.js
  - themes/linear-docs/components/navData.test.js
  - _project-ai/REVIEWS/linear-docs-theme-v1-nav-security-retry-review.md
  - Auditor repro: sanitizeHref('/%E2%80%8B') currently accepts a zero-width space encoded as UTF-8.
deliverables:
  - themes/linear-docs/components/navData.js
  - themes/linear-docs/components/navData.test.js
acceptance:
  - '模型可验 M1: After each percent-decoding layer, reject any decoded C0/DEL, zero-width, bidi or format characters matching the existing UNSAFE_CHARS policy. Ensure this applies only to produced/decoded characters and does not reject valid Chinese Unicode paths.'
  - '模型可验 M2: Add tests for percent-encoded UTF-8 zero-width space (E2 80 8B), bidi controls (E2 80 AE etc.), encoded C0 controls (00-1F/7F where valid URL parser allows), and valid encoded Chinese taxonomy/content paths. Test same policy through customMenu and latestPosts sources.'
  - '模型可验 M3: Preserve fail-closed bounds: href max length and decode-pass cap remain resource limits; inputs exceeding those bounds are rejected. These are not DoS defects because work is bounded. Do not claim unlimited-depth normalization; document precise bound behavior.'
  - '模型可验 M4: Run targeted navData.test.js once with available runner (Jest if installed, else clearly documented shim) and node --check. No build/full suite. Independent audit replays encoded-format probes.'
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
task_id: linear-docs-theme-v1-nav-encoded-format-fix
blocked: none
```
