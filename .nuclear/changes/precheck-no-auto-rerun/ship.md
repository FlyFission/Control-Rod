# Ship: an inconclusive pre-check waits for the person

Release decision: **not yet approved.** The owner has not been asked to merge this change.

- **Not claimed:** that the database-backed tests pass; independent review; behaviour of a live checker told to report "not checkable here".
- The owner's words "Awesome. Push that through to a clean merge and a new PR" were said on 2026-12-08 about the card-edit work. They are not approval of this change.

## Allowlist additions the owner may strike

Added to `packs/software/roles/software-author.tools.md`: ls, cat, head, tail, wc, mkdir, cp, mv, rm, touch, diff, sort, uniq, find, grep, sed, awk, gofmt, rustfmt, tsc, vitest, turbo, make. Only the Claude Code runtime reads this file. It also reaches Claude Code checkers.

## Signature

| Field | Entry |
|---|---|
| Decision | Not yet requested |
| Question | none |
| Answer | none |
| Given | none |
| Head when asked | none |
| Limit | none |
| Recorded by | The agent. Nothing is signed. |

Rollback: revert the merge. No migration; no stored data changes.

Monitoring after merge: cards that sit on "Needs your decision"; a pass whose findings are all "Not checkable here".

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 to FR-07 are met: an inconclusive check queues no author run and the card says it waits on the person; a fail still goes back to the author; an empty patch is nothing to publish; intake, the checker and the author are told what each can do; a run that is not handed out says why in the log.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
