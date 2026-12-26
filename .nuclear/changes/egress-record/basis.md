# Basis: egress record for author runs

**Change slug:** `egress-record`
**Date:** 2026-12-07

Issue #129 asks for a record of what left the machine during an agent run. The egress proxy already existed as a filter and kept nothing. This change keeps a ledger in the proxy, sends it to the API as one record per author run, chains it, shows it, and lets the offline verifier check it.

The record is the daemon's account of connections through its own proxy. The daemon reports it, so after it arrives it is chained and tamper-evident, but it is not proof of what the daemon did. Checker runs are not recorded.

## Choices made without the owner

None of these were put to the owner. They are listed in [ship](ship.md) so the owner can change them.

## Assumptions and invalidation triggers

- A program that ignores the proxy settings is not seen. If the CLI's own sandbox stops being the network boundary for such programs, the record's wording must change.
- The record fields are limited to hosts, ports, counts and times. A request to add content invalidates the privacy position and needs its own decision.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An author run that started a process sends one record before its completion (the connections the proxy saw, or that the filter was off); the API chains it and refuses a second different one; the offline verifier fails a record outside the contract; the review drawer and case page show it with its limits; the docs and the red-team catalogue say only what the tests pin. Go, API and web tests for the feature pass, and the repository checks pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
