# Risk: Answer a card or send it a note from the terminal

- R-01: the token gains authority. It can now put the person's words into an author's next brief and start that run. It cannot sign, accept, release, send back, requeue or change a decision; those routes stay closed (test).
- R-02: a stale answer. The server refuses an answer to a question no longer open and a note to a run that is not the newest author run.
- R-03: a number read as words. Options are numbers from 1; free text needs `--text`.
- Trust surfaces: `services/api/src/auth.ts`, `scripts/`. Owner's yes to edit recorded in ship.md; merge needs its own yes.

## Selected mode

- **Mode:** Standard
- Basis: three routes added to an allow-list, each with its own server checks; reversible by revert.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

From a terminal, `controlrod answer <card> <n>` (or `--text`) answers the question a card's agent stopped on, and `controlrod note <card> <words>` sends a note to its working author. The command-line token opens exactly three more routes (read one card, answer, note), none of which signs, accepts, releases or changes a decision. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
