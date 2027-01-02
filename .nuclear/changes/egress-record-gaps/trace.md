# Trace: gaps left in the egress record

| Need | Code | Test |
| --- | --- | --- |
| A run with no record is said to have none | `services/api/src/verify-egress.ts` unrecordedLines | `verify-bundle.test.ts` "says not recorded for every run that started and has no record, and does not fail the bundle" |
| Filter off is never a zero count | `verify-egress.ts` egressLine | `verify-bundle.test.ts` "names both lanes when they differ, and reads as not recorded, never as zero, when the filter was off" |
| A window that leaves a record out points to it | `verify-egress.ts` unrecordedLines | `verify-bundle.test.ts` "in a window export, points to a record the window leaves out instead of calling it missing" |
| The receipt says what left, by lane, and what has no record | `apps/web/src/lib/egress.ts` receiptEgressLines, `lib/receipt/model.ts`, `features/board/AcceptanceReceipt.tsx` | `egress.test.ts`, `receipt.test.ts`, `acceptance-receipt.test.tsx` "what left the machine" |
| Restricted lane: a refused connection fails the run; a check gives no verdict | `daemon/internal/runner/daemon.go` execute | TestEgressLocalOnlyLaneRefusesEveryConnectionAndRecordsIt, TestEgressLocalOnlyLaneKeepsAFailedRunsOwnReason, TestCheckerRunOnTheRestrictedLaneReachesNothing |
| Restricted lane: a run that tried nothing passes | `daemon.go` execute | TestEgressLocalOnlyLaneWithNoConnectionSucceeds |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Before this: [author runs](../egress-record/ship.md), [checker runs](../egress-record-checker/ship.md).

## Exit criteria

`cr verify` prints a line for every run in a bundle that started, and says "not recorded" for one with no record or with the filter off, never a count of zero; the acceptance receipt says what left the machine from the runs' records and how many runs have none; a run on the restricted lane that tried to connect out fails and a check gives no verdict. Go, API and web tests pin each. The owner's recorded yes covers `daemon/internal/runner/` before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
