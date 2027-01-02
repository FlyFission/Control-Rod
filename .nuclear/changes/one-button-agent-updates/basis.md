# Basis: one-button agent updates

**Change slug:** `one-button-agent-updates`
**Related risk record:** `risk.md`
**Owner:** Ben Huffer
**Date:** 2026-12-11
**Decision this basis supports:** whether the app's agent-updates card updates agents for the person, instead of showing a command to run in a terminal and then `controlrod doctor`.

## Mission / need

The card listed each outdated agent with a command to copy, a terminal step, and for Codex a `controlrod doctor` step and a line saying Codex "is not offered for work until it has" been qualified. That line has been untrue since `trust-agent-updates` (#218): a newer Codex has its unqualified features switched off per run, and is seated. What remained was a gap of up to one probe interval (5 minutes) after an update, in which the new build's digest had not been probed. Grok installed by its own installer, the most common Grok install, got no command at all.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
| --- | --- | --- | --- | --- | --- |
| 1 | Replace copy-and-run with an Update button in the app | "Do we have to have folks run Control Run Doctor, or can't they just hit an install button or update button there?  We just need to make it more convenient." | 2026-12-10, 9:47 PM America/New_York, project thread "Update agents with one button" | One Update per agent and Update all; the daemon runs the update and re-checks on its own; no terminal or doctor step. This supersedes the 2026-11-23 "show the command only" choice in `agent-update-prompt`. | Updating Control Rod itself; Antigravity, which publishes no version Control Rod can look up |
| 2 | Run updates between runs, held from new work | none: authoring agent's choice, open to the owner | 2026-12-11, this record | The card already said "Update between runs". An update waits until the daemon holds no run, and no new run is handed out meanwhile, so it always finishes. | Interrupting a running card |
| 3 | Only an administrator may ask | none: authoring agent's choice, open to the owner | 2026-12-11, this record | Installing software on the host is an administrator's act; a local install's owner is its administrator. No passkey: the request names agents only and the commands are fixed. | Signed approval |

## What this change does

- **Daemon** (`agentupdate.Update`): for each named agent, a fresh check picks one command from a fixed list for the copy found: `npm install --global <package>@<latest>` for npm's global copy, `<prefix>/bin/brew upgrade [--cask] <name>` for a Homebrew Cellar or Caskroom copy under a catalog name, else the agent's own updater on the resolved executable (`claude update`, `codex update`, `grok update`, `opencode upgrade`). The agent is read again right before (Recheck) and its version right after; the result is one plain sentence.
- **Between runs**: the daemon says on its claims that it runs updates. While an update waits, the control plane hands such a daemon no new run and marks its 204 with `X-Controlrod-Agent-Update: pending`; the daemon takes it only when it holds no run and claims nothing until it is done.
- **No doctor step**: afterwards the daemon probes every runtime and runs the update check again, so the new build is ready for work at once and the card clears. The daemon also does this when it sees an agent's binary change on disk, so a terminal update is picked up without waiting for the next probe.
- **App**: Update per agent, Update all for two or more, one status line while it waits or runs, a Cancel while it waits, and a plain result per agent ("Codex CLI updated to 0.177.0. Ready for work."). An agent the daemon cannot update keeps the copy-command fallback.
- **Codex 0.175.0 and newer seated again**: `daemon_updates`, which only managed policy can turn off, refused every Codex from 0.175.0. Measured (evidence/codex-daemon-updates.md): it governs the background app-server daemon a run never starts, so it is added to the safe list. Grok and OpenCode builds older than tested now say to press Update.
- **Pickers**: an agent this machine's daemon found but refused reads "update needed" (or "not ready here") in the column, card and project pickers, with the reason as its tooltip.
- **Wording**: the "run controlrod doctor ... not offered for work until it has" line is gone from the app and `controlrod agents update`.

## Follow-up, 2026-12-23: an update never leaves an agent broken

The owner: "when I clicked update, my codex CLI wouldn't be working." Reproduced in [evidence/interrupted-update.md](evidence/interrupted-update.md). Three changes:

- Once an updater has started, stopping Control Rod waits for it (up to its own 10-minute limit) instead of killing it, and the result is still reported. The updater prints to a file, so it also finishes if the daemon is killed.
- When an npm-installed agent does not answer `--version` after its update (asked three times), the version it had is installed again and the app says so. The same holds for `controlrod agents update`. Agents with their own updater or from Homebrew get a plain message instead.
- An agent that disappears or stops being ready when its files change is probed again every 5 seconds, 12 times at most, rather than waiting for the next 5-minute probe.

## PR #610 follow-up, 2026-12-30

The owner asked for the popup fix in a draft and for an actual Mac upgrade through each supported package manager. A browser request alone cannot prove that the active binary changed.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

OB-01 to OB-09 are implemented and tested; the Go, API and web suites pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
