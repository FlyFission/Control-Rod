# Trace for D-10 merge controls

| ID | Requirement | Tests | Disposition |
|---|---|---|---|
| T-01 | D1 requires CI on main. | Compare workflow, jobs, checks, app and legacy statuses. Check failure and missing result cases. | E-01, live enforcement pending. |
| T-02 | D1 allows squash only and preserves other controls. | Compare writable settings and reverse both deltas locally. | E-02, live readback pending. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Independent review of this revision and the settings, green CI, resolved threads and verified live results as specified in [ship](ship.md).

## Source-lineage note

Local configuration record under [collaboration rules](../../../docs/collaboration.md). [Workflow source map](https://github.com/FlyFission/nuclear-grade-context-engineering/blob/8122269a5b55e5694c8f998ad17955e7ce45798a/docs/00-standards-foundation/source-map.md).
