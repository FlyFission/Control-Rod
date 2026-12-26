# Ship: Refresh the workflow packs and add an on-demand refresh command

Release decision: **pending the owner's yes on the `scripts/` change (see Signature) and green CI.**

- Rollback: revert the merge. No data or migration.
- Monitoring after merge: the Workflow editor shows every lane with no pack error.
- Limits: tested in a Linux cloud container; no real agent run read the refreshed skills.

## Signature

To be recorded under [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

| Field | Entry |
|---|---|
| Decision | Pending |
| Trust-surface files | `scripts/generate-workflow-packs.mjs`, `scripts/sync-workflow-packs.mjs`, `scripts/test/workflow-packs.test.mjs` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Superpowers, Pocock and Agent Skills sit at their authors' newest commits and pass `--check`; every stage skill resolves; one command refreshes the packs on request, with a dry run; the pack, API and web tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
