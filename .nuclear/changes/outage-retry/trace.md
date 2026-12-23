# Trace: Wait and try again after a service outage; whole token counts

| Need | Code | Test |
| --- | --- | --- |
| Only a server error or overload in the CLI's failed report is an outage | `turnerror.go` TurnErrorOf, `daemon.go` runFailKind | `failkind_test.go` TestRunFailKindNamesAServiceOutage |
| Three growing waits, then stop | `work.ts` retryFailedRun, outagesInARow | `signing-policy.test.ts` "runs an author again after each of three growing waits..." |
| Not handed out early; the Job carries none of the wait | `work.ts` claimOnce, startRun | same; `claim-protocol.test.ts` |
| The Inbox asks nothing of the person | `inbox.ts` holdResolver | same |
| Checks get the same waits | `work.ts` retryFailedRun | "gives a check the same waits" |
| No proof the processes ended, no second author run | same | "does not run an author again without proof..." |
| Whole input for Claude, OMP; Codex unchanged | `events.go` wholeInput, claudeInput; adapters | `events_test.go` TestInputTokensAreAllTheInput, `adapter_omp_test.go` |
| Old and new runs both add up on the card | `run-story.ts` closingUsage | `run-story.test.ts` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run that the agent's vendor cut short with a server error or an overload is queued again on its own after 1, 5 and then 15 minutes, for authors and checks alike, and then stops for the person. No daemon is handed the run before its time. Every other failure behaves as before. A run's input tokens include the cached input for Claude, OpenCode and OMP, as they already do for Codex. API, Go and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
