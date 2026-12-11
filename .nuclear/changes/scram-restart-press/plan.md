# Plan: restart after SCRAM on a press while passkeys are deferred

1. Spec: make `assertion` optional on `ScramRestart` and `QuarantineReview`, saying when it is absent; regenerate (`pnpm spec`).
2. API: write the assertion only when one came.
3. Test: an owner with no passkey pulls SCRAM and restarts on presses.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 and FR-02 are met: while passkeys are deferred, the signed-in owner restarts after SCRAM, and reviews quarantined runs, with a press recorded as unsigned; with passkeys on, both still need a passkey; the suites listed in verification pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
