# Trace: one-button agent updates

| ID | Requirement | Code | Test |
|---|---|---|---|
| OB-01 | Commands come from a fixed list for the copy found; requests name agents only. | `daemon/internal/agentupdate/run.go`, `agentupdate.go` (`brewUpgrade`, `Updater`) | `run_test.go` (all), `agentupdate_test.go` `TestCheckOffersTheAgentsOwnUpdaterOutsideNpm`; `services/api/test/agent-updates.test.ts` "names agents only" |
| OB-02 | Between runs: taken only with no run held; new runs held while it waits or runs. | `runner/daemon.go` claim loop, `services/api/src/app.ts` claim | `runner/updates_test.go` `TestDaemonRunsARequestedUpdateBetweenRuns`; API "names agents only" |
| OB-03 | After an update, every runtime is probed and checked again; a changed binary triggers the same. | `runner/updates.go` `runAgentUpdate`, `recheckAgents`, `takeChanged` | `TestDaemonRunsARequestedUpdateBetweenRuns`, `TestAChangedBinaryIsNoticedOnce` |
| OB-04 | Plain result per agent: updated, current, failed (with the reason), manual. | `run.go` `updateOne`, `failure` | `run_test.go` `TestUpdateSaysWhyNothingChanged` |
| OB-05 | Administrator only; daemon routes need the daemon token. | `app.ts` `updateAdmin`, `asDaemon` | API "asking needs a signed-in person" |
| OB-06 | App: Update, Update all, one status line, Cancel, results; no terminal or doctor step for an updatable agent. | `apps/web/src/components/AgentUpdates.tsx` | `agent-updates.test.tsx` "Agent updates: Update button" |
| OB-08 | Codex from 0.175.0 is not refused for `daemon_updates`; agents older than tested point at Update. | `runner/sandbox.go` `CodexSafeFeatures`, `adapter_grok.go`, `adapter_opencode.go` | `updates_test.go` `TestCodexDaemonUpdatesDoesNotRefuseCodex`; evidence/codex-daemon-updates.md |
| OB-09 | Pickers mark an agent refused on this machine. | `apps/web/src/lib/useAgents.ts` `useRuntimeHolds`, BoardView, NewWorkModal, ProjectModal | `runtime-holds.test.tsx` |
| OB-07 | No "not offered for work until qualified" wording anywhere. | `AgentUpdates.tsx`, `daemon/cmd/controlrod/agents.go` | `agents_test.go` `TestUpdateRunsTheAgentsOwnUpdaterAfterYes`; web "no doctor step after Codex" |

## PR #610 follow-up, 2026-12-30

OB-01, OB-03 and OB-04. The browser regression is in `apps/web/e2e/agent-update-notices.spec.ts`. The one-time macOS test covered the click through the API, daemon and installer. It is in the history of PR #610 at `588b036`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

OB-01 to OB-09 are implemented and tested; the Go, API and web suites pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
