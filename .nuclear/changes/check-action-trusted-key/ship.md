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
| Decision | Merge #451 to main |
| Question | The coordinator's project chat update listing the pull requests in flight on 2026-12-11, PR #451 among them |
| Answer | Ben Huffer wrote "Keep pushing these and expediting these. You have my merge permission on all of them." at 2026-12-11T16:04:50Z (UTC) in the project chat |
| Head when asked | `99052836` |
| Later changes | merges of main (conflicts in the card terminal and command list), the repository shell made owner-only, bot screenshot refreshes, and this Signature table |
| Recorded by | Claude, from the owner's own words in the project chat. No signature or initials are typed for him |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

TK-01 is implemented and tested, and the check Action tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
