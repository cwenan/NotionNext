# Task: Validate navigation hrefs safely

```yaml
id: linear-docs-theme-v1-nav-security-fix
type: security-fix

goal: Close the P1 from independent audit: untrusted custom navigation values currently pass javascript:, arbitrary external URLs, and traversal paths into rendered hrefs.
priority: critical
inputs:
  - _project-ai/PIPELINE/review/linear-docs-theme-v1.md
  - themes/linear-docs/components/navData.js
  - themes/linear-docs/components/navData.test.js
  - Auditor reproduction: buildRailGroups({customMenu:[{name:'x',href:'javascript:alert(1)'}],useCustomMenu:true}) returns the dangerous href; https://example.invalid and slug '../evil' also pass through.
deliverables:
  - themes/linear-docs/components/navData.js
  - themes/linear-docs/components/navData.test.js
acceptance:
  - '模型可验 M1: Reject javascript:, data:, vbscript:, protocol-relative URLs, path traversal, malformed URLs, and non-http(s) schemes from all user/data-provided href and slug sources before rendering. Never emit an unsafe href or fall back to it.'
  - '模型可验 M2: Preserve valid same-origin NotionNext paths, encoded taxonomy routes, query/hash where safe, and explicitly supported http/https external links. Validate URL origin/path using a fixed dummy base; external http(s) links must be explicit, not //host. Ensure target/rel safety for external links if target=_blank is rendered.'
  - '模型可验 M3: Add regression cases for javascript:, data:, https external policy, protocol-relative, ../ traversal (including encoded traversal), valid internal routes, and valid existing custom menu/submenu. Preserve default nav and footer route behavior.'
  - '模型可验 M4: Run the targeted navData.test.js only (one process, no full suite/build). Static syntax checks; report actual result. Do not change other files or theme behavior.'
  - '必须人验: none; security boundary is fully machine-verifiable and must be independently audited.'
limits:
  max_turns: 2
  max_retries: 1
  max_duration_minutes: 20
  max_cost_yuan: 0
blocked_format:
  reason:
  required_input:
  retry_scope:
```

## Result

```yaml
status: done
task_id: linear-docs-theme-v1-nav-security-fix
blocked: none
delivered:
  - themes/linear-docs/components/navData.js
  - themes/linear-docs/components/navData.test.js
review_record: _project-ai/REVIEWS/linear-docs-theme-v1-nav-security-fix-review.md
notes: >
  Central sanitizeHref normalises every data/user href+slug source (toRow,
  subMenus, customNav, latestPosts, category/tag routes). Rejects javascript:/
  data:/vbscript:, scheme-relative //host, malformed, and path traversal
  including percent-encoded/backslash/control/zero-width forms; accepts only
  same-origin absolute-path or explicit http/https. External renders via shared
  SmartLink which sets target=_blank + rel=noopener noreferrer. Targeted
  navData.test.js run once via a node describe/it/expect shim (jest not
  installed): 14 passed / 0 failed. node --check OK. Independent audit still
  required; real jest/build deferred to planner integration.
```
