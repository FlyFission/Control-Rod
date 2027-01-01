# Ship: gaps left in the egress record

Release decision: **pending. The owner has not been asked and has not signed.** Do not merge before the table below is filled.

## Signature

Under [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off). The agent does not type a signature, a name or initials for the owner.

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
|---|---|---|---|---|---|
| approve merge: `daemon/internal/runner/` | pending | pending | pending | pending | pending |

### Trust surfaces touched

| Trust surface | Files | What changes |
|---|---|---|
| `daemon/internal/runner/` | `daemon.go`; tests `daemon_egress_test.go`, `checker_egress_linux_test.go` | A run on the restricted lane that tried to connect out fails, and a check gives no verdict. |

### The question to ask the owner

With the pull request's number and head filled in at the time of asking:

> PR (number), head (sha), changes one trust surface, `daemon/internal/runner/`. On the restricted lane every connection through the filter is already refused and recorded. With this change, a run that tried one also fails, and a check that tried one gives no verdict. Before, such a run could still succeed. A package with no readable lane is treated as restricted, so the rule covers it too. Other lanes are unchanged.
>
> The rule counts a connection to this computer too. The daemon removes `NO_PROXY`, so a program such as `curl` or Python that calls `127.0.0.1` goes through the filter, is refused, and the run fails as having "tried to connect out" although nothing would have left. Today that lane admits only the test and practice runtimes (`fake`, `practice`, `practice-check`), so no real agent run is affected. A local model runtime, or work that calls a server of its own on this computer, would need its own rule first.
>
> Do you approve merging it?

The rule is in a commit of its own. If the owner prefers the old behaviour, that commit can be reverted, with the one sentence on it in `docs/daemon.md` and `docs/threat-model.md`, and the rest stands.

## What this change does not claim

- The record lists only connections made through the filter by programs that honour the proxy settings. It is not everything that left the machine.
- "Not recorded" is not evidence in either direction. The chain does not say why a record is missing.
- The daemon reports the record. It is tamper-evident after it arrives, not proof of what the daemon did.
- A run that failed for having "tried to connect out" may only have called this computer. Its record names the host.
- No attestation says `enforced`. No real agent CLI was run.
- This is not a compliance certification.

## Follow-ups: what remains of #129

- The summary does not say what each host is for ("model", "push"), as the example in #129 does. The record has no such field, and Control Rod's own pushes to GitHub are not agent connections and are not in it.
- No test pins a program that ignores the proxy. RT-037 and RT-009 stay pending.
- Intake runs, a standalone `controlrod check` and a run whose record was lost to an older API have no record. They now read as not recorded.
- The stale sentences in ADR 0022 item 6 and ADR 0026 need the owner's signed correction.
- The receipt covers the accepted revision only, because the package view carries that revision's runs only.

- Rollback: revert the merge. No migration and no change to stored records.
- Monitoring after merge: restricted runs that fail with "tried to connect out".

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Before this: [author runs](../egress-record/ship.md), [checker runs](../egress-record-checker/ship.md).

## Exit criteria

`cr verify` prints a line for every run in a bundle that started, and says "not recorded" for one with no record or with the filter off, never a count of zero; the acceptance receipt says what left the machine from the runs' records and how many runs have none; a run on the restricted lane that tried to connect out fails and a check gives no verdict. Go, API and web tests pin each. The owner's recorded yes covers `daemon/internal/runner/` before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
