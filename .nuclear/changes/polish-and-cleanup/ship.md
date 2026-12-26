# Ship: Polish and cleanup from the November review (batch 10)

Release decision: **pending**. Merging is the owner's decision.

- Rollback: revert the merge. No data or migration. A setup-code file left behind is removed at the next start once a passkey exists.
- Monitoring after merge: a fresh install prints a setup code and the sign-in page asks for it; the Records page shows "Show older entries" past 500 entries.
- Limits: tested in a Linux cloud container, not on macOS. The setup code was not tried in a real browser with a real passkey; the tests use a virtual authenticator.
## Signature

| Field | Entry |
|---|---|
| Decision | **Approved.** Merge pull request #265 in the agreed order, after it is updated with `main`, once CI is green. |
| Trust-surface files | `spec/api.tsp` and the generated `spec/generated/openapi/openapi.json` |
| Question | "Should I count your yes as sign-off for the spec/ changes in 254, 261, 262, 264 and 265, and for 260 as it stands now?" It followed the earlier merge question ("Should I merge all 11 in that order, including 263 and 260 with the trust-surface files listed above?", answered "Yes, please do." on 2026-11-28 13:26 UTC) and the correction that the merge question had not named spec/ for this pull request. |
| Answer | "Yes" |
| When and where | 2026-11-30 20:45 America/New_York (2026-12-01 01:45 UTC), Ben Huffer's Claude Duet chat with the agent, in the thread for the task "Fix all 10 batches from the Control Rod review". |
| Head when asked | `aa9fcd7b6746`. Updated with `main` at `8d7c1c1d07e1`: the changed lines of the trust-surface files against `main` are the same as when asked (hunk positions aside, compared with `git diff` before and after). Only this signature-recording commit follows. Any other change to a trust-surface file re-opens the question. |
| Recorded by | The authoring agent (Claude), from the owner's own words. No signature or initials are typed for Ben Huffer. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Each finding in batch 10 of the 2026-11-28 review is fixed, already fixed on main, logged with a reason, or covered by another batch. The first passkey needs the setup code the server printed. Web, API and daemon typecheck and the related tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
