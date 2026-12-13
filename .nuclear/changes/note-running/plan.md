# Plan: Tell a working card something

1. Route, command, catalog entry and refusals (`not-author`, `prepared-run`).
2. `followUpRun` and `followUpHandoff` in `work.ts`; `followUpSection` in `questions.ts`; outputs carried in `buildJob`.
3. Drawer `TellAgent` under a running or queued author; wording in the run panel and activity.
4. Tests in `test/follow-up.test.ts`; PR; merge on green under the owner's "merge each on green".

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A note to a running author stops it; when the daemon proves every process of that run ended, the stopped attempt is settled as abandoned in the note sender's name and the next run of the same round is queued with every note and the attempt's outputs. A process-group stop, or no containment report, waits for a person. Checks and prepared runs take no notes. API tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
