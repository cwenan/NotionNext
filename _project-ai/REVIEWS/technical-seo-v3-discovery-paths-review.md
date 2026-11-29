# Technical SEO v3 discovery-paths review

## Base and scope

- Base `1fc47ae14b23fe094a3f2ec41e0a7e7e6a07e55e`, branch `linear-docs-theme-v1`.
- Sources: `components/SEO.js`, `pages/page/[page].js`, `themes/linear-docs/index.js`.
- Tests: `themes/linear-docs/components/PostList.test.js`, `__tests__/components/SEO.test.js`, `__tests__/pages/page.test.js`.
- 41-post archive now renders all posts (only archive path bypasses the editorial list limit); homepage/category/search list limiting remains unchanged. Taxonomy page >1 includes `/page/N` in slug/canonical and page-qualified title; page 1 normalizes to the root path. Invalid/missing page safely yields root slug. Home pagination `postCount` is counted after filtering to published posts and before page slicing.

## Verification

- Executor and independent auditor each ran once, serially, the command:
  `node node_modules/jest/bin/jest.js themes/linear-docs/components/PostList.test.js __tests__/pages/page.test.js __tests__/components/SEO.test.js --runInBand`
- Each run: **3 suites / 16 tests passed**.
- ESLint on target files: **0 errors, 2 pre-existing React Hook dependency warnings** in `themes/linear-docs/index.js`.
- `git diff --check`: passed.
- Auditor used `open-code-review-delegate` OCR workflow; workspace preview 17 files, 5 reviewable; 3/3 target source files reviewed. Three test files were excluded by OCR default path but read from diff; overall preview coverage 5/5. No reproducible defect found. All criteria are model-verifiable; no human-only business decision or side-effect confirmation is required.

## Gaps

- No rendered `<Head>` assertion for taxonomy canonical/OG/title (SEO metadata helper tested).
- No separate 81-post archive test; 41-post case verifies crossing the previous cap.
- No full build/full suite/server/HTTP or production response. These were intentionally not run in this task.
- No temporary service/browser/resource started. No code changed by auditor; all sessions released.
