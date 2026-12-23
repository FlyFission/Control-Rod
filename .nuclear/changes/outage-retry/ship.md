# Ship: Wait and try again after a service outage; whole token counts

Release decision: **owner signed off on `daemon/internal/runner/` and `spec/` in PR #543; merge on green CI.**

- Rollback: revert the merge. No migration. A run still waiting at that moment would keep an unknown field; let waiting cards start, or stop them, first.
- Monitoring after merge: the next vendor outage should show "The agent's service had a problem on its side" with a time on the card, and the card should start again on its own.
- Limits: no real outage was exercised.

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge PR #543, changing `daemon/internal/runner/` and `spec/`, at head `b9b9eeb` (sole-maintainer sign-off) | Decision card: "Merge PR 543, including changes to daemon/internal/runner/ and spec/?" (option: "All four fixes go to main, with your yes recorded for the protected daemon/internal/runner/ and spec/ files.") | Chose "Yes, merge it" | 2026-12-23 08:14 America/New_York (13:14 UTC) | Ben's project thread with the agent | Recorded by the agent; not the maintainer's signature or initials |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run that the agent's vendor cut short with a server error or an overload is queued again on its own after 1, 5 and then 15 minutes, for authors and checks alike, and then stops for the person. No daemon is handed the run before its time. Every other failure behaves as before. A run's input tokens include the cached input for Claude, OpenCode and OMP, as they already do for Codex. API, Go and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
