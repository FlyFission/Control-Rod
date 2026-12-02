# Ship: Desktop app builds on a Mac; worktrees out of the repo list; doctor hint names no wrong folder

Release decision: **approved by the owner** on 2026-12-02 (see Signature below); merge once CI is green.

- Rollback: revert the merge. No migration.
- Monitoring after merge: `node scripts/build-desktop.mjs` keeps producing a .dmg; the board's repo list shows no worktrees.
- Limits: the .dmg is ad-hoc signed and arm64 only; no CI job builds it; the app was checked reusing a running Control Rod, not starting its own from cold.

After the sign-off, commits on top changed no trust-surface file: services/api/src/prompt.ts and its test, apps/desktop (icon, loading page, window colour, vitest config) and this record.

## Signature

| Field | Entry |
|---|---|
| Decision | **Approved.** Merge of pull request #281 with its trust-surface changes, once CI is green. Recorded by the agent (Claude); not the owner's signature. |
| Question | "Sign-off for PR #281 (the desktop app builds and opens; worktrees out of the repo list; doctor hint fix), at head d49d2f80. It changes these trust surfaces: scripts/build-desktop.mjs (after pnpm deploy, it removes links that lead outside the bundled runtime; it touches only the staged copy, never your source tree); scripts/lib/doctor.mjs (the hint no longer names a folder); scripts/test/doctor.test.mjs (its test). The rest isn't a trust surface: electron-builder copies the launcher's node_modules (this fixes the 'proper-lockfile' error you saw), and the repo list skips git worktrees. Do you sign off on merging #281 as it stands at d49d2f80, once CI is green?" |
| Answer | "Yes, sign off and merge" (option chosen in the owner's chat with the agent) |
| When and where | 2026-12-02 about 9:44 AM America/New_York (UTC-05:00), the owner's Claude Code session with the agent |
| Head when asked | `d49d2f80` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`node scripts/build-desktop.mjs` produces a .dmg on the owner's Apple Silicon Mac; `GET /repos/local` lists no linked worktree and `POST /prompt` refuses one with a clear message; the doctor hint never names a folder that is known not to hold the repository. Doctor and prompt tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
