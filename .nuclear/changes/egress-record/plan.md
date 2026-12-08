# Plan: egress record for author runs

1. The proxy keeps a ledger of connections (host, port, allowed or refused, bytes each way, start time, end), at most 1000 itemised and the rest counted.
2. The daemon sends one egress record before an author run's completion, and fails a run that would have succeeded if the record cannot be delivered.
3. `spec/` gains the record types and the optional `egress` field on the run log post; the API validates, adds the package's lane, writes a `run.egress` event and refuses a second different record; a read route returns it.
4. The offline verifier fails a record outside the contract and prints one line per run.
5. The review drawer and case page say where the latest author run connected, with labels and a clause about earlier runs.
6. The red-team catalogue and the docs say what is now true, and nothing more.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An author run that started a process sends one record before its completion (the connections the proxy saw, or that the filter was off); the API chains it and refuses a second different one; the offline verifier fails a record outside the contract; the review drawer and case page show it with its limits; the docs and the red-team catalogue say only what the tests pin. Go, API and web tests for the feature pass, and the repository checks pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
