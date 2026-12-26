# Plan: Runs end what they started outside their process group

1. Follow the run's descendants while it runs, in process group mode only (`strays`).
2. When `Execute` returns, kill what was seen and still runs as seen; say so in the run's log.
3. Test: a run whose child starts its own session and drops the run's output; the child is gone when the run ends. The test fails on the unchanged runner.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 is met: in process group mode a process the run started in its own session is ended when the run ends, and only if it is still the process that was seen; the runner suite passes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
