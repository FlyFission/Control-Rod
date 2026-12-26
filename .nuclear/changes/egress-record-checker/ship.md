# Ship: egress record for checker runs

Release decision: **the owner signed off the three trust surfaces on 2026-12-25** (see Signature); merge on green CI.

## Signature

Under [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off). The agent does not type a signature, a name or initials for the owner.

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
|---|---|---|---|---|---|
| approve merge: `daemon/internal/runner/` | The question below (The question to ask the owner), with the pull request's number and head filled in, asked as a form in the owner's omp session on 2026-12-25 at head `88b48955` | "Approve all three surfaces; record my yes and merge once CI is green", Ben Huffer | 2026-12-25 | Form in the owner's omp session | An agent (omp) working for the owner, from the owner's answer. The agent does not sign for the owner |
| approve merge: `spec/` | The question below (The question to ask the owner), with the pull request's number and head filled in, asked as a form in the owner's omp session on 2026-12-25 at head `88b48955` | "Approve all three surfaces; record my yes and merge once CI is green", Ben Huffer | 2026-12-25 | Form in the owner's omp session | An agent (omp) working for the owner, from the owner's answer. The agent does not sign for the owner |
| approve merge: `tests/redteam/` | The question below (The question to ask the owner), with the pull request's number and head filled in, asked as a form in the owner's omp session on 2026-12-25 at head `88b48955` | "Approve all three surfaces; record my yes and merge once CI is green", Ben Huffer | 2026-12-25 | Form in the owner's omp session | An agent (omp) working for the owner, from the owner's answer. The agent does not sign for the owner |

### Trust surfaces touched

| Trust surface | Files | What changes |
|---|---|---|
| `daemon/internal/runner/` | `daemon.go`, `egress_proxy.go`, `workspace.go`, `adapter_opencode.go`, `adapter_grok.go`, `grok_bridge_unix.go`, `opencode_bridge_unix.go`, `attest.go` (a comment); tests `checker_egress_linux_test.go` (new), `daemon_egress_test.go`, `main_test.go` | Checker runs get the egress filter after admission and the mount, and send a record before the completion. The Grok and OpenCode bridges use the run's filter. |
| `spec/` | `work.tsp` and the generated `RunEgress.json`, `RunEgressEvent.json`, `openapi.json` | `RunEgressEvent.role` is `author` or `pre-check`. Comments follow. |
| `tests/redteam/` | `catalog.yaml` | RT-038 added as active. RT-037, still pending, now names checker runs too. |

### The question to ask the owner

With the pull request's number and head filled in at the time of asking:

> PR (number), head (sha), makes checks go through the same egress filter as author runs and records where they connected. It changes three trust surfaces.
>
> - **`daemon/internal/runner/`:** a check gets the filter after its admission check and its sandbox mount, and sends its record before its completion. Grok and OpenCode runs, author runs and checks, now use the run's filter instead of one of their own.
> - **`spec/`:** the egress record's role can also be `pre-check`.
> - **`tests/redteam/`:** RT-038 is added as active, and RT-037, still pending, now names checker runs too.
>
> Behaviour changes that come with it:
> 1. A control-plane outage at the end of a check now fails the check. It gives no verdict and has to run again.
> 2. A check can reach only the hosts on its CLI's list. Anything else that uses the proxy is refused.
> 3. On the restricted lane a check reaches nothing through the filter, and a check on a real CLI does not start when `CONTROLROD_EGRESS_FILTER=0`.
> 4. A computer that reaches the internet only through a corporate proxy needs `CONTROLROD_EGRESS_FILTER=0` for its checks too. Before, it needed it for author runs only.
> 5. An updated daemon with an API that has not been updated fails every check, because that API refuses a check's record.
> 6. The signed attestation still says `endpoint not enforced` for checks.
>
> Do you approve merging it, for each of the three surfaces?

## What this change does not claim

- The record lists only connections made through the filter by programs that honour the proxy settings. It is not everything that left the machine. The CLI's sandbox is the boundary for the rest.
- The daemon reports it. It is chained and tamper-evident after it arrives, not proof of what the daemon did.
- It does not raise `endpoint_enforcement`. No attestation says `enforced`.
- Intake runs and a standalone `controlrod check` are not recorded.
- No real agent CLI was run through the filter for this record. The whole-run checker tests use a scripted checker inside the real bubblewrap mount, on Linux. On macOS only the shared code is tested.
- An older `pnpm cr verify` fails a bundle that holds a checker's record, because it knows the author role only.
- This is not a compliance certification.

## Needs the owner's signed correction

- `docs/adr/0022-run-attestation.md` item 6 says "There is no egress proxy". That is stale. Whether a check that went through the filter may ever say something other than `endpoint not enforced` is a separate decision.
- `docs/adr/0026-gate-over-outside-workspaces.md` says the outbound filter "is not yet recorded per run". That is stale since #330.

This change edits neither.

## Follow-ups

- Both ADR corrections above.
- Decide whether a refused connection on the restricted lane should also fail the run. #129 can be read that way. Today the connection is refused and recorded, and the run fails closed only when the filter is off or cannot start.
- The acceptance receipt's "What left the machine" line still says "Not recorded yet" (`docs/acceptance-receipt.md`). It can now be filled from the records.
- The summary does not say what each host is for ("model", "push"), as the example in #129 does. Control Rod's own pushes to GitHub are not agent connections and are not in the record.
- RT-037 and RT-009 stay pending: no test pins a program that ignores the proxy.
- A standalone `controlrod check` could carry the list in its receipt.

- Rollback: revert the merge. Checker records already on the chain stay there; the reverted verifier would fail a bundle that holds one. No migration.
- Monitoring after merge: checks failing with an egress delivery error, and refused hosts in checkers' records that a CLI turns out to need.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). The author half: [egress-record](../egress-record/ship.md).

## Exit criteria

A checker run that started a process goes through the daemon's egress filter and sends one record before its completion; a check whose record is not delivered gives no verdict; on the restricted lane every connection through the filter is refused, and the check does not start without the filter; Grok and OpenCode runs use the run's filter through their bridge; the API chains a checker's record and refuses one from any other role; the export carries it and the offline verifier checks it; the drawer and case page show it; the docs and the red-team catalogue say only what the tests pin. The owner's recorded yes covers each trust surface before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
