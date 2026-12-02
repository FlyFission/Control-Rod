# Ship: Desktop app builds on a Mac; worktrees out of the repo list; doctor hint names no wrong folder

Release decision: pending the owner's recorded yes for the trust surfaces (scripts/build-desktop.mjs, scripts/lib/doctor.mjs, scripts/test/doctor.test.mjs); merge once CI is green.

- Rollback: revert the merge. No migration.
- Monitoring after merge: `node scripts/build-desktop.mjs` keeps producing a .dmg; the board's repo list shows no worktrees.
- Limits: the .dmg is ad-hoc signed and arm64 only; no CI job builds it; the app was checked reusing a running Control Rod, not starting its own from cold.

## Signature

| Field | Entry |
|---|---|
| Decision | Pending. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`node scripts/build-desktop.mjs` produces a .dmg on the owner's Apple Silicon Mac; `GET /repos/local` lists no linked worktree and `POST /prompt` refuses one with a clear message; the doctor hint never names a folder that is known not to hold the repository. Doctor and prompt tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
