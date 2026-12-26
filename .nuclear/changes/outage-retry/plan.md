# Plan: Wait and try again after a service outage; whole token counts

1. Spec fields; regenerate.
2. Daemon: outage reading of the CLI's report, `runFailKind`, whole input counts; table tests.
3. API: waits, hold and release at claim, Inbox line; tests in `test/signing-policy.test.ts`.
4. Web: plain words for the new kind; token lines that do not add the cached part twice.
5. Typecheck, suites, draft PR, at most two review rounds, merge on the owner's yes.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run that the agent's vendor cut short with a server error or an overload is queued again on its own after 1, 5 and then 15 minutes, for authors and checks alike, and then stops for the person. No daemon is handed the run before its time. Every other failure behaves as before. A run's input tokens include the cached input for Claude, OpenCode and OMP, as they already do for Codex. API, Go and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
