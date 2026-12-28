# Ship: Scripts launch-readiness fixes (`cr.mjs`, `doctor.mjs`, `site.test.mjs`)

Release decision: **approved by the owner, 2026-12-27** (the table below); ready to merge on green CI.

- Rollback: revert the merge commit. No database or schema changes.
- Monitoring: CI runs `scripts/test/*.test.mjs`, site build, and governance checks on every platform.
- Limits: Local verification runs on Linux; macOS and Windows behaviors in `scripts/lib/doctor.mjs` are exercised via fake platform fixtures in `scripts/test/doctor.test.mjs` and validated across hosted runners in CI.

## Signature

Recorded by the authoring agent, not signed for the owner.

| Field | Entry |
|---|---|
| Decision | Sole-maintainer sign-off for PR #590 trust-surface changes |
| Question | "Please reply with an explicit yes approving both PRs below: 2. PR #590 (trust surfaces: scripts/cr.mjs, scripts/lib/doctor.mjs, scripts/test/controlrod-cli.test.mjs, scripts/test/doctor.test.mjs, scripts/test/site.test.mjs, unchanged since d66918d94b0c0dddf985cd874d8d5e647291b6c9)" |
| Answer | "yes" |
| Given | `2026-12-27T18:56:12-08:00` (chat session) |
| Head when asked | `c32e433f5382fd4f04b8fa1a9b3257002f5760de` (trust-surface files unchanged since `d66918d94b0c0dddf985cd874d8d5e647291b6c9`) |
| Later changes | none to trust-surface files (`ship.md` only) |
| Limit | Covers only `scripts/cr.mjs`, `scripts/lib/doctor.mjs`, `scripts/test/controlrod-cli.test.mjs`, `scripts/test/doctor.test.mjs`, and `scripts/test/site.test.mjs` at head `c32e433f5382fd4f04b8fa1a9b3257002f5760de` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- Sole maintainer reviews and signs off on the opened PR head and CI is green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
