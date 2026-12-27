# Ship: Scripts launch-readiness fixes (`cr.mjs`, `doctor.mjs`, `site.test.mjs`)

Release decision: **pending** (Draft PR opened for sole-maintainer sign-off on the final PR head).

- Rollback: revert the merge commit. No database or schema changes.
- Monitoring: CI runs `scripts/test/*.test.mjs`, site build, and governance checks on every platform.
- Limits: Local verification runs on Linux; macOS and Windows behaviors in `scripts/lib/doctor.mjs` are exercised via fake platform fixtures in `scripts/test/doctor.test.mjs` and validated across hosted runners in CI.

## Signature

Recorded by the authoring agent, not signed for the owner.

| Field | Entry |
|---|---|
| Decision | Pending sole-maintainer sign-off to merge the `/scripts/` trust-surface fixes on the opened Draft PR head |
| Question | Pending final review of the opened Draft PR head |
| Answer | Pending (owner gave initial implementation authorization `"Yes to all"` on 2026-12-27; final sign-off on the opened PR head is still required before merge) |
| Given | Pending |
| Head when asked | Pending |
| Later changes | None |
| Limit | Must not merge until CI is green and the sole maintainer records explicit sign-off on the PR head |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- Sole maintainer reviews and signs off on the opened PR head and CI is green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
