# Ship: the project's tests run before the model check

Release decision: **merge to main once the owner's sign-off is recorded below.**

- **Decided:** build it (D1 in [basis](basis.md#owner-decisions), 2026-12-11T18:59:38Z, "Yes, build it"). The design follows that decision; merging is a separate yes.
- **Not claimed:** independent review; a run on a real Mac with a real agent; that this repository's own `pnpm test` passes in the sandbox (on 2026-12-11 it did not, for turbo and initdb shared memory reasons, so cards in this repository will show "Tests failed" and go back to the author until that is fixed or the owner chooses a per-project command; risk R-03).

## Signature

| Field | Entry |
|---|---|
| Decision | Merge the pull request that carries this record to main |
| Question | pending: merge sign-off |
| Answer | pending: merge sign-off |
| Given | pending: merge sign-off |
| Head when asked | pending: merge sign-off |
| Later changes | none yet |
| Limit | Covers the pull request as it stands when asked |
| Recorded by | The agent, from the owner's answer. No signature or initials are typed for the owner |

Rollback: revert the merge. No migration: the record lives in the run body, and older daemons send none, which behaves as before.

Monitoring after merge: the "Tests passed / failed / did not run" line on cards and in run logs; `package.tests` events by outcome, and how many failed records are sandbox problems rather than tests (R-02); cards that reach three rounds on failed tests (R-03); not-run reasons such as a tool hidden in the home folder, which say where the sandbox keeps a project from testing at all.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

As in [basis](basis.md#exit-criteria).

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
