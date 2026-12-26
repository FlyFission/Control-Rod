# Trace: restart after SCRAM on a press while passkeys are deferred

| Requirement | Change | Tests and checks | Disposition |
|---|---|---|---|
| FR-01 While passkeys are deferred, the owner restarts after SCRAM (and reviews quarantine) on a press, recorded as unsigned. | `spec/workbench.tsp`, `scram.ts` | `scram-passkeys-off.test.ts` | implemented |
| FR-02 With passkeys on, both still need a passkey. | none (unchanged `runAdmin`) | `scram.test.ts`, `passkeys-off.test.ts` | unchanged, re-run |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 and FR-02 are met: while passkeys are deferred, the signed-in owner restarts after SCRAM, and reviews quarantined runs, with a press recorded as unsigned; with passkeys on, both still need a passkey; the suites listed in verification pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
