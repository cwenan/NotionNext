# Technical SEO v1 review — model acceptance complete, deployment pending

## Baseline evidence (read-only)

- Live public diagnostics, 5 requests: `/`, `/archive`, one article, `/robots.txt`, `/sitemap.xml` all 200 on `www.billow.icu`.
- Old live deployment rendered `theme-claude`; `/archive` response had only charset/viewport in head. Do not attribute this to current Linear Docs until new deployment is tested.
- Live robots/sitemap/canonical used `https://www.billow.icu`. Preserve it; no apex/www policy change in this task.
- Live sitemap: 20 entries, 14 article URLs plus static discovery routes, also included `/search` and `/rss/feed.xml`; article lastmod used publish date whereas article modified metadata used a later edit date; static routes used request-day lastmod.
- No Search Console, no indexing submission, no ranking assumptions.

## Implementer evidence (awaiting independent recheck)

- Base `af55a093ae12156b9d0dc6e0005688ac4279e5a1`; changes limited to `components/SEO.js`, `pages/sitemap.xml.js`, `lib/sitemap-utils.js`, `lib/utils/sitemap.xml.js`, `lib/utils/robots.txt.js`, and targeted tests.
- Executor: five suites / 44 tests pass in a single Jest process; targeted ESLint zero errors/warnings; `git diff --check` clean. No build/full suite/server/HTTP run.
- Claimed fixes: search/404 noindex; sitemap no search/RSS and only Published Post/Page; lastmod modified > published > Notion date, otherwise omitted; static export shares helper; XML escaped; robots uses common LINK config; BlogPosting headline and optional articleSection corrected.

## Auditor evidence

- OCR workspace coverage 5/5 implementation files; tests excluded by OCR path rules, read separately.
- Auditor ran exactly five targeted test suites, 44/44 pass. Found 1 medium contract gap: dedupe uses raw `loc` string, so equivalent URL spellings (hostname case/default port) can remain duplicated. It is in a helper used by dynamic sitemap; current tests don't cover equivalent serialization. Auditor reports not a persistence-affecting failure, no external requests, no services.
- Targeted repair completed: `getSitemapDedupeKey` normalizes scheme/host/default ports and the trailing slash behavior of this project, preserves output loc and keeps www/apex separate. Duplicate items retain the latest valid lastmod. Added five regression cases.
- Final independent auditor session `ses_dd8d1a188ffeiEcZ79nk0Dvrca` checked the actual current files. SHA256 of `lib/sitemap-utils.js`: `7eae774d4c52993cce8f1243aae9bd78396c1da0b859e958ec8ea94813562abc`, matching director check. OCR total 6 files, reviewed 5, skipped 1 (pre-existing user HTML); authorized implementation coverage 5/5. Five tests read separately.
- Actual final command: `node node_modules/jest/bin/jest.js __tests__/components/SEO.test.js __tests__/lib/sitemap-utils.test.js __tests__/lib/sitemap.xml.test.js __tests__/lib/robots.txt.test.js __tests__/pages/sitemap.xml.test.js --runInBand --no-cache --reporters=default` → 5 suites / 49 tests passed (1.493s). One process; no competing heavy jobs reported.
- Auditor confirmed the old finding fixed, no new confirmed findings. In-memory probes checked HTTP default port, distinct queries, case-sensitive paths and non-default ports; real installed `next-sitemap@1.9.12` serialization produced `&amp;` once, not `&amp;amp;`. These extra probes are not yet persistent regression tests.
- Director final ESLint over all 5 implementation and 5 test files → exit 0, no warnings/errors; `git diff --check` → exit 0. No full suite, build, browser or deployment runtime verification for this SEO batch. Prior UI deployment success does not establish this batch's behavior.

## Acceptance split

- All code/schema/date/sitemap/robots requirements are model-verifiable; no human approval item in this batch. Canonical domain was observed live and deliberately remains `www`.
- Model acceptance M1–M7 complete for tested code boundaries. Task stays in review for deployment verification; no human code-acceptance checklist. Preview may be login-protected; inaccessible live output is a deployment verification limitation, not a requirement for the user to redo model tests. Production domain is not changed by the authorized branch push.

## Resource and run accounting

- Executor full targeted run twice (initial test expectation corrections), auditor initial targeted run once, repair two-file run once, final independent five-file run once. An obsolete audit response restated earlier results and is not counted as a new run or accepted evidence.
- This SEO batch ran zero full-suite tests, zero builds and zero servers; no parallel heavy work. No temporary files, browser spaces or processes left by final auditor. No external indexing submissions or account/config changes.
- Pre-existing `_project-ai/DELIVERABLES/linear-docs-theme-v0.html` modification remains untouched and must be excluded from staging.
