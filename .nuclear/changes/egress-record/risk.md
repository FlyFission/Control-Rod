# Risk: egress record for author runs

- Trust surfaces: `daemon/internal/runner/` (the proxy keeps a ledger; the daemon sends the record), `spec/` (new `RunEgress`, `EgressConnection`, `RunEgressEvent`, the optional `egress` field on the run log post, and the read route), and `tests/redteam/catalog.yaml` (one case flipped to active, two added). Each needs the owner's recorded yes. See [ship](ship.md).
- What the change can do wrong: say more than it knows. The record lists only connections made through the proxy by programs that honour the proxy settings. It is not everything that left the machine. Every place that shows or documents it says so.
- Failure paths: a run that would have succeeded is marked failed when its record cannot be delivered after bounded retries. On the `restricted` data lane the proxy's list is empty and the run fails closed if the filter cannot start.
- Not changed: the run attestation statement, how work is approved or signed, the kernel, and checker runs.

## Selected mode

- **Mode:** Standard
- Basis: one new chain event kind and one new read route, reversible by revert; no migration.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An author run that started a process sends one record before its completion (the connections the proxy saw, or that the filter was off); the API chains it and refuses a second different one; the offline verifier fails a record outside the contract; the review drawer and case page show it with its limits; the docs and the red-team catalogue say only what the tests pin. Go, API and web tests for the feature pass, and the repository checks pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
