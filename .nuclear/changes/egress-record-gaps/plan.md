# Plan: gaps left in the egress record

1. `verify-egress.ts`: a line for every run that started and has no record in the file; "not recorded" in place of counts when the filter was off; the entry number when a time window leaves a run's record out.
2. The acceptance receipt reads each run's record and says, for each lane, what was connected to and refused, and how many runs have no record and why. The download and the print wait for the read.
3. The review drawer says when an earlier run has no record. The filter-off wording starts with "Not recorded".
4. `daemon.go`: a run on the restricted lane whose record holds a connection fails, with the reason.
5. The docs say what is now true.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Before this: [author runs](../egress-record/ship.md), [checker runs](../egress-record-checker/ship.md).

## Exit criteria

`cr verify` prints a line for every run in a bundle that started, and says "not recorded" for one with no record or with the filter off, never a count of zero; the acceptance receipt says what left the machine from the runs' records and how many runs have none; a run on the restricted lane that tried to connect out fails and a check gives no verdict. Go, API and web tests pin each. The owner's recorded yes covers `daemon/internal/runner/` before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
