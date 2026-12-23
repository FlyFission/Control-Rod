# Trace: Get the repo and first run ready for new people

| Need | Code | Test |
| --- | --- | --- |
| The author's notes never reach the checker | `services/api/src/questions.ts` (`AUTHOR_NOTES`), `services/api/src/work.ts` | `services/api/test/signing-policy.test.ts` |
| The later-round brief does not point at `RESPONSE.md` | `services/api/src/brief.ts` | `services/api/test/fenced-findings.test.ts` |
| `doctor` is right on a packaged install | `scripts/lib/doctor.mjs`, `scripts/cr.mjs` | `scripts/test/doctor.test.mjs`, `scripts/test/doctor-run.test.mjs` |
| The checkout keeps its Git link | `daemon/internal/runner/` (`checkout.go`, `tests_baseline.go`, `grok_bridge.go`, `grok_fence_linux.go`) | `checkout_git_link_test.go` |
| A filled submodule stays out | `worktree_patch.go`, `adapter_codex.go`, `services/api/src/folder-diff.ts`, `terminal-status.ts`, `stopped-attempt.ts` | `checkout_git_link_test.go`, `services/api/test/folder-diff.test.ts` |
| `controlrod help` works | `scripts/cr.mjs` | `scripts/test/controlrod-cli.test.mjs` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The public pages match what the code does, `controlrod doctor` is right on a packaged install, and no checker input holds the author's notes about its own work.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
