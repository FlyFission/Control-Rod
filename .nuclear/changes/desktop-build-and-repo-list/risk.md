# Risk: Desktop app builds on a Mac; worktrees out of the repo list; doctor hint names no wrong folder

- The build change removes links only in the staged copy under apps/desktop/runtime, never in the source tree; any link it drops is printed. If a future dependency needs a link that leaves the runtime, it would also have been broken in the bundle.
- A submodule-style `.git` file (gitdir under `.git/modules/`) is still a repository; only `.git/worktrees/` gitdirs are skipped. Someone who typed a worktree path into POST /prompt directly now gets a refusal; the CLI already resolves a worktree to its main repository.
- Doctor text only; it never changes the exit code.

## Selected mode

- **Mode:** Standard
- Basis: reversible by revert; no migration, no policy, kernel or spec change.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`node scripts/build-desktop.mjs` produces a .dmg on the owner's Apple Silicon Mac; `GET /repos/local` lists no linked worktree and `POST /prompt` refuses one with a clear message; the doctor hint never names a folder that is known not to hold the repository. Doctor and prompt tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
