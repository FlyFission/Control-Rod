# Basis: gaps left in the egress record

**Change slug:** `egress-record-gaps`
**Date:** 2027-01-01

Issue #129 asks for a record of what left the machine for every run, in the audit export. #330 and #576 delivered the record for author and checker runs, its place on the chain and in the export, the offline check and the package view. Three parts of the issue were still open on main at `5e78db12`:

- The offline check printed nothing for a run with no record. With the filter off it printed "0 allowed, 0 refused" before it said nothing was watched. Both can be read as "nothing left".
- The acceptance receipt said "Control Rod does not produce this summary yet", which was no longer true. `docs/acceptance-receipt.md` named #129 as the issue that would fill it.
- The issue says that on a lane that stays on this computer "any outbound connection is refused and recorded, and the run fails closed". The connection was refused and recorded, and the run still succeeded. The [checker record](../egress-record-checker/ship.md) left that to the owner.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | A run on the restricted lane that tried to connect out fails, and a check gives no verdict. | none: authoring agent's choice, open to the owner | 2027-01-01, this change | The plain text of #129 | Any other lane |
| D2 | A missing record is said, and does not fail a bundle. | none: authoring agent's choice, open to the owner | 2027-01-01, this change | The chain cannot tell why a record is missing, and older runs have none | Making a missing record a failure |

## Assumptions and invalidation triggers

- Only local runtimes are admitted to the restricted lane (`services/api/src/disclosure.ts`), so D1 reaches few runs today. If a local model runtime is added that talks to a server on this computer through the proxy, its connection would be refused and the run would fail. That runtime will need its own rule.
- `run.started` is written when a daemon takes a run. A run without one started nothing.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Before this: [author runs](../egress-record/ship.md), [checker runs](../egress-record-checker/ship.md).

## Exit criteria

`cr verify` prints a line for every run in a bundle that started, and says "not recorded" for one with no record or with the filter off, never a count of zero; the acceptance receipt says what left the machine from the runs' records and how many runs have none; a run on the restricted lane that tried to connect out fails and a check gives no verdict. Go, API and web tests pin each. The owner's recorded yes covers `daemon/internal/runner/` before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
