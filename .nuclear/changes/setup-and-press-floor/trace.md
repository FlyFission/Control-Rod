# Trace: package setup and the press floor

| Requirement | Code | Tests | Disposition |
|---|---|---|---|
| SP-01 A setup step runs only when the files that decide what it fetches and from where are as committed; other steps still run. | `SetupSteps`, `setupInputChanges`, `PrepareCheckout` in `daemon/internal/runner/setup.go` | `TestPrepareCheckoutSkipsAStepWhoseInputsChanged`, `TestPrepareCheckoutComparesWithTheCommit`, `TestCheckoutAuthorRunInstallsFromTheLockfileFirst` | implemented and tested |
| SP-02 Safety and Material work is never decided without an attested hardware key, press or policy. | `decideTx` in `services/api/src/work.ts` | `passkeys-off.test.ts` "never takes a press for Material (or Safety) work" (both owner kinds) | implemented and tested |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

SP-01 and SP-02 are implemented and tested, the runner suite and the whole API suite pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
