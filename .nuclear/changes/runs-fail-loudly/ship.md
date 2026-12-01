# Ship: Runs that stall or fail silently now fail loudly, with the reason

Release decision: **pending**. The merge is the owner's decision.

- Rollback: revert the merge. No data or migration. A daemon built from this change still works against an API without it (the extra claim field is ignored there), and an older daemon works against this API.
- Monitoring after merge: a run whose agent hits its usage limit reads "The agent's usage limit is reached. Wait for it to reset..." with the agent's words; a broken queued run reads "Not started: ..." while other runs start; a pull request never stays at "opening" past 15 minutes.
- Limits: the vendor reasons are matched from text the CLIs print today and may need new patterns when a CLI changes its wording; an unmatched failure still shows the agent's own words. Tests use the fake runtime and recorded CLI lines, not a real used-up subscription. Group members are reached by pidfd on Linux only; on macOS the leader is signalled as before, and processes left there are reported after 3 tries.

## Signature

| Field | Entry |
|---|---|
| Decision | **Approved.** Merge pull request #264 in the agreed order, after it is updated with `main`, once CI is green. |
| Trust-surface files | `spec/api.tsp` and the generated `spec/generated/openapi/openapi.json` |
| Question | "Should I count your yes as sign-off for the spec/ changes in 254, 261, 262, 264 and 265, and for 260 as it stands now?" It followed the earlier merge question ("Should I merge all 11 in that order, including 263 and 260 with the trust-surface files listed above?", answered "Yes, please do." on 2026-11-28 13:26 UTC) and the correction that the merge question had not named spec/ for this pull request. |
| Answer | "Yes" |
| When and where | 2026-11-30 20:45 America/New_York (2026-12-01 01:45 UTC), Ben Huffer's Claude Duet chat with the agent, in the thread for the task "Fix all 10 batches from the Control Rod review". |
| Head when asked | `a01a3af2aa36`. Updated with `main` at `8ffcb9b71fa6`: the changed lines of the trust-surface files against `main` are the same as when asked (hunk positions aside, compared with `git diff` before and after). Only this signature-recording commit follows. Any other change to a trust-surface file re-opens the question. |
| Recorded by | The authoring agent (Claude), from the owner's own words. No signature or initials are typed for Ben Huffer. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run that cannot start, cannot be read, waits, or fails says why in plain words, and none of them stops other work: one broken queued run fails with its reason while the claim hands out the next; a daemon that cannot read a job fails that run at once and an outdated daemon is told to restart; a failed turn names the vendor's reason (usage limit, sign-in, refusal, context window) with what to do; a pull request attempt always ends with an outcome; leftover processes are stopped through the whole group or reported; a worktree a run is using is not removed; and shutdown ends in seconds, at once on a second Ctrl-C. API typecheck, the touched API tests, and the daemon's vet and tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
