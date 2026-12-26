# Plan: Desktop app builds on a Mac; worktrees out of the repo list; doctor hint names no wrong folder

1. scripts/build-desktop.mjs: `dropOutsideLinks(apiStage, runtimeDir)` after `pnpm deploy` removes every link that dangles or leads outside the runtime, printing each.
2. services/api/src/prompt.ts: `gitRepoKind` tells a linked worktree (`.git` file whose gitdir is under `.git/worktrees/`) from a repository; the list skips it and `POST /prompt` refuses it (404 repo-not-found, "is a git worktree. Choose its main repository").
3. scripts/lib/doctor.mjs: the hint becomes "If no Repo folder holds it yet, first run: controlrod folders add <the folder that holds it>", with no folder named.
4. apps/desktop/electron-builder.config.mjs: a second extraResources entry copies runtime/node_modules to app-runtime/node_modules.
5. Linked worktrees are found by the `commondir` file in their gitdir, so a repository made with `--separate-git-dir` is covered too (Codex review on #281).
6. Desktop look matches the web app's Cherenkov palette (owner: "the control rod app has orange in it isstead of chrenkov blue like the app? so I'm confused."): icon.svg/png/icns/ico, the loading page and the window background use the web tokens (#00f2ff, #0a8b99, #06090f). The tray's amber waiting dot stays: it is the web's --needs colour.
7. apps/desktop/vitest.config.mjs skips runtime/, release/ and dist/, so tests after a build run only the shell's own.
8. Tests: prompt.test.ts "a linked worktree is not listed and is not prompted into"; doctor.test.mjs updated.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`node scripts/build-desktop.mjs` produces a .dmg on the owner's Apple Silicon Mac; `GET /repos/local` lists no linked worktree and `POST /prompt` refuses one with a clear message; the doctor hint never names a folder that is known not to hold the repository. Doctor and prompt tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
