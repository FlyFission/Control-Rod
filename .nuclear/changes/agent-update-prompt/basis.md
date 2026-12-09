# Basis: agent update prompt

**Change slug:** `agent-update-prompt`
**Related risk record:** `risk.md`
**Owner:** Ben Huffer
**Date:** 2026-11-22
**Decision this basis supports:** whether the daemon may tell the person, at startup, which agent CLIs have a newer version, and install one when the person asks.

## Mission / need

The owner asked (2026-11-22) for the startup prompt Orchestrator (agent-orchestrator, Apache-2.0) shows: each connected agent CLI with its installed and latest version, an Update per agent and an Update all. Outdated CLIs miss bug fixes and new models, and keeping five of them current by hand is one more terminal to juggle.

## What this change does

- `controlrod daemon` checks once at startup, in the background, and logs one line naming each outdated agent. It never installs. `--no-update-check` or `CONTROLROD_UPDATE_CHECK=0` turns the check off.
- `controlrod agents` prints every built-in agent found on PATH with installed and latest version and the exact command an update would run.
- `controlrod agents update [agent...]` shows each command and asks before running it; `--all` shows every command and asks once; `--yes` is for a person who has read them.
- Latest versions come from the npm registry (`CONTROLROD_NPM_REGISTRY` for a mirror). Only a CLI installed by npm from the package the catalog names gets a command (`npm install --global <package>@<version>`); a Homebrew or native install is reported with its path and left alone. Antigravity has no known public package, so its latest version is not checked.

## The panel in the app (spec change approved by the owner, 2026-11-22; narrowed 2026-11-23)

The owner chose, on 2026-11-22, to extend the contract for a panel in the web app. `spec/api.tsp` gains `Runner.AgentUpdate` and `Runner.AgentId`, an optional `agent_updates` on the daemon's claim, and an optional `agent_updates` on `GET /runtimes`. All are additive; no field changes meaning and no major version moves.

- The daemon reports, on its claims, each outdated agent and whether npm's global copy is installed (`npm_global`), never command text; nothing before its startup check finishes, and an empty list once nothing is outdated.
- The app shows a card when it opens: each agent with installed and latest version and the npm command, which the app builds from a fixed package per agent and the strict SemVer `latest`, with a Copy button. Dismissing hides that version in this browser.
- Nothing in the browser or the control plane installs anything. An earlier version let an administrator ask the daemon to install (a signed `runtime.update`, a take route, a daemon id and an install lock); four rounds of independent review kept finding gaps in running installs on a host from the browser, so on 2026-11-23 it was narrowed to showing the command. The person runs it in a terminal, or runs `controlrod agents update`, which asks first.

The idea is Orchestrator's; no code was copied (THIRD_PARTY_NOTICES.md).

## Amendment 2026-12-08

- Claude Code and Codex found outside npm's global folder are now offered their own updater (`claude update`, `codex update`) in the app card and in `controlrod agents update`, which still shows the command and asks first.
- R-11 holds: `Status.Command` stays nil for it, so the daemon reports `npm_global` false and no command text; the app builds the command from a fixed table by agent id, and only when the daemon's note says the agent was found outside npm (a row kept from an incomplete check, R-12, has no such note and offers no command).
- R-03's stop condition "a command offered for a non-npm install" is narrowed to "an npm command offered for a non-npm install": the agent's own updater updates the copy it belongs to.
- The vendor's updater chooses the version and the method; Control Rod does not fix the version for it.
- No owner decision is recorded for this amendment: it is the authoring agent's choice, open to the owner.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

AU-01 to AU-06 are implemented with failed-first (mutation) evidence, and the daemon tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
