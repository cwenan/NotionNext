# Frozen visual baseline: Linear Docs-inspired NotionNext theme

```yaml
source_task: linear-docs-theme-v0-type-tree
approved_by: user
approved_at: 2026-11-28
status: frozen for formal theme implementation
reference: Linear Docs light mode, article layout
preview: _project-ai/DELIVERABLES/linear-docs-theme-v0.html
human_acceptance:
  - criterion: Overall preview is acceptable as the visual standard for formal implementation.
    class: judgment
model_verified:
  - criterion: English uses loaded Inter; Chinese uses loaded Noto Sans SC; font fallback remains usable offline.
    evidence: _project-ai/REVIEWS/linear-docs-theme-v0-type-tree-review.md
  - criterion: Left navigation uses restrained parent-child indentation with thin neutral tree connectors matching the supplied screenshot.
    evidence: _project-ai/REVIEWS/linear-docs-theme-v0-type-tree-review.md
  - criterion: Preserve measured shell geometry, responsive behavior, anchors, navigation semantics, keyboard interactions, sample labels and noindex in the preview.
    evidence: _project-ai/REVIEWS/linear-docs-theme-v0-type-tree-review.md
  - criterion: Only Google Fonts CSS and its font files are allowed external requests in the preview; production integration must follow repository font configuration and project policy.
    evidence: _project-ai/REVIEWS/linear-docs-theme-v0-type-tree-review.md
production_scope:
  - Integrate as a NotionNext theme, not by copying the standalone HTML wholesale.
  - Preserve existing NotionNext routes, SEO metadata and structured data behavior.
  - Adapt real navigation/routes and article rendering; remove all fabricated sample identity/content.
  - Do not publish, deploy, change production environment or merge without explicit approval.
```
