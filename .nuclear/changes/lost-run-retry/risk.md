# Risk: A run lost when the runner restarted runs again once on its own

- R-01: a second author writing into a checkout a stray process still changes. Authors are retried only when a cgroup proved the scope empty; process group evidence keeps the author waiting for a person.
- R-02: a retry loop. Once per run chain: a requeued run (generation 2 or `requeue_of`) is never retried again, and nothing is retried after the owner asked it to stop.
- R-03: a retry the owner did not authorize. Only where the owner's signing policy already lets cards start on their own (`policyReleasesNow`, which checks signer validity), and never past SCRAM or a standing fail (`requeueChecks`).
- R-04: a stale run requeued over newer work. The run must be the latest of its role at the package's current revision and state, re-read inside the evidence transaction that holds the run lock.

## Selected mode

- **Mode:** Standard
- Basis: server rule bounded by existing policy checks, no contract change, reversible by revert.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run lost because the runner restarted runs again once on its own, under a signing policy that lets cards run on their own, when the restarted runner accounted for it: an author only when its scope was proved empty (cgroup), a check also on process group evidence. A lost author on process group evidence waits for a person and says why in plain words. Never twice in one run chain. API tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
