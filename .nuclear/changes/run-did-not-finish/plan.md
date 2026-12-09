# Plan: Fix what the ten-card run exposed: Did not finish, ghost runs, self-check, terminal search

1. Confirm each item on current main.
2. Spec and API: `unfinished` kind; web maps it everywhere a kind is read.
3. Web: counts by runs on their way to an agent; self-check note; terminal search position.
4. Blind review, CI, then the sole maintainer's recorded yes naming this pull request and `spec/`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A failed or stopped run reaches the Inbox as `unfinished` ("Did not finish") with the same decisions and requeue rule as before (`services/api/test/runs.test.ts`, `services/api/test/inbox.test.ts`); the board count skips held runs and runs waiting on unaccepted cards (`apps/web/src/features/board/queued-waiting.test.ts`, `board.test.tsx`); one agent on both columns is said with a one-press fix (`apps/web/src/lib/selfCheck.test.ts`); terminal search covers nothing (`apps/web/e2e/card-terminal-run.spec.ts`). Repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
