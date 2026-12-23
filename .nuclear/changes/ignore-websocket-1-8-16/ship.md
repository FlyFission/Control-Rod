# Ship: Ignore coder/websocket 1.8.16 until the toolchain moves to Go 1.26

Release decision: **approved by the owner, 2026-12-23**, merge on green CI.

- Rollback: revert the merge. No data. Dependabot would propose 1.8.16 again on its next run.
- Monitoring: the next weekly Dependabot run on the gomod entry: no 1.8.16 PR, and other Go bumps still arrive.
- Limits: Not tested: Dependabot reading the rule, which only shows on its next run.

## Signature

Recorded by the authoring agent, not signed for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR 546 to main once CI is green: `.github/dependabot.yml` |
| Question | "Reply with your yes naming #546 (`.github/dependabot.yml`) and #547 (`.github/workflows/`), once CI is green." (the agent's closing line of its report; this PR is #546, trust surface `.github/dependabot.yml`; Claude Code session) |
| Answer | Ben Huffer: "Yes, I approve #546 (.github/dependabot.yml) and #547 (.github/workflows/). Record it and merge once CI is green." |
| Given | 2026-12-23T20:31Z (UTC), in the authoring session |
| Head when asked | `df89997f` |
| Later changes | This record only (`.nuclear/` is not a trust surface) |
| Limit | Covers PR 546 as it stood when asked; merged only on green CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Dependabot proposes no more bumps to a version the toolchain cannot build.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
