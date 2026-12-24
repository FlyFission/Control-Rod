# Basis: Runs end what they started outside their process group

Issue #441, from the end-to-end QA run of 2026-12-11. On macOS, two `run.cjs baseline-test` processes started by a card's run were still running 2 days after the card was accepted, through a `controlrod update` restart.

In process group mode (macOS, and Linux without a user systemd) a run is held by its process group. A child that starts its own session (Node's `spawn` with `detached: true`, `setsid`, a daemonising helper) leaves that group, and a stop that signals the group never reaches it. If the child also lets go of the run's output, the run looks contained and ends with the child still running.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Work through the QA bug list, including leaked run processes. | "Yeah, work through all of this" (project chat, after a list naming #441) | 2026-12-11T13:30:53Z | Fix #441 at its cause; merging still needs the owner's yes. | Cgroup mode; what a run may do while it runs. |

## Scope

In scope: `daemon/internal/runner/strays_unix.go`, `strays_other.go`, the hook in `runtime.go` (`Execute`), one test, this record. The card terminal already follows its shell's descendants the same way (`internal/terminal/run_unix.go`).

## Assumptions and invalidation triggers

- `ps -A -o pid=,ppid=,pgid=` works on macOS and Linux. If it fails, nothing is followed and runs behave as before.
- A process is identified by id plus start time (`processStart`), so a reused id is never signalled.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 is met: in process group mode a process the run started in its own session is ended when the run ends, and only if it is still the process that was seen; the runner suite passes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
