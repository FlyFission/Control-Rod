# Plan: Answer a card or send it a note from the terminal

1. CLI routes in auth.ts; `answerCard` and `noteCard` in cards.mjs; `answer` and `note` in cr.mjs.
2. Tests: scripts/test/cards.test.mjs (2 new); services/api/test/follow-up.test.ts (token reads a card, sends a note, answers; requeue stays closed).
3. PR, at most two review rounds, merge on the owner's yes naming the protected paths.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

From a terminal, `controlrod answer <card> <n>` (or `--text`) answers the question a card's agent stopped on, and `controlrod note <card> <words>` sends a note to its working author. The command-line token opens exactly three more routes (read one card, answer, note), none of which signs, accepts, releases or changes a decision. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
