# Ship: readme-shots-commit keeps pictures it did not make

Release decision: **approved by the owner, 2026-12-23**, at head `7f9352f3`; merge on green CI. An earlier yes covered `e5910c66` only and is kept below as history.

- Rollback: revert the merge. No data; the bot would delete hand-made pictures again.
- Monitoring: the next pull request that touches `readme-shots.yml` or `readme-shots.spec.ts`: `terminal.png` stays and the other pictures refresh.
- Limits: Not tested: a live bot run, which needs a pull request that touches the spec. It will show on the next one.

## Signature

Recorded by the authoring agent, not signed for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR 556 to main once CI is green: `.github/workflows/readme-shots-commit.yml` |
| Question | "Reply with your yes naming #556 and `.github/workflows/readme-shots-commit.yml`." (the agent's closing line of its report, which described the `cp --remove-destination` and folder-check change; trust surface `.github/workflows/readme-shots-commit.yml`; Claude Code session) |
| Answer | Ben Huffer: "Yes, I approve #556 at 7f9352f3 (.github/workflows/readme-shots-commit.yml). Record it and merge once CI is green." |
| Given | 2026-12-23T22:00Z (UTC), in the authoring session |
| Head when asked | `7f9352f3` |
| Later changes | This record only (`.nuclear/` is not a trust surface) |
| Limit | Covers PR 556 as it stood at `7f9352f3`; merged only on green CI |

### Earlier yes, now superseded

On 2026-12-23T21:36Z (UTC) the owner answered "Yes, I approve #556 (.github/workflows/readme-shots-commit.yml). Record it and merge once CI is green." at head `e5910c66`. The workflow then changed (`cp --remove-destination`, plain-folder check), so that yes no longer covers the PR and the table above replaces it.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The bot adds and replaces pictures and never deletes one, so a hand-made picture survives any run.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
