# Plan: egress record for checker runs

1. The daemon wires the egress filter for a checker after admission and the mount, reads the package's lane for it, and sends its record before the completion.
2. The Grok and OpenCode bridges use the run's filter when the daemon hands them one. OpenCode's own hosts join the run's list.
3. `spec/` lets `RunEgressEvent.role` be `pre-check`; the generated files follow from `pnpm spec`.
4. The API takes a record from author and checker runs and refuses any other role. The offline verifier does the same and names a checker run as one.
5. The review drawer shows the latest check beside the latest author run; the case page shows each check's record.
6. The red-team catalogue and the docs say what is now true, and nothing more.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). The author half: [egress-record](../egress-record/ship.md).

## Exit criteria

A checker run that started a process goes through the daemon's egress filter and sends one record before its completion; a check whose record is not delivered gives no verdict; on the restricted lane every connection through the filter is refused, and the check does not start without the filter; Grok and OpenCode runs use the run's filter through their bridge; the API chains a checker's record and refuses one from any other role; the export carries it and the offline verifier checks it; the drawer and case page show it; the docs and the red-team catalogue say only what the tests pin. The owner's recorded yes covers each trust surface before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
