# Ship: restart after SCRAM on a press while passkeys are deferred

Release decision: **merge to main once the owner's sign-off is recorded below.**

- **Decided:** merge the pull request that carries this record.
- **Not claimed:** independent review.

## Signature

| Field | Entry |
|---|---|
| Decision | Merge #450 to main |
| Question | "Merge PR 450 (SCRAM restart without a passkey, auto-restart a dead run daemon)?" (decision card in the owner's project thread "Test Control Rod end to end", 2026-12-11) |
| Answer | Ben Huffer chose "Yes, merge PR 450" |
| Given | 2026-12-11T13:30:18Z (UTC) |
| Head when asked | `afae269` |
| Later changes | this Signature table only |
| Limit | Covers the pull request as it stands when asked |
| Recorded by | The agent, from the owner's answer. No signature or initials are typed for the owner |

Rollback: revert the merge. No migration; records made by a press stay valid records.

Monitoring after merge: a SCRAM that cannot be restarted on a fresh install; a restart or review record without an assertion made while passkeys are on.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 and FR-02 are met: while passkeys are deferred, the signed-in owner restarts after SCRAM, and reviews quarantined runs, with a press recorded as unsigned; with passkeys on, both still need a passkey; the suites listed in verification pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
