# Ship: Bump jdx/mise-action from 5.6.1 to 5.6.2

Release decision: **approved by the owner, 2026-12-25** (the table below); merged on green CI in 8c2cdb2d.

- Rollback: revert the merge. No data.
- Monitoring: the next runs of the six workflows on main after merge: they install tools through mise as before.
- Limits: Not tested beyond CI: nothing; every affected workflow runs in CI on this PR.

## Signature

Recorded by the authoring agent, not signed for the owner.

| Field | Entry |
|---|---|
| Decision | Merge PR 574 to main once CI is green: the six workflow files under `.github/workflows/` |
| Question | "Sign-off for #574 (`.github/workflows/`, mise-action 5.6.2). Record it and merge once CI is green." (the agent's closing line of its triage report; this PR is #574, trust surface the six workflow files under `.github/workflows/`; Claude Code session) |
| Answer | Ben Huffer: "Yes I approve 1, 2, yes, 3. sure" (item 1 of the three decisions the agent asked for: #574's sign-off) |
| Given | 2026-12-25T00:56Z (UTC), in the authoring session |
| Head when asked | `910d3eebeebc80e0a1c33bd1a73c1b11580b6a9f` (the readme-shots bot's screenshot refresh, `910d3eeb`, was already the head; docs only) |
| Later changes | This record only (`.nuclear/` is not a trust surface) |
| Limit | Covers PR 574 as it stood when asked; merged only on green CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every workflow that runs mise-action uses the 5.6.2 release, pinned by commit SHA.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
