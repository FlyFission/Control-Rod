# Ship: repo-first prompt

Release decision: **pending** the live check on the owner's Mac and the owner's sign-off below.

- Rollback: revert the merge, then delete `~/.controlrod/repo-folders.json` (the Control Rod home) to return the daemon to the home-folder rule. No migration; the stored setting is read by older code as unused.
- Monitoring after merge: `controlrod doctor` shows no missing repo folder; the first prompt in a scratch repo reaches needs-you; the daemon log shows no refused checkout for a folder the owner named.
- Limits: the live check has not run; the new screens had no visual pass; the owner-named folder file is last-writer-wins between the signed save and `controlrod folders`; the Repo folders list is checked in the stored setting only at the next signed save.

## Signature

| Field | Entry |
|---|---|
| Decision | **Pending** |
| Question | To be asked by the coordinating session, naming this pull request and each trust surface it changes: `daemon/internal/runner/` (repofolders.go, checkout.go, tests), `services/api/src/auth.ts` (two CLI_ROUTES entries), `scripts/` (cr.mjs, lib/folders.mjs, lib/doctor.mjs, lib/cards.mjs, tests) and `spec/` (api.tsp and its generated output). |
| Answer | Pending |
| When and where | Pending |
| Head when asked | Pending |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The owner picks a repo on the board (or types `controlrod "<task>"` inside one), writes a task and presses Enter, and the task runs on this computer in its own worktree and branch, including repos on an external drive named in Repo folders. Agents still work only inside the owner's home folder or a folder the owner named: in Setup with a passkey, or with `controlrod folders add` on this machine, which widens the list without a passkey or an audit event (owner decision D4). The first task in a repo with no project makes one with one passkey tap. Every accept still needs the passkey. The owner signs the trust-surface changes before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
