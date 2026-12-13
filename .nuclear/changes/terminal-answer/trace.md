# Trace: Answer a card or send it a note from the terminal

| Need | Code | Test |
| --- | --- | --- |
| Answer by number, by words; bad number refused | `scripts/lib/cards.mjs` answerCard | `scripts/test/cards.test.mjs` "answers a card's question..." |
| Note to the newest working author; none working said plainly | `scripts/lib/cards.mjs` noteCard | same file, "sends a note..." |
| Token opens read, answer, note; requeue stays closed | `services/api/src/auth.ts` CLI_ROUTES | `services/api/test/follow-up.test.ts` "takes a note and an answer from the command line's sign-in..." |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

From a terminal, `controlrod answer <card> <n>` (or `--text`) answers the question a card's agent stopped on, and `controlrod note <card> <words>` sends a note to its working author. The command-line token opens exactly three more routes (read one card, answer, note), none of which signs, accepts, releases or changes a decision. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
