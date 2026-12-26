# Plan: coherent flight-recorder verification

1. Reproduce the race and stale writer behavior using existing/new tests.
2. Lock the same regular file through reads and appends, including the anchor update.
3. Preserve strict existing checks and refuse stale writer instances before writing.
4. Run stress, tamper regression, package, vet, and cross-build checks.
5. Draft PR only, independent review and maintainer signature pending.


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Concurrent verification sees a complete chain while appends are active; stable malformed/truncated/altered logs remain rejected; stale writers fail without writing. Native platform qualification and independent review are outstanding until evidenced.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
