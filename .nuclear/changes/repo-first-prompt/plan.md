# Plan: repo-first prompt

1. Repo folders: setting, real-path resolution at save, workspace-root rule, passkey on save, `repo-folders.json` written on save and at start.
2. Daemon: read `repo-folders.json` in the checkout host check, with the same entry checks and the file's trust gate.
3. Setup: the Repo folders section, repair of projects whose repo folder is missing (including GitHub `owner/name` projects by folder name).
4. API: `GET /repos/local`, `POST /prompt`, the project-needs-passkey answer, the shared signing-release rule, `expected_to_start`, two `CLI_ROUTES` entries.
5. Board: always-visible prompt bar, repo chip, one-tap project, paste of several lines, double-submit guard, `/` and Esc.
6. CLI: `controlrod "<task>"`, `controlrod folders add|list|remove`, doctor warning for a missing repo folder, API reads the file as the source of truth.
7. Change record and docs; live check on the owner's Mac (owner passkey), then the owner's sign-off.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The owner picks a repo on the board (or types `controlrod "<task>"` inside one), writes a task and presses Enter, and the task runs on this computer in its own worktree and branch, including repos on an external drive named in Repo folders. Agents still work only inside the owner's home folder or a folder the owner named: in Setup with a passkey, or with `controlrod folders add` on this machine, which widens the list without a passkey or an audit event (owner decision D4). The first task in a repo with no project makes one with one passkey tap. Every accept still needs the passkey. The owner signs the trust-surface changes before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
