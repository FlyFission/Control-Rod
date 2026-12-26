# Ship: Cards start when a denied folder sits beside the checkout

Release decision: **approved by the owner.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
|---|---|---|---|---|---|
| approve merge of PR #310 | "Merge PR #310 (changes trust surface daemon/internal/runner/checkout.go) once CI is green?" | "Yes, merge when green" (Ben, sole maintainer, chosen on a decision card in his own client) | 2026-12-05 20:39 UTC (3:39 PM America/New_York) | Control Rod project thread "Prove cards finish without Ben" | recorded by the implementing agent |

- Rollback: revert the merge. No data, route or migration change.
- Monitoring after merge: after `controlrod update`, the ten-card scoreboard reruns on the Mac and author runs start.
- Limits: verified on one Mac setup; the darwin sandbox itself is unchanged.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A card whose workspace root holds a denied path beside its checkout (for example a skill folder linked from ~/.claude that lives in the same repos folder) starts its author run. The root still may not sit inside a protected path; the checkout and its Git folders still may not overlap one in either direction; the daemon home and login folders still may not overlap the root in either direction. Runner tests and Go vet (linux, darwin) pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
