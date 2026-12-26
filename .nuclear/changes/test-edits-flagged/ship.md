# Ship: Say when a change also edits its tests

Release decision: **owner signed off on what the checker is told about edited tests in PR #549; merge on green CI.**

- Rollback: revert the merge. No migration.
- Monitoring after merge: watch for notes on changes that did nothing wrong.
- Limits: no real agent has exercised this yet.

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge PR #549, changing `daemon/internal/runner/`, `spec/` and `docs/adr/`, at head `58d87bb` (sole-maintainer sign-off) | Decision card: "Merge PR 549, changing daemon/internal/runner/, spec/ and docs/adr/, when green?" (option: "All three go to main, including the checker seeing its last findings. Your yes is recorded for daemon/internal/runner/, spec/ and docs/adr/.") | Chose "Yes, merge all three when green" | 2026-12-23 15:18 America/New_York (20:18 UTC) | Ben's project thread with the agent | Recorded by the agent; not the maintainer's signature or initials |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

When the author's patch changes the test command, removes a test file or switches tests off, the checker's brief and the card say so. The verdict never changes from this alone, and a change that only adds tests says nothing.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
