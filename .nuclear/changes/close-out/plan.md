# Plan: Close things out: one way to close, Close card, archive and restore projects

1. Walk every screen in the live app and list what cannot be closed.
2. Web: shared drop-down rule, Close card label, Closed cards list, column header fix.
3. Spec and API: rename, list archived, restore; archive suspends.
4. Web: rail ⋯ menu, Undo line, Archived list.
5. Ask the sole maintainer for a recorded yes naming this pull request and `spec/`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every drop-down closes on an outside click, Esc, Tab out and page change (`apps/web/src/lib/popover.test.tsx`). A closed card leaves the board and is listed under Closed cards; a project can be renamed, archived, undone and restored from the rail (`apps/web/src/components/rail-projects.test.tsx`, `services/api/test/admin.test.ts`, live `close-out.spec.ts` and `projects-close-out.spec.ts`). Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
