# Trace: The checker sees what the last check found

| Need | Code | Test |
| --- | --- | --- |
| Fresh check first, then the earlier findings | `brief.ts` previousCheckSection | `fenced-findings.test.ts` |
| Only from round 2, only a failed check | `work.ts` lastFailedCheck | `scoped-send-back.test.ts` |
| Findings stay data | `brief.ts` fenced | `fenced-findings.test.ts` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

From round 2 on, a check's brief lists the last failed check's findings as fenced data, after asking for a fresh check of the whole work. A first check, and any prepared run, gets the brief it gets today.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
