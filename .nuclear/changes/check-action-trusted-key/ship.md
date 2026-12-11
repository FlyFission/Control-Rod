# Ship: the check Action checks the seal key

Release decision: **merge to main, on the owner's recorded yes below.**

- **Proposed:** merge to main.
- **Known:** a workflow that gated on `true` with no key now sees `key-not-checked` (R-02).
- **Not claimed:** the Action was not run inside GitHub Actions; its steps were run by the test harness.

Rollback: revert the commit. The Action reports as before.

Monitoring after merge: workflows that report `key-not-checked` and ask how to get the key.

## Signature

| Field | Entry |
|---|---|
| Decision | Pending: merge to main |
| Question | deferred: filled when the owner answers the merge card |
| Answer | deferred: filled when the owner answers the merge card |
| Head when asked | deferred: filled when the owner answers the merge card |
| Later changes | deferred: filled when the owner answers the merge card |
| Recorded by | Claude, from the owner's own choice on a card. No signature or initials are typed for him |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

TK-01 is implemented and tested, and the check Action tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
