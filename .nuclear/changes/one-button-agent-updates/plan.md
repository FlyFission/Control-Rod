# Plan: one-button agent updates

1. `agentupdate`: Homebrew detection, `grok update` and `opencode upgrade` as self-updaters, `Status.Updater`, and `Update` (fresh check, Recheck, run, read the version again, plain result).
2. Spec: `AgentUpdate.can_update`, `AgentUpdateResult`, `AgentUpdateTask`, claim flag and 204 header, `/runner/agent-updates/take` and `/{id}/result`, `/runtimes/agent-updates` (POST, DELETE) and `agent_update_request` on `/runtimes`. Regenerate.
3. Runner: claim flag, take when idle, report, probe and check again; re-probe when a binary changes on disk.
4. API: request, cancel, take, result, hold claims; commands in the catalog.
5. App: Update, Update all, status line, Cancel, results; drop the doctor line.
6. Docs: getting started, README command table.

## PR #610 follow-up, 2026-12-30

Stack the two notices. Exercise the actual agent button with a restart notice present. For each manager, install Codex 0.179.0, open the live app as its owner, click once, then compare the runner result, active path, package manager inventory and installed CLI version.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

OB-01 to OB-09 are implemented and tested; the Go, API and web suites pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
