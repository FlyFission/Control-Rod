# Basis: Tell a working card something

**Change slug:** `note-running`
**Owner:** Ben Huffer
**Date:** 2026-12-13
**Status:** Built, for owner review.

## Mission / need

Issue #383: a person who sees a working card heading the wrong way has no way to say so short of stopping it and starting over by hand. Item 3 of the eight upgrades the owner asked for on 2026-12-13 ("Execute all once you've first developed an excellent spec and plan"); Codex reviewed the design before it was built.

## Proposal

1. `POST /packages/:id/runs/:runId/follow-up` (`run.follow-up`): a person with run authority sends 1 to 4000 characters to the newest author run of the current revision while it runs or waits. Recorded as `package.follow-up`. A running run is asked to stop; a queued run reads the note when it starts.
2. Every note at the revision goes into the next author brief, oldest first.
3. New authority (this record): when a stopped completion lands for a run a note stopped, and the daemon proves every process of the run ended (cgroup), Control Rod settles the stopped attempt as abandoned in the note sender's name (`reconcileTx`) and queues the next run of the same round (`requeueTx`). The person's note is the request for both. A process-group stop or no containment report leaves the run stopped for a person, as a lost run does.
4. The next run receives the stopped attempt's outputs as `previous/` inputs, as after an answered question.
5. Added 2026-12-24 (issue #510): a note can arrive after the author's process has ended, while the project's tests run, so the daemon still reports a success. Before, that completion was refused as stopped and the note waited for a person. Now it lands as the stopped attempt of item 3, under the same rule: only proven containment hands off on its own. A run stopped without a note is refused as before. The reported success is still held to what a success must show (a trace, and the final checkout on the bound branch), its test record stays on the run and moves nothing, and the next run is bound to the commit it left. A run the daemon itself reported stopped does not advance that commit.

## Out of scope

Checks never take notes. Prepared runs take none. `spec/`, `kernel/`, `policies/`, the runner, ADRs untouched.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A note to a running author stops it; when the daemon proves every process of that run ended, the stopped attempt is settled as abandoned in the note sender's name and the next run of the same round is queued with every note and the attempt's outputs. A process-group stop, or no containment report, waits for a person. Checks and prepared runs take no notes. API tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
