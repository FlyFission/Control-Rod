# Basis: Close things out: one way to close, Close card, archive and restore projects

**Change slug:** `close-out`
**Owner:** Ben Huffer
**Date:** 2026-12-05
**Status:** In progress.

## Mission / need

The owner could not close things out: drop-downs stayed open on a blank click, a project could be archived only from a fold on the Board with no undo, rename or restore, and a closed card vanished from every screen.

## Proposal

1. One drop-down rule (`lib/popover.ts`) for Runs, View options and the mode menu.
2. Reject reads Close card; closed cards are listed under the board.
3. A ⋯ menu on every project in the rail: Rename, Project settings, Archive with Undo; Archived lists projects with Restore.
4. Spec (additive): `name` in `UpdateProject`, `GET /workspace/projects/archived`, `POST /workspace/projects/{id}/restore`. Archive sets `suspended`, which the lifecycle rules let return to `active`.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
| --- | --- | --- | --- | --- | --- |
| D1 | Make closing and navigating consistent, starting with projects and what is inside them. | "I can't close things out, whether it's a project or other, you know, stuff inside of it." | 2026-12-05, project thread at 17:39 UTC | One close pattern everywhere; archive with undo rather than delete. | Hard delete of projects or cards. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Every drop-down closes on an outside click, Esc, Tab out and page change (`apps/web/src/lib/popover.test.tsx`). A closed card leaves the board and is listed under Closed cards; a project can be renamed, archived, undone and restored from the rail (`apps/web/src/components/rail-projects.test.tsx`, `services/api/test/admin.test.ts`, live `close-out.spec.ts` and `projects-close-out.spec.ts`). Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
