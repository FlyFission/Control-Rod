# Ship: readme-shots-commit keeps pictures it did not make

Release decision: **pending the owner's recorded yes**; merge on green CI after it.

- Rollback: revert the merge. No data; the bot would delete hand-made pictures again.
- Monitoring: the next pull request that touches `readme-shots.yml` or `readme-shots.spec.ts`: `terminal.png` stays and the other pictures refresh.
- Limits: Not tested: a live bot run, which needs a pull request that touches the spec. It will show on the next one.

## Signature

Pending. The agent fills this table from the owner's own answer; it never signs for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR the new PR to main once CI is green: `.github/workflows/readme-shots-commit.yml` |
| Question | Not asked yet. The agent asks it after the PR is open, naming this PR and `.github/workflows/readme-shots-commit.yml`. |
| Answer | Pending |
| Given | Pending |
| Head when asked | Pending |
| Later changes | This record only (`.nuclear/` is not a trust surface) |
| Limit | Covers PR the new PR as it stood when asked; merged only on green CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The bot adds and replaces pictures and never deletes one, so a hand-made picture survives any run.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
