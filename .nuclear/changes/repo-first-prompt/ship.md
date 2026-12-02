# Ship: repo-first prompt

Release decision: **approved by the owner** on 2026-12-02 (see Signature below); merge once CI is green. The live check on the owner's Mac (E-07) follows the merge.

- Rollback: revert the merge, then delete `~/.controlrod/repo-folders.json` (the Control Rod home) to return the daemon to the home-folder rule. No migration; the stored setting is read by older code as unused.
- Monitoring after merge: `controlrod doctor` shows no missing repo folder; the first prompt in a scratch repo reaches needs-you; the daemon log shows no refused checkout for a folder the owner named.
- Limits: the live check has not run; the new screens had no visual pass; the owner-named folder file is last-writer-wins between the signed save and `controlrod folders`; the Repo folders list is checked in the stored setting only at the next signed save.

## Signature

| Field | Entry |
|---|---|
| Decision | **Approved.** Merge of pull request #278 with its trust-surface changes, once CI is green. Recorded by the agent (Claude); not the owner's signature. |
| Question | "Sign-off for PR #278 (pick a repo, type, it runs: Repo folders on external drives, the board prompt, controlrod "<task>"), at head 84b2106c. It changes these trust surfaces: daemon/internal/runner/checkout.go, repofolders.go and repofolders_test.go (the daemon reads your Repo folders file and allows checkouts inside those folders, with every existing keep-out still applied); services/api/src/auth.ts (two routes added to the terminal token's list: GET /repos/local and POST /prompt; it still can't make projects, sign, accept or change settings); scripts/cr.mjs, scripts/lib/cards.mjs, lib/doctor.mjs, lib/folders.mjs and three new tests in scripts/test/ (controlrod "<task>", controlrod folders, the doctor warning); spec/api.tsp and spec/generated/openapi/openapi.json (additive only). Every task and the whole branch were independently reviewed; CI is re-running on this head. Do you sign off on merging #278 as it stands at 84b2106c, once CI is green?" |
| Answer | "Yes, sign off and merge" (option chosen in the owner's chat with the agent) |
| When and where | 2026-12-02 about 6:37 AM America/New_York (UTC-05:00), the owner's Claude Code session with the agent |
| Head when asked | `84b2106c36c9cc55d4fcf4a2185d2599c6eb89e8` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The owner picks a repo on the board (or types `controlrod "<task>"` inside one), writes a task and presses Enter, and the task runs on this computer in its own worktree and branch, including repos on an external drive named in Repo folders. Agents still work only inside the owner's home folder or a folder the owner named: in Setup with a passkey, or with `controlrod folders add` on this machine, which widens the list without a passkey or an audit event (owner decision D4). The first task in a repo with no project makes one with one passkey tap. Every accept still needs the passkey. The owner signs the trust-surface changes before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
