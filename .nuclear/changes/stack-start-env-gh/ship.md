# Ship: GitHub sign-in survives the macOS start-up environment

Release decision: **merge to main once the owner's sign-off is recorded below.**

- **Decided:** merge the pull request that carries this record.
- **Not claimed:** independent review; a Mac run of this follow-up.

## Signature

| Field | Entry |
|---|---|
| Decision | (pending) |
| Question | (pending) |
| Answer | (pending) |
| Given | (pending) |
| Head when asked | (pending) |
| Later changes | (pending) |
| Limit | Covers the pull request as it stands when asked |
| Recorded by | The agent, from the owner's answer. No signature or initials are typed for the owner |

Rollback: revert the merge. No migration.

Monitoring after merge: macOS publishing or PR creation that fails for a missing GitHub login.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-05 and FR-06 are met: on macOS host gh calls still find every token gh reads and a custom gh configuration folder; the scripts and API suites pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
