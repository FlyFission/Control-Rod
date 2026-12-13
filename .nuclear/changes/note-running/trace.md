# Trace: Tell a working card something

| Need | Code | Test |
| --- | --- | --- |
| Note stops a running author; next run gets every note | `work.ts` followUpRun, followUpHandoff | `follow-up.test.ts` "stops the running author..." |
| Stopped attempt's work carried | `work.ts` buildJob | same, previous/report.md |
| Queued run reads the note, no stop | `work.ts` followUpRun | "gives a queued run the note..." |
| Checks take no notes | `work.ts` followUpRun | "takes no note for a check..." |
| Process-group stop waits for a person | `work.ts` followUpHandoff | "waits for a person when the stop was only a process group's" |
| No containment report waits for a person | same | "waits for a person when the stopped run's processes were not accounted for" |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A note to a running author stops it; when the daemon proves every process of that run ended, the stopped attempt is settled as abandoned in the note sender's name and the next run of the same round is queued with every note and the attempt's outputs. A process-group stop, or no containment report, waits for a person. Checks and prepared runs take no notes. API tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
