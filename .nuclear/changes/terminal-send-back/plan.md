# Plan: Send work back, and see why it stopped, from the terminal

1. `scripts/lib/security-key.mjs`, `scripts/lib/cards.mjs`, `scripts/cr.mjs`: the command, the list and the question.
2. `daemon/internal/tui/`: the note box and the signed return.
3. `services/api/src/repos.ts`, `refusals.ts`: the message for a repository with no commits.
4. Tests at each layer, with the real command code driven against the real API and a software security key, then a run on a throwaway install.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`controlrod send-back <card> "<note>"` and r on the terminal room's decision card return work with a note, and only with a security key signature the server checks; without a key, a note or a signature nothing is recorded. `controlrod cards` says "Did not finish" with the reason for a card whose run ended, and what holds a card that has not started. In a terminal, a task for a repository outside the Repo folders asks once before adding its folder; anywhere else nothing is added. Launcher, terminal, daemon and API tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
