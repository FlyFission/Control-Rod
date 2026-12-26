# Risk: Runs end what they started outside their process group

- **Mode:** Standard
- Execution owner: Claude Code, QA thread of 2026-12-11.
- Decision owner: Ben Huffer. `daemon/internal/runner/` is a trust surface.
- Scope: as in [basis](basis.md).

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | A process that is not the run's is killed. | Only descendants of the run's leader, its group's members, and processes already seen are followed; each is killed only while its start time matches the one seen. | Any process outside a run's descendants ended by a run's end. |
| R-02 | A detached child whose parent exits within the second between looks is missed. | Looks every second while the run lives and once more at the end; the group stop still covers everything in the group. | A stray seen after this change ships. |
| R-03 | The extra process listing costs time. | One `ps` per second per running run, process group mode only. | A run measurably slower from it. |

## Selected mode

- **Mode:** Standard
- Basis: reversible by revert; no migration; cgroup mode unchanged.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 is met: in process group mode a process the run started in its own session is ended when the run ends, and only if it is still the process that was seen; the runner suite passes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
