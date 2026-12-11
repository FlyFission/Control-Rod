# Trace: Runs end what they started outside their process group

| Requirement | Change | Tests and checks | Disposition |
|---|---|---|---|
| FR-01 In process group mode, a process the run started outside its group ends when the run ends. | `strays_unix.go`, `runtime.go` | `TestExecuteEndsAChildThatLeftTheProcessGroup` | implemented |
| FR-02 Nothing else changes: cgroup mode, stops, receipts. | none | `go test ./internal/...` | unchanged, re-run |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 is met: in process group mode a process the run started in its own session is ended when the run ends, and only if it is still the process that was seen; the runner suite passes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
