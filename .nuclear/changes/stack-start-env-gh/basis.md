# Basis: GitHub sign-in survives the macOS start-up environment

Follow-up to `stack-start-env` (#534). Review of that change found two ways a macOS start still lost GitHub sign-in: a token in `GITHUB_TOKEN` (or the enterprise token names) was dropped and never handed back, and `GH_CONFIG_DIR`, where gh keeps its login, was left out. A third gap: a secrets file left by a launch that stopped early could be taken by a later launch.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Fix these in a follow-up rather than reopen #534. | Chose "Yes, merge PR 534 when green" (decision card "Merge PR 534 when green, with the one-line fix to scripts/cr.mjs?", owner's project thread "Stop cards reading other programs' secrets") | 2026-12-22T14:24:13Z | #534 merged as approved; this pull request needs its own yes naming its protected paths. | Anything beyond gh's token and configuration names. |

## Scope

In scope: `scripts/lib/stack-env.mjs` (every token name gh reads is handed over; `GH_CONFIG_DIR` and `GH_HOST` kept), `services/api/src/repo-git.ts` (host git and gh get each handed-over token back), the launch id that binds the secrets file to the launch that wrote it (`stack-env.mjs`, `services/api/src/stack-secrets.ts`), their tests, this record.

## Assumptions and invalidation triggers

- gh reads `GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN`, `GITHUB_ENTERPRISE_TOKEN` (`gh help environment`). A new name there needs adding to `GITHUB_TOKENS`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-05 and FR-06 are met: on macOS host gh calls still find every token gh reads and a custom gh configuration folder; the scripts and API suites pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
