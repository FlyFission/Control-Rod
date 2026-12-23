# Ship: Redo a conflicting pull request on the latest code

Release decision: **pending the owner's yes for `spec/`.**

- Rollback: revert the merge. No migration. Redo cards already on the board stay ordinary cards.
- Monitoring after merge: the next conflicting pull request should offer "Redo on the latest code", and the card it makes should open its own pull request.
- Limits: no real conflict on GitHub was exercised.

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge, changing `spec/` | not asked yet | no answer yet | deferred | deferred | deferred |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On an accepted card whose own pull request is open and conflicts with its base, one press puts a card on the board that starts from the newest base with the old change attached. Once accepted it opens a pull request of its own that names the one it replaces. The old pull request and its branch are never changed. One such card is made per head. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
