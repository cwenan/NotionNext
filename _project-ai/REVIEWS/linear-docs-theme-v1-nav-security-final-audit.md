# Independent audit: Linear Docs theme navigation URL hardening

```yaml
task_id: linear-docs-theme-v1-nav-security-chain
reviewer: auditor plus director verification of exact bounded-pass probe
status: no reproduced P1/P2 in audited cases; Jest/integration remain unverified
worktree: D:/Coding/Notion_blog-linear-docs-v1
branch: linear-docs-theme-v1
implementation_files:
  - themes/linear-docs/components/navData.js
  - themes/linear-docs/components/navData.test.js
related_tasks:
  - linear-docs-theme-v1-nav-security-fix
  - linear-docs-theme-v1-nav-security-retry
  - linear-docs-theme-v1-nav-encoded-format-fix
  - linear-docs-theme-v1-nav-emoji-index-fix
```

## Independent evidence

- Initial P1 reproduced by auditor: untrusted custom navigation could emit `javascript:`; arbitrary external URL and traversal data also passed. Sanitizer is now applied to customMenu parents/submenus, customNav, latestPosts, and category/tag path builders.
- Unsafe schemes (`javascript:`, `data:`, `vbscript:`), scheme-relative URLs, malformed URLs, whitespace-padded values, traversal, encoded structural characters, and percent-decoded C0/DEL/zero-width/bidi/format characters were rejected by the independent Node harnesses reported from the correct worktree.
- Emoji index P1 reproduced before fix for `/%F0%9F%98%80%2fabc` and `/%F0%9F%98%80%2e%2e/x`; after fix an auditor in the correct worktree retested both plus supplementary Unicode followed by encoded `/ . \\ ? # : @`, multiple emoji, mixed ASCII/emoji/CJK, encoded ZWSP and malformed UTF-8. Dangerous values returned null; safe emoji/Chinese routes were preserved.
- Director independently tested the bounded decode-pass behavior against the current worktree file with Node: increasing nested-percent payloads up to 18 layers returned null; the normal 2048/2049 length boundary and 16/17-pass-oriented cases were recorded by the auditor (2048 accepted / 2049 rejected). The decoder is explicitly bounded to 16 passes and fails closed after the bound; it does not claim to normalize arbitrary-depth input. Inputs beyond this trust bound being rejected is intended, not a DoS finding.
- `node --check` passed for both implementation and test files in the targeted audit. `navData.test.js` has 25 assertions according to executor's one-run minimal Node shim; Jest is absent and was not independently run by auditor.
- SmartLink external rendering was checked in prior audit: explicit HTTP(S) external URLs go through SmartLink, which uses `target="_blank"` with `rel="noopener noreferrer"`; scheme-relative URLs are rejected upstream.

## Coverage limits

No real Jest, Next.js build, browser app routing or downstream router normalization was run (no `node_modules` in this worktree). The auditor's first two sessions targeted the wrong working directory and did not inspect the code; they were superseded by the later auditor session that explicitly confirmed the correct worktree. Do not count the earlier failed sessions as coverage. Current security conclusion is limited to the direct URL sanitizer harness and static source checks; it is not a proof of all URL parser behavior.

No human acceptance is required for the URL security rules; they are model-verifiable. This audit does not close the separate visual H1 or overall theme integration/build acceptance.
```
