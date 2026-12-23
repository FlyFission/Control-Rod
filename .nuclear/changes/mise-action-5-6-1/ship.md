# Ship: Bump jdx/mise-action from 5.5.0 to 5.6.1

Release decision: **approved by the owner, 2026-12-23**, merge on green CI.

- Rollback: revert the merge. No data.
- Monitoring: the first CI runs after merge: any job that installs tools through `mise-action`.
- Limits: Not tested beyond CI: the action's behavior on a runner that is not on github.com.

## Signature

Recorded by the authoring agent, not signed for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR 547 to main once CI is green: `.github/workflows/` |
| Question | "Reply with your yes naming #546 (`.github/dependabot.yml`) and #547 (`.github/workflows/`), once CI is green." (the agent's closing line of its report; this PR is #547, trust surface `.github/workflows/`; Claude Code session) |
| Answer | Ben Huffer: "Yes, I approve #546 (.github/dependabot.yml) and #547 (.github/workflows/). Record it and merge once CI is green." |
| Given | 2026-12-23T20:31Z (UTC), in the authoring session |
| Head when asked | `4d8790d3` |
| Later changes | This record only (`.nuclear/` is not a trust surface) |
| Limit | Covers PR 547 as it stood when asked; merged only on green CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that installs tools runs the 5.6.1 release of the action, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
