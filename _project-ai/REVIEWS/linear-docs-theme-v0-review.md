# Review: Linear Docs-inspired reading theme preview v0

```yaml
task_id: linear-docs-theme-v0
reviewer: director + independent auditor
status: partial
```

## Model-verifiable checks

- **M1–M3 pass by inspection and browser render.** One local HTML file, no external assets or network dependencies; `noindex,nofollow`; one H1, semantic main/article/nav, unique IDs, page-fragment targets resolve. Desktop render at 1440×1000 shows a 246px left rail / 720px body / 200px right rail; narrow render at 390px has one content column, no horizontal overflow, two native closed `<details>` rails.
- **M4 partially pass.** At 390px with the site navigation open, the Posts/Notes switch stays in normal flow after the upper list; Notes activation changed the active panel, active state, and URL fragment; both menu items were visible and no horizontal overflow occurred. Desktop screenshot shows the section switcher detached at the bottom of the left rail by a hairline. Full keyboard and viewport-resize transitions weren't conclusively exercised. Auditor reports static link/ID/state checks pass and no P0–P2 reproducible defect.
- **Prototype versus production boundary:** The prototype's two bottom items are intra-document anchors used to demonstrate panel switching. This is expressly not acceptable as the final published column navigation. Production theme must render ordinary anchors to real NotionNext routes, preserving crawlable navigation and actual route/selected state. The prototype stays `noindex,nofollow` and proves no indexing or GEO outcome.
- **H1 remains a user judgement gate:** Determine whether the Linear-adjacent light palette, visual hierarchy, contrast, spacing/density and bottom section switcher are the direction desired before integration. Do not request human acceptance of model-verifiable markup or link checks.

## Independent audit receipt

Auditor checked source and ran static checks; confirmed h1/main/article/nav counts 1/1/1/4, 13 unique IDs, 16 resolving fragment links, no external resources, noindex robots, 56px header/side rail top, 3-column desktop grid, responsive details and fallback, outline anchor correspondence, skip link, focus-visible and reduced-motion handling. No P0–P2 defect found. Auditor did not render browser, test resize transitions, keyboard activation, no-JS flow, or real crawl/index. Those uncovered cases are listed rather than claimed passed.

## Evidence/tools and cleanup

- This session loaded the local HTML via Ego Lite browser and inspected screenshots at its default 906×1026 and emulated 1440×1000; at 1440 geometry was columns `246px 866px 200px`, article content max-width 720px, bottom section nav at y=843–1001.
- At 906×1026 viewport, layout correctly used one column and both details rails closed by media rules. At 390×844, opened the left rail, verified 0 horizontal overflow, checked section switch and visible menu entries. TOC/keyboard scripted attempt did not conclude; not counted passed.
- `aria-current="true"` is a valid ARIA value; no defect.
- Ego Lite browser task space 3 closed via `task.finish({keep:[]})`. Temporary ego guide removed. No server, build, full tests, production config, Notion credentials or external requests used. Screenshot files are in Ego's temp directory and were not copied to the repo; browser/temporary filesystem artifacts may be cleaned up by the browser runtime.
- Heavy work: zero builds / full test runs; no parallel heavy work.

## Next

Await user's visual-direction acceptance. If approved, create a separate smallest-scope task for the actual theme, with ordinary crawlable route navigation and preservation of existing NotionNext SEO, before any implementation.