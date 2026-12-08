# Trace: egress record for author runs

| Need | Code | Test |
| --- | --- | --- |
| The proxy keeps a ledger, bounded and without content | `daemon/internal/runner/egress_proxy.go` | `egress_proxy_test.go` TestEgressLedgerCountsConnectionsPastTheLimitWithoutItemisingThem, TestEgressLedgerHoldsNoRequestContent |
| One record before completion; a failed delivery fails the run | `daemon/internal/runner/daemon.go` | `daemon_egress_test.go` TestEgressRecordIsSentBeforeCompletionOnSuccess, TestEgressSendFailureFailsTheRunAfterBoundedRetries |
| Restricted lane: empty list, fail closed | `daemon/internal/runner/daemon.go` | `daemon_egress_test.go` TestEgressLocalOnlyLaneRefusesEveryConnectionAndRecordsIt, TestEgressLocalOnlyLaneFailsClosedWhenTheFilterCannotStart |
| Contract | `spec/work.tsp`, `spec/api.tsp` | `services/api/test/egress-record.test.ts` |
| The API chains the record, once | `services/api/src/egress-record.ts` | `egress-record.test.ts` "takes an identical resend once and refuses a different second record" |
| Read route | `services/api/src/run-reads.ts`, `app.ts` | `services/api/test/run-reads.test.ts` |
| Offline check | `services/api/src/verify-egress.ts`, `verify-bundle.ts` | `services/api/test/verify-bundle.test.ts` |
| Shown with its limits | `apps/web/src/components/EgressNote.tsx` | `EgressNote.test.tsx`, `apps/web/src/lib/egress.test.ts` |
| Red-team cases | `tests/redteam/catalog.yaml` RT-009, RT-027, RT-028 | each case names its tests |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An author run that started a process under the egress filter sends one record of the connections the proxy saw, before its completion; the API chains it and refuses a second different one; the offline verifier fails a record outside the contract; the review drawer and case page show it with its limits; the docs and the red-team catalogue say only what the tests pin. Go, API and web tests for the feature pass, and the repository checks pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
