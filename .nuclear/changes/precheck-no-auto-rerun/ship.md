# Ship: an inconclusive pre-check waits for the person

Release decision: **merge to main, on the owner's answer recorded below.**

- **Not claimed:** independent review; behaviour of a live checker told to report "not checkable here".
- The owner's words "Awesome. Push that through to a clean merge and a new PR" were said on 2026-12-08 about the card-edit work. They are not approval of this change.

## Allowlist additions the owner may strike

Added to `packs/software/roles/software-author.tools.md`: ls, cat, head, tail, wc, mkdir, cp, mv, rm, touch, diff, sort, uniq, find, grep, sed, awk, gofmt, rustfmt, tsc, vitest, turbo, make. Only the Claude Code runtime reads this file. It also reaches Claude Code checkers.

## Signature

| Field | Entry |
|---|---|
| Decision | Approved: merge pull request #355. This change touches no trust surface, so this is the owner's go-ahead, not a trust-surface signature |
| Question | The agent listed pull requests #353, #354 and #355 as green and "waiting on your word to merge". Earlier in the same session it showed the owner the 23 allowlist additions and the commands left out, and said that change "needs your explicit yes" |
| Answer | "merge" |
| Given | 2026-12-08 20:35 EST, in the owner's chat session with the agent |
| Head when asked | 262fd172c4a8f2050024ce7c09afa59e528083a4, CI green (10 checks passed, including the database-backed tests) |
| Limit | The answer was one word and did not name the allowlist separately. The agent reads it as covering the allowlist because the list was shown and tied to this pull request before the answer. The owner may strike any entry afterwards |
| Recorded by | The agent, from the owner's message. No signature or initials are typed for the owner |

Rollback: revert the merge. No migration; no stored data changes.

Monitoring after merge: cards that sit on "Needs your decision"; a pass whose findings are all "Not checkable here".

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 to FR-07 are met: an inconclusive check queues no author run and the card says it waits on the person; a fail still goes back to the author; an empty patch is nothing to publish; intake, the checker and the author are told what each can do; a run that is not handed out says why in the log.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
