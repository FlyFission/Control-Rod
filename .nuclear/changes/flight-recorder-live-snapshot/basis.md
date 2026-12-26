# Basis: coherent flight-recorder verification

**Change slug:** `flight-recorder-live-snapshot`
**Related risk record:** `risk.md`
**Owner:** Ben Huffer
**Date:** 2026-12-24
**Decision this basis supports:** fix the reproduced recorder read/append race.

## Mission / need

The launch review reproduced a false trailing-line truncation during concurrent appends on main at ce2d875e. Prior record [audit-low-findings](../audit-low-findings/trace.md) LF-09 addresses the same invariant.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Fix recorder and prepare draft PRs | "Yes, draft PRs and recorder fix" | 2026-12-24, 07:25:44 EST, private conversation, in reply to a question naming `daemon/internal/governance/` | Author and test the recorder fix in a draft PR. | Merge, release, or final trust-surface sign-off. |
| D2 | Coordinate readers and appends on the log | none: authoring agent's choice, open to the owner | 2026-12-24, implementation session | Preserve offline read-only verification and existing validation. | New format, change of privacy, or approval authority. |


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Concurrent verification sees a complete chain while appends are active; stable malformed/truncated/altered logs remain rejected; stale writers fail without writing. Native platform qualification and independent review are outstanding until evidenced.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
