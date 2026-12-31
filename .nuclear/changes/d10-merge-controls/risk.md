# Risk for D-10 merge controls

## Selected mode

- **Mode:** Standard
- Decision owner: repository owner. Codex prepared the record. Independent review remains open.

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | A renamed, filtered or missing check stalls merges. Workflow token pushes such as readme-shots can leave a new head without CI. | Check the latest head and test merge. Exclude path filters and require the Actions app. | Missing, duplicate or unexpected results. No bypass or rerun here. |
| R-02 | Squashing a stack changes ancestry. Strict updates off permits a stale base. | Review each diff after retargeting to main and check fresh results. Squash only applies to all bases. | Unexpected commits or conflicts. |
| R-03 | A full ruleset replacement could lose concurrent edits. | Compare fresh inputs and read back each operation. | Drift or partial application. Follow rollback in ship.md. |
| R-04 | GitHub accepts skipped or neutral checks and app identity alone cannot distinguish workflows. | Confirm unconditional jobs and inspect actual CI results before merge. | Any result short of green CI. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Independent review of this revision and the settings, green CI, resolved threads and verified live results as specified in [ship](ship.md).

## Source-lineage note

Local configuration record under [collaboration rules](../../../docs/collaboration.md). [Workflow source map](https://github.com/FlyFission/nuclear-grade-context-engineering/blob/8122269a5b55e5694c8f998ad17955e7ce45798a/docs/00-standards-foundation/source-map.md).
