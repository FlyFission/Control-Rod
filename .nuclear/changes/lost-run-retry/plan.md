# Plan: A run lost when the runner restarted runs again once on its own

1. `retryLostRun` in `work.ts`, called from both `process-gone` paths of `runEvidence`; plain error lines by containment.
2. Tests in `test/signing-policy.test.ts` (auto policy): cgroup author requeued once and not on a second loss; process group author held with the plain line; process group check requeued with a read-only reason. Existing supervision tests unchanged.
3. Typecheck, related suites, PR, at most two review rounds, merge on the owner's yes.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run lost because the runner restarted runs again once on its own, under a signing policy that lets cards run on their own, when the restarted runner accounted for it: an author only when its scope was proved empty (cgroup), a check also on process group evidence. A lost author on process group evidence waits for a person and says why in plain words. Never twice in one run chain. API tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
