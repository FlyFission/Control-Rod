# Ship: egress record for author runs

Release decision: **pending. Nothing here is approved by the owner.**

## Signature

Each row is pending until the owner answers in their own words. The agent does not type a signature, a name or a sign-off date.

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
|---|---|---|---|---|---|
| approve merge: `daemon/internal/runner/` | pending | pending | pending | pending | pending |
| approve merge: `spec/` | pending | pending | pending | pending | pending |
| approve merge: `tests/redteam/` | pending | pending | pending | pending | pending |

Question to ask the maintainer: "Merge PR #<number, filled in when the pull request is opened> once CI is green? It changes three trust surfaces: daemon/internal/runner/ (the proxy keeps a ledger and the daemon sends an egress record), spec/ (new egress record types, an optional egress field on the run log post, a read route), and tests/redteam/catalog.yaml (RT-027 added as active, RT-028 added as pending; RT-009 is left pending)."

## What this change does not claim

- The record lists only connections made through the proxy by programs that honour the proxy settings. It is not everything that left the machine.
- A program that ignores the proxy is not seen by it. The CLI's sandbox is the boundary for those programs.
- The record holds no content, only hosts, ports, counts and times.
- The daemon reports it, so it is the daemon's account, chained and tamper-evident after it arrives, not proof of what the daemon did.
- Checker runs are not recorded.
- A missing record does not prove that no process ran. An author run has no record when no agent process was started (refused or failed before launch, including a filter that could not start), when the record could not be delivered (the run is then marked failed and its error says so), when the run predates this change or came from an older daemon, or when a newer daemon talked to an older API that ignores the unknown `egress` field and answers 200. In that last case the daemon cannot tell, and that is a known gap. The chain alone cannot tell these apart; the run's completion error can tell the first two.
- This is not a compliance certification.

## Choices made without the owner that the owner may want to change

- Only the `restricted` lane gets an empty allowlist in the daemon. `proprietary` and `client-confidential` are kept on local runtimes by the API, not by an empty list.
- A run that would have succeeded is marked failed if its record cannot be delivered after bounded retries.
- A run that never started a process (refused early, an in-daemon practice routine) sends no record.
- The record is read at a new route, `GET /packages/:id/runs/:runId/egress`, not as a field on Run.
- Only author runs are recorded.

## Behaviour changes to know before signing

- Every author run's end now waits for open connections to finish (`egressStopWait` in `daemon/internal/runner/egress_proxy.go`) and then for up to `finalFlushWait` (`daemon/internal/runner/daemon.go`) to send the record.
- A control-plane outage at the end of a run now fails an otherwise good author run. Before, only log lines were at risk. Outputs are still captured and the completion is still sent.
- An author package with a missing or unknown `data_lane` is read as `restricted`.
- A `restricted` (or missing-lane) author run on a runtime that needs the sandbox is refused before it starts when the filter is switched off with `CONTROLROD_EGRESS_FILTER=0`. `docs/daemon.md` suggests that setting for hosts behind a corporate proxy, so on such a host these runs no longer start.
- The `lane` the daemon reports is the package body's `data_lane`. `package_lane`, filled in by the API, is the lane in force from the package's marking.
- Two more test files on the trust surface changed, with a stub API only: `daemon/internal/runner/checkout_test.go` and `daemon/internal/runner/checkout_hardening_test.go`.
- `tests/redteam/catalog.yaml`: RT-027 is active, RT-028 is pending, and RT-009 is left pending (see the trace). A new `tests:` key lists the tests a case rests on, and `tools/check_redteam.py` now checks that each named test exists.
- The issue's bullet "checker runs go through the same proxy" is not delivered. The pull request addresses #129 in part.
- The version-skew gap above: a newer daemon with an older API loses the record without knowing.

## Needs the owner's signed correction

`docs/adr/0022-run-attestation.md` item 6 ("There is no egress proxy") is stale. This change does not edit it. The attestation statement itself is unchanged.

## Follow-ups

- Route checker runs through the proxy, so they can be recorded.
- Correct ADR 0022 item 6, with the owner's signature.
- `services/api/src/verify-bundle.ts` prints the bundle's name unescaped. That is older code, in the same class as the fix made here for the egress lines.

- Rollback: revert the merge. One new event kind appears in the chain for runs that already recorded; older readers ignore it. No migration.
- Monitoring after merge: author runs failing with an egress delivery error.
- Limits: the Go, API and web tests use a scripted runtime and a test proxy; no real agent CLI was run through the proxy for this record.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An author run that started a process sends one record before its completion (the connections the proxy saw, or that the filter was off); the API chains it and refuses a second different one; the offline verifier fails a record outside the contract; the review drawer and case page show it with its limits; the docs and the red-team catalogue say only what the tests pin. Go, API and web tests for the feature pass, and the repository checks pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
