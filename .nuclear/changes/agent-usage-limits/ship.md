# Ship: Know when Antigravity or Grok has used up its limit

Release decision: **owner signed off on `daemon/internal/runner/` and `spec/` in PR #549; merge on green CI.**

- Rollback: revert the merge. No migration.
- Monitoring after merge: the first real limit from either agent shows whether its wording is recognised.
- Limits: no real agent has exercised this yet.

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge PR #549, changing `daemon/internal/runner/`, `spec/` and `docs/adr/`, at head `58d87bb` (sole-maintainer sign-off) | Decision card: "Merge PR 549, changing daemon/internal/runner/, spec/ and docs/adr/, when green?" (option: "All three go to main, including the checker seeing its last findings. Your yes is recorded for daemon/internal/runner/, spec/ and docs/adr/.") | Chose "Yes, merge all three when green" | 2026-12-23 15:18 America/New_York (20:18 UTC) | Ben's project thread with the agent | Recorded by the agent; not the maintainer's signature or initials |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run that Antigravity or Grok ends with a usage limit and a reset time marks that agent used up until then, says so on the card, and queues the run again once. A limit without a reset time gives plain words only. Tool output and model text never mark an agent.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
