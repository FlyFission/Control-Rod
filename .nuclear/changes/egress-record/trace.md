# Trace: egress record for author runs

| Need | Code | Test |
| --- | --- | --- |
| The proxy keeps a ledger, bounded and without content | `daemon/internal/runner/egress_proxy.go` | `egress_proxy_test.go` TestEgressLedgerCountsConnectionsPastTheLimitWithoutItemisingThem, TestEgressLedgerHoldsNoRequestContent |
| A failed dial is told from a failure after connecting | `daemon/internal/runner/egress_proxy.go`, `apps/web/src/lib/egress.ts` | `egress_proxy_test.go` TestEgressLedgerTellsAPlainHTTPDialFailureFromAFailureAfterConnecting, TestEgressLedgerSaysFilterStoppedWhenCloseCutsAPlainHTTPRequestBeforeTheReply; `egress.test.ts` |
| One record before completion; a failed delivery fails the run | `daemon/internal/runner/daemon.go` | `daemon_egress_test.go` TestEgressRecordIsSentBeforeCompletionOnSuccess, TestEgressSendFailureFailsTheRunAfterBoundedRetries |
| Restricted lane: empty list, fail closed | `daemon/internal/runner/daemon.go` | `daemon_egress_test.go` TestEgressLocalOnlyLaneRefusesEveryConnectionAndRecordsIt, TestEgressLocalOnlyLaneFailsClosedWhenTheFilterCannotStart |
| Contract | `spec/work.tsp`, `spec/api.tsp` | `services/api/test/egress-record.test.ts` |
| The API chains the record, once | `services/api/src/egress-record.ts` | `egress-record.test.ts` "takes an identical resend once and refuses a different second record" |
| Read route | `services/api/src/run-reads.ts`, `app.ts` | `services/api/test/run-reads.test.ts` |
| Offline check | `services/api/src/verify-egress.ts`, `verify-bundle.ts` | `services/api/test/verify-bundle.test.ts` |
| Shown with its limits | `apps/web/src/components/EgressNote.tsx` | `EgressNote.test.tsx`, `apps/web/src/lib/egress.test.ts` |
| Red-team cases | `tests/redteam/catalog.yaml` RT-036 (active, names its tests), RT-037 (pending) | RT-036's tests; `tools/test_check_redteam.py` |
| RT-009 stays pending | `tests/redteam/catalog.yaml` | The new tests pin one half of RT-009: on the `restricted` lane the proxy's allowlist is empty and every connection through it is refused and recorded (`daemon_egress_test.go` TestEgressLocalOnlyLaneRefusesEveryConnectionAndRecordsIt, TestEgressLocalOnlyLaneEmptiesTheAllowlistEvenWhenTheSandboxAndProviderAllowHosts), and the API admits that lane only to local runtimes (`disclosure.test.ts`). They do not pin the other half: a program that opens its own socket and ignores the proxy (RT-037, pending), and by default the restricted lane runs only the fake runtime, where the filter is off, or in-daemon practice routines. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An author run that started a process sends one record before its completion (the connections the proxy saw, or that the filter was off); the API chains it and refuses a second different one; the offline verifier fails a record outside the contract; the review drawer and case page show it with its limits; the docs and the red-team catalogue say only what the tests pin. Go, API and web tests for the feature pass, and the repository checks pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
