# Risk for D-10 merge controls

## Selected mode

- **Mode:** Standard
- Decision owner: repository owner. Codex prepared this record. Independent review remains open.

| ID | Risk | Control and stop condition |
|---|---|---|
| R-01 | Renamed, conditional, path-filtered or duplicate jobs can stall or misrepresent CI. The app can run other workflows. | Compare workflow bytes, triggers, job names, source runs, app and legacy statuses. Hold merge evidence on ambiguous, skipped, neutral or missing results. Stop normal operations on control drift. |
| R-02 | Workflow token pushes such as readme-shots can leave a bot head without CI. | Check the latest head and test merge. Hold for [maintainer recovery](../../../docs/collaboration.md#branch-protection). No dispatch, reopen or bypass authorized here. |
| R-03 | Squashing changes stack ancestry. Strict updates off permits results against an older base. | Check conflicts and the [tested tree](verification.md#retargeted-stacks) after any base change. Editing a base alone supplies no new CI evidence. |
| R-04 | The ruleset still permits three methods. Later widening repository flags could silently undo squash only. A new restriction could remove squash altogether. | Monitor both layers and all bases. Stop normal operations on lost squash or unexpected methods. See [incident recovery](ship.md#incident-recovery). |
| R-05 | Concurrent changes, partial acceptance, stale reads or timeouts can leave mixed controls. | Coordinate writers, compare controls before and after each operation and use [recovery](ship.md#rollback-and-monitoring). Never retry blindly. |
| R-06 | A default branch change moves the selector. A draft is blocked independently of CI. | Hold on selector drift. Require check-specific evidence on main before claiming enforcement. |
| R-07 | Recreating the default branch could require checks before creation. | Review the explicit creation policy with the owner. Stop if the API cannot preserve or verify the intended behavior. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Apply the separate review, implementation and release gates in [ship](ship.md).

## Source-lineage note

Local configuration record under [collaboration rules](../../../docs/collaboration.md). [Workflow source map](https://github.com/FlyFission/nuclear-grade-context-engineering/blob/8122269a5b55e5694c8f998ad17955e7ce45798a/docs/00-standards-foundation/source-map.md).
