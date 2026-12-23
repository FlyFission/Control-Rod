# Ship: readme-shots-commit keeps pictures it did not make

Release decision: **needs a fresh owner yes**. The owner's yes of 2026-12-23 covers head `e5910c66`; the workflow changed afterwards (`cp --remove-destination`, folder check), so it is asked again.

- Rollback: revert the merge. No data; the bot would delete hand-made pictures again.
- Monitoring: the next pull request that touches `readme-shots.yml` or `readme-shots.spec.ts`: `terminal.png` stays and the other pictures refresh.
- Limits: Not tested: a live bot run, which needs a pull request that touches the spec. It will show on the next one.

## Signature

Recorded by the authoring agent, not signed for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR 556 to main once CI is green: `.github/workflows/readme-shots-commit.yml` |
| Question | "Reply with your yes naming #556 (`.github/workflows/readme-shots-commit.yml`)." (the agent's closing line of its report; trust surface `.github/workflows/readme-shots-commit.yml`; Claude Code session) |
| Answer | Ben Huffer: "Yes, I approve #556 (.github/workflows/readme-shots-commit.yml). Record it and merge once CI is green." |
| Given | 2026-12-23T21:36Z (UTC), in the authoring session |
| Head when asked | `e5910c66` |
| Later changes | The workflow changed after this yes: `cp --remove-destination` and a plain-folder check, added after a review found plain `cp` writes through a branch symlink. This yes does not cover it. |
| Limit | Covers PR 556 at `e5910c66` only. Not enough to merge the current head; a fresh yes is recorded below once given. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The bot adds and replaces pictures and never deletes one, so a hand-made picture survives any run.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
