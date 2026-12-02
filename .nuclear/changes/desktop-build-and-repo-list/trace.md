# Trace: Desktop app builds on a Mac; worktrees out of the repo list; doctor hint names no wrong folder

| Need | Change | Evidence |
| --- | --- | --- |
| Desktop .dmg builds | `dropOutsideLinks` in scripts/build-desktop.mjs | E-02: build log on the owner's Mac |
| Launcher packages reach the app | extraResources entry for runtime/node_modules | E-03: the installed app loads http://localhost:7300/ |
| No worktrees in the repo list or as a prompt target | `gitRepoKind` in prompt.ts | prompt.test.ts "a linked worktree is not listed and is not prompted into" |
| Worktrees found wherever git metadata lives | `gitRepoKind` reads `commondir` | prompt.test.ts "--separate-git-dir" case |
| Desktop matches the web palette | icon files, loading.html, index.ts backgroundColor | icon pixel check: (0,242,255) and (10,139,153) |
| Doctor hint never names a wrong folder | `projectRepoRows` | doctor.test.mjs "warns about a project whose repo folder is missing" |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`node scripts/build-desktop.mjs` produces a .dmg on the owner's Apple Silicon Mac; `GET /repos/local` lists no linked worktree and `POST /prompt` refuses one with a clear message; the doctor hint never names a folder that is known not to hold the repository. Doctor and prompt tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
