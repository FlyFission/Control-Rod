# Plan: GitHub sign-in survives the macOS start-up environment

1. `GITHUB_TOKENS` lists every token name gh reads; all go in the secrets file on macOS.
2. `hostGitEnv` puts each handed-over token back into the child environment of host git and gh calls only, never into `process.env`; a value already in the environment wins, so gh's own precedence holds.
3. `GH_CONFIG_DIR` and `GH_HOST` (not secrets) are kept in the start-up environment.
4. Each new macOS launch gets its own `CONTROLROD_STACK_LAUNCH` id and its own `stack-secrets-<launch>.json`, so two launches at once never overwrite each other; the control plane reads only its own launch's file and removes it; files a launch left behind are removed by a later launch after ten minutes.
5. Tests for each; the scripts and API suites pass.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-05 and FR-06 are met: on macOS host gh calls still find every token gh reads and a custom gh configuration folder; the scripts and API suites pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
