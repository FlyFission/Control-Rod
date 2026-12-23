# Ship: Redo a conflicting pull request on the latest code

Release decision: **approved to merge, `spec/` included; see the signature below.**

- Rollback: revert the merge. No migration. Redo cards already on the board stay ordinary cards.
- Monitoring after merge: the next conflicting pull request should offer "Redo on the latest code", and the card it makes should open its own pull request.
- Limits: no real conflict on GitHub was exercised.

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge, changing `spec/` | "Merge PR 545, including its addition to the protected spec/ folder?" | "Yes, merge it" | 2026-12-23 10:03 AM ET | Decision card in the project thread, asked at `0ad10ef`. `spec/` is the same at `cccb8cf`, which fixes a review finding outside it | Claude (this pull request's author) |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On an accepted card whose own pull request is open and conflicts with its base, one press puts a card on the board that starts from the newest base with the old change attached. Once accepted it opens a pull request of its own that names the one it replaces. The old pull request and its branch are never changed. One such card is made per head. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
