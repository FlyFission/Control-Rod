# Trace: Scripts launch-readiness fixes (`cr.mjs`, `doctor.mjs`, `site.test.mjs`)

| Need | Code | Test |
| --- | --- | --- |
| `verify` and `receipt` work in packaged Electron installs without system `node` on `PATH` | `scripts/cr.mjs` (`verify`, `receipt`) | `scripts/test/controlrod-cli.test.mjs`, `scripts/test/receipt.test.mjs` |
| `readiness` is forwarded to the daemon CLI | `scripts/cr.mjs` (`DAEMON_COMMANDS`) | `scripts/test/controlrod-cli.test.mjs` |
| CLI help lists promoted forwarded daemon commands (`check`, `aibom`, `audit`, `readiness`, `runtimes`, `tui`) | `scripts/cr.mjs` (`addHelpText`) | `scripts/test/controlrod-cli.test.mjs` |
| `doctor` treats `opencode` as `ok` and startable on Linux, `--` citing `#505` on macOS, and `--` on other OSes | `scripts/lib/doctor.mjs` (`agentCliRows`, `checkMachine`) | `scripts/test/doctor.test.mjs` |
| `site.test.mjs` checks all built pages without redundant duplicates | `scripts/test/site.test.mjs` (`PAGES`) | `scripts/test/site.test.mjs` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

- Every need above maps to implemented code and a passing automated test.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
