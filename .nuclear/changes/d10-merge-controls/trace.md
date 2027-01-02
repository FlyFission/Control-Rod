# Trace for D-10 merge controls

| ID | Requirement | Tests | Disposition |
|---|---|---|---|
| T-01 | D1 green CI on main, D3 context selection. | Compare workflow, jobs, app, statuses and failure sample. | E-01 observed. Live blocking unverified. |
| T-02 | D1 squash only, D2 method scope and D3 preservation of controls. | Compare repository flags, stored and effective rules, parent listing, classic protection and Actions configuration. | E-02 and E-04 cover configuration, every observed branch and request fields. Live enforcement unverified. |
| T-03 | Guard both operations and recover only attributable changes. | Simulate lost squash, partial state, ambiguous outcomes, conflicts and reversal during ordinary activity. | E-03 offline only. No live recovery tested. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Apply the separate review, implementation and release gates in [ship](ship.md).

## Source-lineage note

Local configuration record under [collaboration rules](../../../docs/collaboration.md). [Workflow source map](https://github.com/FlyFission/nuclear-grade-context-engineering/blob/8122269a5b55e5694c8f998ad17955e7ce45798a/docs/00-standards-foundation/source-map.md).
