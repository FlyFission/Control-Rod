# Trace: Control Rod's own programs start on macOS without the shell's secrets

| Requirement | Change | Tests and checks | Disposition |
|---|---|---|---|
| FR-01 On macOS the stack starts with only the variables it uses. | `stack-env.mjs`, `cr.mjs`, `lifecycle.ts` | `scripts/test/stack-env.test.mjs`, `apps/desktop` suite | implemented |
| FR-02 The control plane still gets the secrets it uses, and run logs still hide them. | `stack-secrets.ts`, `server.ts`, `repo-publish.ts`, `put-on-github.ts`, `repo-git.ts`, `secret-mask.ts` | `services/api/test/stack-secrets.test.ts`, `secret-mask.test.ts`, publish tests | implemented |
| FR-03 The run daemon built on macOS hides its environment. | `cr.mjs` `buildDaemon` | real Mac (see verification) | implemented |
| FR-04 Linux card fences already hide other processes. | none | `TestFenceHidesOtherProcesses` | unchanged, now tested |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 and FR-02 are met: on macOS the launcher, control plane, database and run daemon start without the shell's secrets, the control plane still gets the ones it uses, and other platforms are unchanged; the scripts, API and desktop suites pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
