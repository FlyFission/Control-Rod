# Basis: A run lost when the runner restarted runs again once on its own

**Change slug:** `lost-run-retry`
**Owner:** Ben Huffer
**Date:** 2026-12-13
**Status:** Built, for owner review.

## Mission / need

Issue #438: when the runner is killed and the launcher restarts it (PR 450), the run it held goes from Running to Lost and the card stops for the person, even when the restarted runner proved the run's processes are gone. The run's own message said "It can be requeued", which was not true until a person reconciled it. This is item 8 of the eight upgrades (spec reviewed by Codex on 2026-12-13, verdict: build with changes).

## Proposal

1. `runEvidence` (`services/api/src/work.ts`), `process-gone` branch: after the run is retired as lost, `retryLostRun` queues it again once, under the same gates as `retryFailedRun`: the governing signing policy releases on its own (`policyReleasesNow`), the package is still at that revision and state, `requeueChecks` passes (SCRAM, sticky fail, author revising), the run is the latest of its role, generation 1 with no earlier requeue, and the owner did not ask it to stop.
2. Author runs only when the scope was proved empty (cgroup). A process group cannot prove a writing process that left the group stopped, so a lost author on process group evidence keeps waiting for a person (as Codex advised), with a plain line: "The runner restarted mid-run. A stray process could still be changing files, so it waits for you."
3. A check (pre-check) also on process group evidence, because a checker works read-only in its sandbox. Its unknown outcome is settled first as abandoned, with the policy and that reason in words, the same footing as the existing retry for a failed check.

## Out of scope

The `controlrod status` runner line from the spec (`scripts/`, low value; left for later). macOS process group authors (needs independent proof the checkout is safe). `spec/`, `kernel/`, `policies/`, the runner, ADRs untouched.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run lost because the runner restarted runs again once on its own, under a signing policy that lets cards run on their own, when the restarted runner accounted for it: an author only when its scope was proved empty (cgroup), a check also on process group evidence. A lost author on process group evidence waits for a person and says why in plain words. Never twice in one run chain. API tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
