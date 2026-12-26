# Risk: Tell a working card something

- R-01: a run settled while a process could still write. Only a cgroup-proven stop hands off on its own; a process-group stop or none waits for a person.
- R-02: settling a run without a signature. The settlement is the note sender's own request, in their name, limited to the run their note stopped, at the current revision, when it is still the newest author run and the card is in work.
- R-03: notes steering a check. Checks and prepared runs refuse notes (`not-author`, `prepared-run`).
- R-04: a loop of restarts. One next run per stopped run (`requeued_as` set once); SCRAM, a standing fail or a newer run keep the note waiting.
- R-05 (added 2026-12-24, issue #510): a finished run's work reaching a check although the owner's note asked for something else. It lands stopped, never succeeded: its files go only to the next author run and no check is queued.
- R-06 (added 2026-12-24, issue #510): the next run building on an unproven checkout. The final commit is taken only from a run the daemon reported as a success, after the trace and branch checks. If the author committed on the branch, the next run's patch starts at that commit, and publishing refuses the card as it does for any author commit.

## Selected mode

- **Mode:** Standard
- Basis: server rule bounded by proven containment and the person's own request; no contract change; reversible by revert.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A note to a running author stops it; when the daemon proves every process of that run ended, the stopped attempt is settled as abandoned in the note sender's name and the next run of the same round is queued with every note and the attempt's outputs. A process-group stop, or no containment report, waits for a person. Checks and prepared runs take no notes. API tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
