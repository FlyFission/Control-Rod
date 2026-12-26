# Trace: egress record for checker runs

| Need | Code | Test |
| --- | --- | --- |
| A check goes through the filter; refused and allowed connections are recorded and sent | `daemon/internal/runner/daemon.go` wireEgressFilter, execute | `checker_egress_linux_test.go` TestCheckerRunGoesThroughTheFilterAndSendsItsRecord |
| Restricted lane: nothing is reached, and no start without the filter | `daemon.go` runEgressLane, wireEgressFilter | TestCheckerRunOnTheRestrictedLaneReachesNothing, TestCheckerRunOnTheRestrictedLaneFailsClosedWithoutTheFilter |
| An undelivered record means no verdict and no attestation | `daemon.go` execute | TestCheckerRunWhoseRecordIsNotDeliveredGivesNoVerdict |
| Filter off is said, not hidden | `daemon.go` execute | TestCheckerRunWithTheFilterOffSaysSo |
| Admission still refuses a proxy variable | `attest.go` (unchanged) | `daemon_egress_test.go` TestCheckerAdmissionStillRefusesAProxyVariable |
| Grok and OpenCode use the run's filter | `egress_proxy.go` bridgeProxy, `grok_bridge_unix.go`, `opencode_bridge_unix.go`, `adapter_opencode.go` | TestBridgesUseTheRunsFilterThroughTheFence, TestBridgeProxyTakesTheRunsFilterOrRefuses, TestWireEgressFilterPolicies |
| Contract | `spec/work.tsp` | `services/api/test/verify-bundle.test.ts` (roles read from the generated schema) |
| The API chains a checker's record once and refuses other roles | `services/api/src/egress-record.ts` | `egress-record.test.ts` "takes a checker run's record on the chain with its own role, once", "refuses a record for a run that is neither an author nor a checker run" |
| Export and offline check, sealed | `services/api/src/verify-egress.ts` | `seals.test.ts` "carries an egress record in the export", `verify-bundle.test.ts` |
| Shown | `apps/web/src/components/EgressNote.tsx`, `apps/web/src/lib/egress.ts` | `EgressNote.test.tsx`, `egress.test.ts` |
| Red-team case | `tests/redteam/catalog.yaml` RT-038 (active); RT-037 (pending) now names checker runs too | RT-038's tests |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). The author half: [egress-record](../egress-record/ship.md).

## Exit criteria

A checker run that started a process goes through the daemon's egress filter and sends one record before its completion; a check whose record is not delivered gives no verdict; on the restricted lane every connection through the filter is refused, and the check does not start without the filter; Grok and OpenCode runs use the run's filter through their bridge; the API chains a checker's record and refuses one from any other role; the export carries it and the offline verifier checks it; the drawer and case page show it; the docs and the red-team catalogue say only what the tests pin. The owner's recorded yes covers each trust surface before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
