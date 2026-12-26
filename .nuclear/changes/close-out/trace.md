# Trace: Close things out: one way to close, Close card, archive and restore projects

| Need | Code | Test |
| --- | --- | --- |
| Drop-downs close | `apps/web/src/lib/popover.ts` | `apps/web/src/lib/popover.test.tsx`, live `close-out.spec.ts` |
| Close card, Closed cards | `apps/web/src/lib/decide.ts`, `apps/web/src/features/board/BoardView.tsx` | live `close-out.spec.ts` |
| Rename, archive, restore | `services/api/src/workspace-projects.ts`, `apps/web/src/components/RailProjects.tsx` | `services/api/test/admin.test.ts`, `apps/web/src/components/rail-projects.test.tsx`, live `projects-close-out.spec.ts` |
| Contract | `spec/api.tsp` and regenerated files | `pnpm spec` check in CI |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every drop-down closes on an outside click, Esc, Tab out and page change (`apps/web/src/lib/popover.test.tsx`). A closed card leaves the board and is listed under Closed cards; a project can be renamed, archived, undone and restored from the rail (`apps/web/src/components/rail-projects.test.tsx`, `services/api/test/admin.test.ts`, live `close-out.spec.ts` and `projects-close-out.spec.ts`). Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
