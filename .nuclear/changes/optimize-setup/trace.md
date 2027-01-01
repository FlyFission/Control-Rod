# Trace

| Claim | Implementation | Evidence |
|---|---|---|
| OS-01 Terminal-free setup | Setup screen and packaged inventory | Web and packaging checks |
| OS-02 Only chosen endpoints | Owner checks, device binding, explicit saves and removal | Route and persistence tests |
| OS-03 Useful comparisons | Hardware estimates and synthetic benchmark | Fixture server checks |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An owner can complete setup without a terminal. A different user, an unselected or changed peer, or a failed check cannot silently redirect the question. Confirm the protected diff before release.

## Source-lineage note

Control Rod #659 and the repository collaboration rules. https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md
