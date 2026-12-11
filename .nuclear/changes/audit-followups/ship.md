# Ship: close the audit review's sign-in and release follow-ups

Release decision: **merge to main, on the owner's recorded yes below.**

- **Proposed:** merge to main.
- **Known:** a browser holding a session from before sessions named their passkey signs in again once when passkeys are on (R-04).
- **Not claimed:** the release check has not run on a real release yet.

Rollback: revert the commit.

Monitoring after merge: the next release's resolve job, and any report of the token refusing while the owner is active.

## Signature

| Field | Entry |
|---|---|
| Decision | Merge #471 to main when green |
| Question | "Let me change two protected files to close the last review items?" (decision card in the owner's project thread "Audit Control Rod's security", 2026-12-11) |
| Answer | Ben Huffer chose "Yes, change both" at 2026-12-11T17:39:31Z (UTC); the option said "Then I merge on green." |
| Head when asked | `2b246132` |
| Later changes | the two protected edits, their tests and this record |
| Recorded by | Claude, from the owner's own choice on a card. No signature or initials are typed for him |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

AF-01 to AF-03 are implemented and tested, and the API tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
