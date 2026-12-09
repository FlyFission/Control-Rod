# Risk: Fix what the ten-card run exposed: Did not finish, ghost runs, self-check, terminal search

- R-01: A consumer still matches only `dispute` and drops failed runs. Mitigated: every server and web consumer of the kind was updated and reviewed; decisions, rank, requeue and SCRAM routing are unchanged.
- R-02: The board undercounts a run about to start. Mitigated: the rule matches the claim's own dependency check; any gap overcounts, as before.
- Trust surface: `spec/` (one additive enum value). Needs the sole maintainer's recorded yes naming this pull request and `spec/`.

## Selected mode

- **Mode:** Standard
- Basis: additive contract value and UI; no kernel, policy, sign-in or signing change, and a revert undoes it.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A failed or stopped run reaches the Inbox as `unfinished` ("Did not finish") with the same decisions and requeue rule as before (`services/api/test/runs.test.ts`, `services/api/test/inbox.test.ts`); the board count skips held runs and runs waiting on unaccepted cards (`apps/web/src/features/board/queued-waiting.test.ts`, `board.test.tsx`); one agent on both columns is said with a one-press fix (`apps/web/src/lib/selfCheck.test.ts`); terminal search covers nothing (`apps/web/e2e/card-terminal-run.spec.ts`). Repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
