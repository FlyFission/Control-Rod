# Ship: `controlrod cards` lists a capture that is not planned yet without a C-id (#470)

Release decision: **pending the owner's recorded yes**; merge on green CI after it.

- Rollback: revert the merge. No data; `controlrod cards` would list `C-<id>` again.
- Monitoring: the next `controlrod cards` run with a capture waiting for intake: the placeholder shows and no card reads as two.
- Limits: Not tested beyond the unit tests: a run against a live app with a pending capture.

## Signature

Pending. The agent fills this table from the owner's own answer; it never signs for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR 541 to main once CI is green: `scripts/lib/cards.mjs` and `scripts/test/cards.test.mjs` |
| Question | Not asked yet. The agent asks it after the record is pushed, naming this PR and `scripts/lib/cards.mjs` and `scripts/test/cards.test.mjs`. |
| Answer | Pending |
| Given | Pending |
| Head when asked | Pending |
| Later changes | This record only (`.nuclear/` is not a trust surface) |
| Limit | Covers PR 541 as it stood when asked; merged only on green CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A not-yet-planned capture reads "(gets its id once planned)" in `controlrod cards`, and the id appears once planning gives it one.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
