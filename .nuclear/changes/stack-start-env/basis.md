# Basis: Control Rod's own programs start on macOS without the shell's secrets

On macOS a program's start-up environment is readable by other programs the same person runs. Control Rod's launcher, control plane, database and run daemon used to start with the whole environment of the shell that started them, so any token in that shell sat in all four for as long as they ran. On Linux every card already runs in its own process namespace.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Ship the fix as a plain pull request once it passes on the Mac. | Chose "Plain PR once the Mac passes" (decision card "How should the fix go public on the open repo?", owner's project thread "Stop cards reading other programs' secrets") | 2026-12-22T03:13:35Z | Open this pull request; merging still needs the owner's yes naming the protected paths. | Running cards as a separate macOS user. |

## Scope

In scope: `scripts/lib/stack-env.mjs` (new), `scripts/cr.mjs` (start, background start, daemon build), `scripts/lib/instance.mjs` (re-export), `apps/desktop/src/main/lifecycle.ts`, `services/api/src/stack-secrets.ts` (new), `server.ts`, `repo-publish.ts`, `put-on-github.ts`, `repo-git.ts` (host git and gh get the handed-over `GH_TOKEN`), `secret-mask.ts`, tests, one Linux runner test, this record.

## Assumptions and invalidation triggers

- macOS leaves the environment out of what other programs can read for a binary signed with the restrict flag (`codesign -o restrict`); measured on macOS 27.2.1. If `codesign` fails, the build warns and goes on.
- The variables kept are the ones the stack, the agent CLIs and the setup step read. A tool that needs another one stops working on macOS until it is added to `KEEP`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 and FR-02 are met: on macOS the launcher, control plane, database and run daemon start without the shell's secrets, the control plane still gets the ones it uses, and other platforms are unchanged; the scripts, API and desktop suites pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
