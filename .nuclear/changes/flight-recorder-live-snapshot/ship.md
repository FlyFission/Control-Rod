# Ship: coherent flight-recorder verification

Release decision: **hold; draft PR only**.

- Proposed: coherent verification of the live recorder.
- No merge or release authorized.
- Independent read-only review found no blocker in the cooperative-lock scope; native macOS and Windows execution, exact-head CI, and maintainer sign-off are pending.
- Rollback: revert the change; log format is unchanged.
- Monitoring: watch recorder lock failures, false truncation reports, stale-recorder refusals and purge verification failures. Old/non-cooperating writers and adversarial filesystem replacement are outside lock guarantees.

## Signature

| Field | Entry |
|---|---|
| Decision | Pending, no merge permission |
| Question | Not yet requested on an exact PR head |
| Answer | None |
| Head when asked | Pending |
| Recorded by | Authoring agent; no signature or initials entered for owner |


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Concurrent verification sees a complete chain while appends are active; stable malformed/truncated/altered logs remain rejected; stale writers fail without writing. Native platform qualification and independent review are outstanding until evidenced.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
