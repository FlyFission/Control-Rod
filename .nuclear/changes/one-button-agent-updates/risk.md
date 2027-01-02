# Risk: one-button agent updates

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | A request makes the daemon run an arbitrary command. | The request, the take answer and the wire carry agent IDs only (spec `AgentId` union); the daemon builds every command from its catalog, the resolved path and a strict-SemVer version. Unknown IDs run nothing. | Any command text accepted from the API or the browser. |
| R-02 | Homebrew's name or brew binary is taken from an attacker-shaped path. | The formula or cask name must be one the catalog lists for that agent, and brew is the one at the same prefix's `bin/brew`, which must exist. | brew run for a name outside the catalog. |
| R-03 | An update replaces a CLI while a run uses it. | Taken only when the daemon holds no run and no spawn receipt names a live process; claims stop while it runs; the control plane hands no new run to the daemon while it waits. Runs already launch from a verified descriptor. | An update started with a run active. |
| R-04 | An update never finishes and holds the board. | Each updater is stopped after 10 minutes, with every process it started, confirmed gone. A late result after the give-up is refused. A running request the daemon has not answered for 12 minutes per agent reads as failed on read, and claims are handed out again. A waiting one can be cancelled. Decided on read, no timer. | New runs held after that limit. |
| R-05 | A non-administrator installs software. | `POST /runtimes/agent-updates` and its cancel refuse anyone whose qualification is not administrator. | A member without the administrator authority starts one. |
| R-06 | A newer build is offered for work unchecked. | The daemon probes every runtime (sandbox preflight, Codex switches) before reporting; a launch still verifies the digest it runs against the probe. Per-run sandboxing is unchanged. | A run of a build no probe saw. |
| R-07 | Updater output leaks something into the app. | Only the last line of output, colour codes removed, at most 300 bytes, goes into the result sentence. | Output beyond that stored. |
| R-08 | An older daemon or an older API. | The capability flag is opt-in: an API without it never sends the header; a daemon without it is never held, and a request is refused unless the daemon's last report offers an update it can run; a waiting one can be cancelled. | A run held for a daemon that cannot update. |

## Selected mode

- **Mode:** Standard
- Basis: touches `daemon/internal/runner/`, `spec/` and `scripts/` (trust surfaces); reversible by revert; no data migration (two keys in `settings`).

## PR #610 follow-up, 2026-12-30

A live installer could affect another installation. Limit the workflow to this repository's PR #610 on disposable hosted Macs with read-only repository access, separate jobs and a clean CLI path. Stop if the selected copy, version or package manager differs from the fixture.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

OB-01 to OB-09 are implemented and tested; the Go, API and web suites pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
