# Trace: Refresh the workflow packs and add an on-demand refresh command

| Need | Code | Test |
| --- | --- | --- |
| One command moves packs to the newest commits; a dry run writes nothing | `scripts/sync-workflow-packs.mjs` latest | `scripts/test/workflow-packs.test.mjs` (`--latest`) |
| Add-on packs do not fail a sync | `scripts/generate-workflow-packs.mjs` addonPacks | same test |
| A held pack stays, with its reason | `packs/workflows/pins.json` `hold` | same test |
| A changed licence stops the command | `scripts/sync-workflow-packs.mjs` latest | same test |
| Stage skills resolve and budgets hold | `packs/workflows/` | `check:workflow-packs`, `measure-workflow-briefs.mjs --check` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Superpowers, Pocock and Agent Skills sit at their authors' newest commits and pass `--check`; every stage skill resolves; one command refreshes the packs on request, with a dry run; the pack, API and web tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
