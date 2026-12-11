# Ship: The command line reads where a card's check stands

Release decision: **merge to main on green CI under the owner's standing permission below.**

- **Decided:** merge the pull request that carries this record.
- **Not claimed:** independent review.

## Signature

| Field | Entry |
|---|---|
| Decision | Merge the #444 fix to main when CI is green |
| Question | The day's QA fixes, reported in the owner's project chat, 2026-12-11 |
| Answer | Ben Huffer: "Keep pushing these and expediting these. You have my merge permission on all of them." |
| Given | 2026-12-11T16:04:50Z (UTC) |
| Head when asked | Not applicable: a standing permission for the day's QA fixes |
| Limit | This fix only, on green CI |
| Recorded by | The agent, from the owner's words. No signature or initials are typed for the owner |

Rollback: revert the merge.

Monitoring after merge: `controlrod cards` disagreeing with the board's column for any card.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 is met: `controlrod cards` shows a card whose pre-check passed as "Ready to accept" and a disputed one as "Needs you", as the board does; the command-line token opens one more read route and nothing that changes state.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
