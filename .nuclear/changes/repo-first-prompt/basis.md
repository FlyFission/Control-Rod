# Basis: repo-first prompt

**Change slug:** `repo-first-prompt`
**Owner:** Ben Huffer
**Date:** 2026-12-01
**Status:** Built, for owner review; the live check on the owner's Mac is pending.

## Mission / need

The owner could not use Control Rod day to day. His repos live at `~/dev/repos`, a link to an external drive, and the workspace-root rule refused any path through a link or outside the home folder, so adding a card failed before an agent started. Starting work was also a form behind a + button, when he thinks and works in repos.

## Proposal

1. Repo folders: a setting where the owner names the folders that hold his repos. Each is resolved to its real path at save, and a workspace path is allowed inside one. Changing the list keeps its passkey. `CONTROLROD_WORKSPACE_ROOT` still works and seeds the list. A project whose repo folder is missing can be repointed.
2. The daemon learns the same folders from a local file, `repo-folders.json` in its own home, written by the signed save and by `controlrod folders add|list|remove`. It applies the same checks and keeps every existing keep-out. It never learns folders from a job.
3. `POST /prompt` and `GET /repos/local`: a task in a repo becomes a card in its own worktree. The prompt returns `expected_to_start`, not a claim that the run started. The CLI token reaches both through two `CLI_ROUTES` entries in `auth.ts`.
4. The board has an always-visible prompt bar with a repo chip. Enter adds the card and, under the project's signing preset, starts it. The first task in a repo with no project makes its project (Balanced) with one passkey tap.
5. `controlrod "<task>"` from inside a repo; `controlrod doctor` warns about a project whose repo folder is missing.

## Out of scope

Hosted (cloud) agent runs. Fresh clones from GitHub. Projects that span several repos. Any change to what needs a passkey at accept, release or SCRAM. A GitHub-only repo in the picker.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Build the repo-first prompt as designed in `docs/superpowers/specs/2026-12-01-repo-first-prompt-design.md`. | "Execute" | 2026-12-01, the owner's Claude Code session with the agent | Build the design as written, including the calls the design lists for the owner to check. | Anything the design excludes (hosted runs, fresh clones, multi-repo projects). |
| D2 | Starting work is repo-first. | "I tend to think and work in repos, so that's what I prefer.  And typically I'll have a project for each repo or maybe a few repos" | 2026-12-01, the owner's Claude Code session with the agent | Pick a repo, not a project; one project per repo is the normal case. | Projects that span several repos. |
| D3 | Agents run on this computer. | "On my computer." | 2026-12-01, the owner's Claude Code session with the agent, asked where the work runs | Agents run on this Mac. | Hosted (cloud) runs. |
| D4 | The daemon learns repo folders from a local file in its own home, not from the API or a job. This touches `daemon/internal/runner/checkout.go`, a trust surface. | "Local file (Recommended)" | 2026-12-01, the owner's Claude Code session with the agent, in reply to the question naming `daemon/internal/runner/checkout.go` as a trust surface | The daemon reads `repo-folders.json` in its home, written by the passkey-signed save and `controlrod folders`, and applies the same checks. | Learning folders from any other source; loosening a keep-out. |
| D5 | After Enter, the task starts running. | "It starts running (Recommended)" | 2026-12-01, the owner's Claude Code session with the agent | Enter adds the card and, under the project's signing preset, starts it. | Starting work somewhere the owner did not choose; skipping the passkey at accept. |
| D6 | The first task in a repo with no project makes its project with one passkey tap, preset Balanced. | none: authoring agent's choice, open to the owner | 2026-12-01, SDD ledger ruling from the coordinating session | Unsigned policies do not release by themselves, and loosening signing is a trust change, so one tap per new repo is the cost. | Skipping the tap at Balanced; a Light preset. |
| D7 | Add the two prompt routes to `CLI_ROUTES` in `services/api/src/auth.ts` instead of a second token check in `prompt.ts`. | none: authoring agent's choice, open to the owner | 2026-12-01, SDD ledger ruling from the coordinating session | One auth implementation. The CLI token still cannot make projects. | Any other CLI route. |
| D8 | `repo-folders.json` is the source of truth once it exists; the API re-reads it when it changes and applies the daemon's file checks. | none: authoring agent's choice, open to the owner | 2026-12-01, SDD ledger ruling from the coordinating session | `controlrod folders add` takes effect without a restart and is not overwritten by the API. | Syncing the stored setting from the file (it catches up at the next signed save). |

## Deviations from the design

- `/` goes to the prompt on the board only, not from every page.
- Active cards stay in the board's columns; they are not listed under the prompt.
- The 409 for a repo with no project is a button ("Make project and start") plus one passkey tap, not an inline prompt that signs on its own.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The owner picks a repo on the board (or types `controlrod "<task>"` inside one), writes a task and presses Enter, and the task runs on this computer in its own worktree and branch, including repos on an external drive named in Repo folders. Agents still work only inside the owner's home folder or a folder the owner named: in Setup with a passkey, or with `controlrod folders add` on this machine, which widens the list without a passkey or an audit event (owner decision D4). The first task in a repo with no project makes one with one passkey tap. Every accept still needs the passkey. The owner signs the trust-surface changes before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
