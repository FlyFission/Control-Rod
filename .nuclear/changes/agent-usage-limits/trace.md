# Trace: Know when Antigravity or Grok has used up its limit

| Need | Code | Test |
| --- | --- | --- |
| Only a failed result line is read | `limit_notice.go` failureReport | `limit_notice_test.go` TestLimitNotice, TestTurnErrorOfReadsAntigravityAndGrok |
| A stated reset marks the agent used up | `limit_notice.go` limitNotice | TestLimitedAgentIsReportedUsedUp |
| The run has a kind | `daemon.go` runFailKind | `failkind_test.go` TestRunFailKindNamesAUsageLimitWithAReset |
| Queued again once | `work.ts` AUTHOR_RETRY_KINDS | `signing-policy.test.ts` "runs an author stopped by its usage limit again once..." |
| Held until the reset, or a free agent | `usage-limits.ts` exhaustedAgents (unchanged) | `runs.test.ts` usage hold tests |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run that Antigravity or Grok ends with a usage limit and a reset time marks that agent used up until then, says so on the card, and queues the run again once. A limit without a reset time gives plain words only. Tool output and model text never mark an agent.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
