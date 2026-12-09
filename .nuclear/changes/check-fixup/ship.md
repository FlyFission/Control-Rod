# Ship: Fix a failing check in one press

Release decision: **yes**, merge once CI is green (owner's recorded yes below; changes what an agent receives and what is pushed).

- Rollback: revert the merge. No data or migration. Follow-up cards already made stay ordinary cards; their publish would then open a new draft pull request instead of updating.
- Monitoring after merge: on the owner's Mac, an accepted card with failing checks shows "Fix the failing checks"; pressing it puts a card on the board; once that card is accepted, the same pull request gains one commit and its checks run again.

- Limits: no live gh run against GitHub in the cloud container; gh answers are scripted and the push goes to a local bare remote. First use on the owner's Mac is the proof.

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge the eight upgrade PRs of the 2026-12-09 plan, this one included (step 4, which the plan named as needing this change record), once CI is green; `spec/` change is additive | Decision card: "Merge each of the 8 upgrade PRs into main when its checks pass?" | Chose "Yes, merge each on green" | 2026-12-09 04:17 UTC | Ben's project thread with the agent | Recorded by the agent; not the maintainer's signature or initials |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On an accepted card whose own draft pull request is open with failing checks, one press puts a follow-up card on the board that works on that pull request's branch, carrying the failed logs as an evidence attachment. Once that card is accepted, its one commit is pushed to the same pull request only while the branch on GitHub still ends where the fix started; otherwise nothing is pushed and the card says why. API and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
