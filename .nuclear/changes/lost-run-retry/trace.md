# Trace: A run lost when the runner restarted runs again once on its own

| Need | Code | Test |
| --- | --- | --- |
| Cgroup-proved lost author runs again once | `work.ts` retryLostRun | `signing-policy.test.ts` "runs an author again once on its own when the restarted runner proved its scope empty" |
| Not again on a second loss | same | same |
| Process group author waits, plain words | `work.ts` runEvidence | "keeps an author on process group evidence waiting, and says why in plain words" |
| Process group check runs again, read-only reason | `work.ts` retryLostRun | "runs a check again on process group evidence, because a checker works read-only" |
| Policy without auto release: nothing requeued | `work.ts` retryLostRun | `supervision.test.ts` (packages there have no auto policy; manual requeue still works) |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run lost because the runner restarted runs again once on its own, under a signing policy that lets cards run on their own, when the restarted runner accounted for it: an author only when its scope was proved empty (cgroup), a check also on process group evidence. A lost author on process group evidence waits for a person and says why in plain words. Never twice in one run chain. API tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
