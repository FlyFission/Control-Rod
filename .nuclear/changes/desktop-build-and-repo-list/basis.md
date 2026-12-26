# Basis: Desktop app builds on a Mac; worktrees out of the repo list; doctor hint names no wrong folder

On 2026-12-02 the owner asked whether there is a working desktop app ("We should have a working desktop app now right?") and said "Please do, execute." to the follow-ups listed after #278.

- `node scripts/build-desktop.mjs` failed on the owner's Mac at code signing: `ENOENT ... app-runtime/services/api/node_modules/.pnpm/node_modules/@control-rod/api`. `pnpm deploy --legacy` leaves the package's link to itself, pointing back at the source tree's services/api (nine levels up); inside the app bundle it dangles. A scan of the staged runtime found 319 links and that one as the only link leaving the runtime.
- `GET /repos/local` listed BeforeThePour-wt-mac, a linked worktree of BeforeThePour, as its own repository. Cards make their own worktrees from the main repository.
- `controlrod doctor` suggested `folders add ~/projects` for a project whose repository is not in ~/projects: the hint named the project's own root whenever that folder existed, though doctor had just found the repository missing there.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`node scripts/build-desktop.mjs` produces a .dmg on the owner's Apple Silicon Mac; `GET /repos/local` lists no linked worktree and `POST /prompt` refuses one with a clear message; the doctor hint never names a folder that is known not to hold the repository. Doctor and prompt tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
