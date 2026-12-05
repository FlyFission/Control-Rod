# Ship: Close things out: one way to close, Close card, archive and restore projects

Release decision: **owner signed off on `spec/` in PR #309; merge on green CI.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Change `spec/` in PR #309 and merge once CI is green (sole-maintainer sign-off) | Decision card: "Merge PR 309 once its checks are green, including the API spec addition?" (option: "I merge PR 309 as soon as CI passes. That counts as your sign-off on the spec/api.tsp addition (rename, list archived, restore).") | Chose "Yes, merge when green" | 2026-12-05 15:38 America/New_York (20:38 UTC) | Ben's project thread with the agent | Recorded by the agent; not the maintainer's signature or initials |

## Rollback and monitoring

- Rollback: revert the merge. Projects archived meanwhile stay `suspended` and hidden; set them active again with the restore command before reverting if needed.
- Monitoring: the rail lists archived projects; the board lists closed cards.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every drop-down closes on an outside click, Esc, Tab out and page change (`apps/web/src/lib/popover.test.tsx`). A closed card leaves the board and is listed under Closed cards; a project can be renamed, archived, undone and restored from the rail (`apps/web/src/components/rail-projects.test.tsx`, `services/api/test/admin.test.ts`, live `close-out.spec.ts` and `projects-close-out.spec.ts`). Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
