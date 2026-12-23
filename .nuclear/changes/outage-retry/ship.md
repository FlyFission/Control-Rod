# Ship: Wait and try again after a service outage; whole token counts

Release decision: **pending** the owner's yes, which must cover `daemon/internal/runner/` and `spec/`.

- Rollback: revert the merge. No migration. A run still waiting at that moment would keep an unknown field; let waiting cards start, or stop them, first.
- Monitoring after merge: the next vendor outage should show "The agent's service had a problem on its side" with a time on the card, and the card should start again on its own.
- Limits: no real outage was exercised.

## Signature

Pending.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run that the agent's vendor cut short with a server error or an overload is queued again on its own after 1, 5 and then 15 minutes, for authors and checks alike, and then stops for the person. No daemon is handed the run before its time. Every other failure behaves as before. A run's input tokens include the cached input for Claude, OpenCode and OMP, as they already do for Codex. API, Go and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
