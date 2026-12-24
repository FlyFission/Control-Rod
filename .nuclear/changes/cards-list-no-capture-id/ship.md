# Ship: `controlrod cards` lists a capture that is not planned yet without a C-id (#470)

Release decision: **the owner signed off the trust-surface change on 2026-12-24** (see Signature); the owner merges on green CI.

- Rollback: revert the merge. No data; `controlrod cards` would list `C-<id>` again.
- Monitoring: the next `controlrod cards` run with a capture waiting for intake: the placeholder shows and no card reads as two.
- Limits: Not tested beyond the unit tests: a run against a live app with a pending capture.

## Signature

Recorded by the agent from the owner's own answer. The agent does not sign for the owner.

| Field | Entry |
|---|---|
| Decision | Sign off the trust-surface change in PR 541: `scripts/lib/cards.mjs` and `scripts/test/cards.test.mjs`. The merge itself is left to the owner |
| Question | "Start the 17 things you sent from the dashboard at 7:34 AM?" (decision card in the owner's project thread, 2026-12-24). The message posted with the card named this pull request and said, in plain words, what it changes: "Control-Rod 541 and 561 change protected files, so its rules need your recorded sign-off. 541 changes a script, and 561 moves one GitHub action to a newer version." That is `scripts/lib/cards.mjs` and `scripts/test/cards.test.mjs`. The option read: "Merges 7 (3 update live sites), records your yes on Control-Rod 541 and 561, updates the 7 stuck branches, and opens drafts on new claude/ branches." |
| Answer | Ben Huffer chose "Do all 17 and sign off 541 and 561" |
| Given | 2026-12-24T12:34:51Z, decision card in the project thread. Recorded by the agent |
| Head when asked | 31e488930c28b6505c4ca9e8b6ce6b08e75d7414 |
| Later changes | This record only (`.nuclear/` is not a trust surface) |
| Limit | Covers PR 541 as it stood when asked; merged only on green CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A not-yet-planned capture reads "(gets its id once planned)" in `controlrod cards`, and the id appears once planning gives it one.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
