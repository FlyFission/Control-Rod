# Trace: Ship agent-skills and Cloudflare security-audit as add-on packs

| Need | Code | Test |
| --- | --- | --- |
| Add-on packs generate and check without a stage map | `scripts/generate-workflow-packs.mjs`, `packs/workflows/pins.json` | `scripts/test/workflow-packs.test.mjs`, `check:workflow-packs` |
| Files verified before use | `services/api/src/workflow.ts` loadAddonPack | `workflow-spec.test.ts` (tampered file) |
| Offered as switched-off lanes, also on older saved specs | `workflow-spec.ts` buildCatalog, withCatalogLanes; `workflow-routes.ts` | `workflow-spec.test.ts` |
| Saved add-on lanes track the catalog (digest, pack error, skills; stage placements kept; forked lanes untouched) | `workflow-spec.ts` withCatalogLanes, refreshAddonLane | `workflow-spec.test.ts` (refreshes built-in add-on lanes) |
| Skills whose Markdown names helper scripts the pack does not ship warn before a run | `packs/workflows/skill-jobs.json` need `scripts-not-shipped` (idea-refine, accessibility-engineering, constraint-driven-development, security-audit) | `workflow-spec.test.ts` (helper scripts warning) |
| A run ships the add-on skill's files | `work.ts` resolveRunWorkflow, specWorkflowBriefSections | `workflow-brief.test.ts` (fixture `cloudflare-security`) |
## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Both packs generate from their pins and pass `--check`; the editor offers them as lanes; a run ships the files of each add-on skill its stage names, checked against the manifest; API and web typecheck and tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
