# Basis: Fix what the ten-card run exposed: Did not finish, ghost runs, self-check, terminal search

**Change slug:** `run-did-not-finish`
**Owner:** Ben Huffer
**Date:** 2026-12-09
**Status:** In progress.

## Mission / need

The Dec 5 ten-card autonomy run showed four problems: failed runs labelled "dispute", ghost queued runs in the counters, one agent seated as both author and checker without anyone noticing, and the card terminal's search box covering the prompt.

## Proposal

1. Office and Inbox kind `unfinished` for a failed or stopped run (spec, additive enum value), with the decisions, rank and requeue rule a dispute had.
2. Board and council counts skip held runs and author runs waiting on unaccepted dependencies.
3. A note and one-press fix when the Drafting and Agent check columns name the same agent.
4. Terminal search in the top row.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
| --- | --- | --- | --- | --- | --- |
| D1 | Start fixing what the ten-card run exposed (group 1). | "Start on all of those groups 1, 2, and 3. Yes." | 2026-12-09, project chat at 03:25 UTC | Fix the four items as small, tested changes. | Retrying deterministic failures on their own. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A failed or stopped run reaches the Inbox as `unfinished` ("Did not finish") with the same decisions and requeue rule as before (`services/api/test/runs.test.ts`, `services/api/test/inbox.test.ts`); the board count skips held runs and runs waiting on unaccepted cards (`apps/web/src/features/board/queued-waiting.test.ts`, `board.test.tsx`); one agent on both columns is said with a one-press fix (`apps/web/src/lib/selfCheck.test.ts`); terminal search covers nothing (`apps/web/e2e/card-terminal-run.spec.ts`). Repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
