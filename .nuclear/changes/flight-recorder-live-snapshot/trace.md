# Trace: coherent flight-recorder verification

| Requirement | Code | Tests | Disposition |
|---|---|---|---|
| FR-01 Coherent read/append | `flightrecorder.go`, platform lock helpers | `TestFlightRecorderVerifyDuringAppends`, `TestFlightRecorderVerifyAcrossProcesses` | locally verified |
| FR-02 Fail closed on actual damage | `VerifyChain` | existing truncation and tamper tests | locally verified |
| FR-03 Stale recorder refused | `openForAppend` | `TestFlightRecorderRejectsStaleWriter`, `TestFlightRecorderRejectsChangedAnchor` | locally verified |
| FR-04 Purge retains active recorder, verifies cached head before deleting | `SpillagePurge`, `validatePurgeTarget` | `TestFlightRecorderPurgeProtectsActiveRecorderFiles`, existing purge tests | locally verified |


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Concurrent verification sees a complete chain while appends are active; stable malformed/truncated/altered logs remain rejected; stale writers fail without writing. Native platform qualification and independent review are outstanding until evidenced.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
