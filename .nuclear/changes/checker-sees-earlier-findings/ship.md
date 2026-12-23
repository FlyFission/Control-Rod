# Ship: The checker sees what the last check found

Release decision: **owner signed off on `docs/adr/` and the checker seeing its last findings in PR #549; merge on green CI.**

- Rollback: revert the merge. No migration.
- Monitoring after merge: compare how often round 2 passes before and after.
- Limits: no real agent has exercised this yet.

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge PR #549, changing `daemon/internal/runner/`, `spec/` and `docs/adr/`, at head `58d87bb` (sole-maintainer sign-off) | Decision card: "Merge PR 549, changing daemon/internal/runner/, spec/ and docs/adr/, when green?" (option: "All three go to main, including the checker seeing its last findings. Your yes is recorded for daemon/internal/runner/, spec/ and docs/adr/.") | Chose "Yes, merge all three when green" | 2026-12-23 15:18 America/New_York (20:18 UTC) | Ben's project thread with the agent | Recorded by the agent; not the maintainer's signature or initials |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

From round 2 on, a check's brief lists the last failed check's findings as fenced data, after asking for a fresh check of the whole work. A first check, and any prepared run, gets the brief it gets today.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
