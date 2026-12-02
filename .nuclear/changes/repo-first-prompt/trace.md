# Trace: repo-first prompt

| Need | Change | Check |
| --- | --- | --- |
| Repos on an external drive are usable | `services/api/src/repo-folders.ts`, `repos.ts`; Setup Repo folders | E-01, E-03 |
| Agents stay in folders the owner named | `daemon/internal/runner/repofolders.go`, `checkout.go` | E-02 |
| The owner can add a folder from a terminal | `scripts/lib/folders.mjs`, `scripts/cr.mjs` | E-05 |
| Projects on a missing folder are repaired | Setup repair list; `project.repoint`; doctor warning | E-03, E-04, E-05 |
| Pick a repo, type, Enter | `services/api/src/prompt.ts`; `apps/web/src/features/board/PromptBar.tsx`, `RepoChip.tsx` | E-03, E-04 |
| First task in a new repo makes its project with one tap | `project-needs-passkey` answer; prompt bar one-tap path | E-03, E-04 |
| Honest start | `expected_to_start`; shared signing-release rule | E-03 |
| `controlrod "<task>"` | `scripts/cr.mjs`, `scripts/lib/cards.mjs`; two `CLI_ROUTES` entries in `auth.ts` | E-03, E-05 |
| It works on the owner's Mac | the live check | E-07 (pending) |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The owner picks a repo on the board (or types `controlrod "<task>"` inside one), writes a task and presses Enter, and the task runs on this computer in its own worktree and branch, including repos on an external drive named in Repo folders. Agents still work only inside the owner's home folder or a folder the owner named: in Setup with a passkey, or with `controlrod folders add` on this machine, which widens the list without a passkey or an audit event (owner decision D4). The first task in a repo with no project makes one with one passkey tap. Every accept still needs the passkey. The owner signs the trust-surface changes before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
