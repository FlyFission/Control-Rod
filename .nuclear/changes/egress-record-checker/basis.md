# Basis: egress record for checker runs

**Change slug:** `egress-record-checker`
**Date:** 2026-12-25

Issue #129 asks that checker runs go through the same proxy and record as author runs. #330 delivered author runs and named this as its first follow-up.

While doing it, a defect in the author record was found. Grok and OpenCode run behind a bridge that started its own proxy and ignored the daemon's. The daemon's list for those runs was therefore always empty, so the screen said "Connected to: no host" whatever they reached. On the restricted lane the bridge's own list, not the empty one, was in force; the API does not admit those CLIs to that lane, so no such run is known. This change makes the bridge use the run's filter, for author runs and checks.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | A check whose record cannot be delivered fails and gives no verdict, as for author runs. | none: authoring agent's choice, open to the owner | 2026-12-25, this change | Same rule as #330 | Retrying the check |
| D2 | The attestation still says `endpoint not enforced` for a check. | none: authoring agent's choice, open to the owner | 2026-12-25, this change | ADR 0022 fixes the label; changing it needs its own signed decision | Any change to the statement |
| D3 | A standalone `controlrod check` is left as it was: no filter from this change and no record. | none: authoring agent's choice, open to the owner | 2026-12-25, this change | It has no control plane and no chain to record on | Putting egress in its receipt |

## Assumptions and invalidation triggers

- The CLIs send their own model calls through `HTTPS_PROXY` when they check, as they do when they author. No real agent CLI was run for this record. If one does not, its record is empty while it works, and the wording must change.
- The hosts a CLI needs to check are the hosts it needs to author.
- The control plane sends the package, with its data lane, with every check. A check with no readable lane is treated as restricted.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). The author half: [egress-record](../egress-record/ship.md).

## Exit criteria

A checker run that started a process goes through the daemon's egress filter and sends one record before its completion; a check whose record is not delivered gives no verdict; on the restricted lane every connection through the filter is refused, and the check does not start without the filter; Grok and OpenCode runs use the run's filter through their bridge; the API chains a checker's record and refuses one from any other role; the export carries it and the offline verifier checks it; the drawer and case page show it; the docs and the red-team catalogue say only what the tests pin. The owner's recorded yes covers each trust surface before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
