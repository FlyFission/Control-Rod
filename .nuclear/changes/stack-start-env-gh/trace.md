# Trace: GitHub sign-in survives the macOS start-up environment

| Requirement | Change | Tests and checks | Disposition |
|---|---|---|---|
| FR-05 Host gh calls on macOS get every token gh reads. | `stack-env.mjs` `GITHUB_TOKENS`, `repo-git.ts` `hostGitEnv` | `scripts/test/stack-env.test.mjs`, `services/api/test/stack-secrets.test.ts` | implemented |
| FR-07 A launch's secrets are taken only by that launch's control plane, even with two launches at once; leftovers are removed. | `stack-env.mjs` `stackStartEnv`, `stack-secrets.ts` | `scripts/test/stack-env.test.mjs`, `services/api/test/stack-secrets.test.ts` | implemented |
| FR-06 A custom gh configuration folder still applies on macOS. | `stack-env.mjs` `KEEP` | `scripts/test/stack-env.test.mjs` | implemented |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-05 and FR-06 are met: on macOS host gh calls still find every token gh reads and a custom gh configuration folder; the scripts and API suites pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
