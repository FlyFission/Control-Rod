# Ship: egress record for author runs

Release decision: **the owner signed off the trust-surface changes on 2026-12-25, at head `5b00349e` (see Second signature). Merge on green CI.** The owner's earlier yes, of 2026-12-10, covers head `0196e53d`.

## Signature

Recorded under [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off). The agent does not type a signature, a name or initials for the owner.

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
|---|---|---|---|---|---|
| approve merge: `daemon/internal/runner/` | Asked by the agent (omp) in the owner's omp session on 2026-12-10, after the review of #361, #332, #331 and #316: the paragraph quoted word for word below, at head `0196e53d` | "Yes, I approve merging #330. Record it, merge main into the branch, then merge once CI is green.", Ben Huffer, project owner and sole maintainer | 2026-12-10, in the owner's omp session, answered after the question and before 00:53 UTC on 2026-12-11 (19:53 America/New_York on 2026-12-10); the chat has no finer timestamp | The owner's omp session on 2026-12-10 | An agent (omp) working for the owner, from the owner's answer. Ben Huffer did not write this entry |
| approve merge: `spec/` | Asked by the agent (omp) in the owner's omp session on 2026-12-10, after the review of #361, #332, #331 and #316: the paragraph quoted word for word below, at head `0196e53d` | "Yes, I approve merging #330. Record it, merge main into the branch, then merge once CI is green.", Ben Huffer, project owner and sole maintainer | 2026-12-10, in the owner's omp session, answered after the question and before 00:53 UTC on 2026-12-11 (19:53 America/New_York on 2026-12-10); the chat has no finer timestamp | The owner's omp session on 2026-12-10 | An agent (omp) working for the owner, from the owner's answer. Ben Huffer did not write this entry |
| approve merge: `tests/redteam/` | Asked by the agent (omp) in the owner's omp session on 2026-12-10, after the review of #361, #332, #331 and #316: the paragraph quoted word for word below, at head `0196e53d` | "Yes, I approve merging #330. Record it, merge main into the branch, then merge once CI is green.", Ben Huffer, project owner and sole maintainer | 2026-12-10, in the owner's omp session, answered after the question and before 00:53 UTC on 2026-12-11 (19:53 America/New_York on 2026-12-10); the chat has no finer timestamp | The owner's omp session on 2026-12-10 | An agent (omp) working for the owner, from the owner's answer. Ben Huffer did not write this entry |

### Second signature, 2026-12-25

These changes came after the yes of 2026-12-10, so it does not cover them, and the owner was asked again ([condition 2](../../../docs/collaboration.md#sole-maintainer-sign-off)).

| Trust surface | What changed after the yes of 2026-12-10 | Decision |
|---|---|---|
| `daemon/internal/runner/` | `egress_proxy.go`: a plain HTTP request that fails after its connection was made is recorded `filter_stopped` or `error`, not `upstream_failed`. `daemon.go`: merged with main, so the undelivered-record check runs before the project's tests, and a run it fails does not run them. Tests: the ends above, and a stub API for main's newer author-run tests (`tests_baseline_test.go`, `tests_gate_test.go`, `checkout_test.go`). | Signed off 2026-12-25 |
| `spec/` | The comment on `EgressConnection.end` in `work.tsp` now says `upstream_failed` means no connection was made. The generated files follow. No field or value changed. | Signed off 2026-12-25 |
| `tests/redteam/` | The two new cases are RT-036 (active) and RT-037 (pending). They were RT-027 and RT-028 in the question below; main took those ids for other cases. Their text is unchanged. | Signed off 2026-12-25 |

Recorded by the agent (Claude) from the owner's own answer. The agent does not sign for the owner.

| Field | Entry |
|---|---|
| Decision | Sign off the trust-surface changes in PR 330 (`daemon/internal/runner/`, `spec/`, `tests/redteam/`) and merge it to main once CI is green |
| Question | "Merge Nuclides 18, sign off and merge Control-Rod 330 (daemon/internal/runner/, spec/, tests/redteam/), and close Site civil 11?" (decision card in the owner's project thread). The message posted with the card named this pull request, its head and the three surfaces, and is quoted below |
| Answer | Ben Huffer chose "Do all three, with sign-off on 330" |
| Given | 2026-12-25T02:53:59Z (UTC), on the decision card in the project thread |
| Head when asked | `5b00349ebafa65f6511b78c5f72d6150f227168c` |
| Later changes | This record only (`.nuclear/` is not a trust surface) |
| Limit | Covers PR 330 as it stood when asked; merged only on green CI |

The message posted with the card, word for word on this pull request:

> Control-Rod 330, at head `5b00349e`: this needs your recorded sign-off, because three protected areas changed after your December 10 yes. Checks are green.
>
> - `daemon/internal/runner/`: a plain web request that fails after connecting is now recorded as stopped or error, and the undelivered-record check runs before the project's tests.
> - `spec/`: one comment was reworded to match. No field or value changed.
> - `tests/redteam/`: the two new cases were renumbered RT-036 and RT-037.
> - The effects you accepted on December 10 still apply. For example, an author run now fails if the control plane is down when it ends.

### The question of 2026-12-10

The question covered all three surfaces at once. Head when asked: `0196e53d`. Later changes are listed under Second signature.

The question, word for word:

> #330 (egress record for author runs, head `0196e53d`) changes three trust surfaces.
>
> - **`daemon/internal/runner/`:** the egress proxy keeps a per-connection ledger of hosts, ports, counts and times, with no content. The daemon sends an egress record for each author run that started a process, before the run completes. The package's lane decides whether the allowlist is empty: only the `restricted` lane gets an empty list, and every connection it sees is refused and recorded.
> - **`spec/`:** three new record types (`EgressConnection`, `RunEgress` and `RunEgressEvent`), an optional egress field on the run log post, and a new read route, `GET /packages/:id/runs/:runId/egress`.
> - **`tests/redteam/catalog.yaml`:** RT-027 added as active and RT-028 added as pending. RT-009 stays pending.
>
> Four behaviour changes come with it:
> 1. Every author run's end now waits for open proxy connections to finish and then for the record to be sent.
> 2. A control-plane outage at the end of a run now fails an otherwise good author run. Its outputs are still captured.
> 3. An author package with a missing or unknown `data_lane` is read as `restricted`.
> 4. A `restricted` author run on a runtime that needs the sandbox is refused before it starts when `CONTROLROD_EGRESS_FILTER=0`. `docs/daemon.md` suggests that setting for hosts behind a corporate proxy, so on such hosts these runs will no longer start.
>
> Do you approve merging #330?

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
- `tests/redteam/catalog.yaml`: RT-036 is active, RT-037 is pending, and RT-009 is left pending (see the trace). A new `tests:` key lists the tests a case rests on, and `tools/check_redteam.py` now checks that each named test exists.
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
