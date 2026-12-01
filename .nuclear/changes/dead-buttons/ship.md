# Ship: Make every button and option work, or hide it until it does

Release decision: **pending**. The merge is the owner's decision.

- Rollback: revert the merge. No data or migration. A daemon built from this change still works with an older API, since the field is optional, and an older daemon still works with this API, since it never sends the flag.
- Monitoring after merge: on the owner's Mac, a card made with a reasoning level shows `--effort <level>` in its Claude Code command, or `model_reasoning_effort` in its Codex command. A card added from New Work with a repository has its own worktree without pressing Prepare. A capture from the capture box shows on the open project's Board. The SCRAM switch opens the stop dialog without leaving the page.
- Limits: tests use fake runtimes and a local PostgreSQL, not real Claude Code or Codex runs. Fresh clone and branch checkouts stay unbound until the follow-up. Compare is gone until it can line deliverables up. One daemon test (`TestAuthorEgressFilterStartsAndInjectsProxyEnvDuringRun`) fails in this cloud container both before and after this change.

## Signature

| Field | Entry |
|---|---|
| Decision | **Approved.** Merge pull request #254 in the agreed order, after it is updated with `main`, once CI is green. |
| Trust-surface files | `spec/api.tsp` and the generated `spec/generated/json-schema/Job.json` and `spec/generated/openapi/openapi.json` |
| Question | "Should I count your yes as sign-off for the spec/ changes in 254, 261, 262, 264 and 265, and for 260 as it stands now?" It followed the earlier merge question ("Should I merge all 11 in that order, including 263 and 260 with the trust-surface files listed above?", answered "Yes, please do." on 2026-11-28 13:26 UTC) and the correction that the merge question had not named spec/ for this pull request. |
| Answer | "Yes" |
| When and where | 2026-11-30 20:45 America/New_York (2026-12-01 01:45 UTC), Ben Huffer's Claude Duet chat with the agent, in the thread for the task "Fix all 10 batches from the Control Rod review". |
| Head when asked | `e97c66569666`. Updated with `main` at `7512c8486b38`: the changed lines of the trust-surface files against `main` are the same as when asked (hunk positions aside, compared with `git diff` before and after). Only this signature-recording commit follows. Any other change to a trust-surface file re-opens the question. |
| Recorded by | The authoring agent (Claude), from the owner's own words. No signature or initials are typed for Ben Huffer. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Each control in review batch 4 either does what it says or is gone. New Work and Quick add bind every card with a repository to its own worktree, preparing it on Add when needed. A capture from the capture box shows on the open project's Board. The chosen reasoning level reaches Claude Code as `--effort` and Codex as `model_reasoning_effort`, and only a daemon that says it reads the field gets it. Saved agents reach new cards. Setup offers only built check-in points and a button to make a project. SCRAM opens its confirm on the same screen. Compare is removed. Web, API and daemon tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
