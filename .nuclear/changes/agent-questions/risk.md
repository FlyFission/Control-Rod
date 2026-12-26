# Risk: Agents ask the owner mid-run, and a lane per agent

- R-01: An agent asks to dodge its checker. Mitigated: a question never submits output, so nothing skips the check; the answered run still goes through pre-check and the blind check.
- R-02: Agents ask too often. Mitigated: the brief says to ask only for a decision that changes the goal or cannot be undone, and to otherwise pick the safer reading and say so.
- R-03: An answer reaches the wrong run. Mitigated: the answer names the run that asked, and is refused with `no-question` unless that run has an open question on the current revision.
- R-04: Question text is untrusted model output. Mitigated: it is clipped and shown as plain text, never as markup.
- Trust surface: `spec/` (additive, no breaking change). Needs the sole maintainer's recorded yes naming this pull request and `spec/`.

## Selected mode

- **Mode:** Standard
- Basis: additive API and UI; no kernel, policy, sign-in or signing change, and a revert undoes it.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An author that writes `QUESTION.json` parks its card in work, the question reaches the Inbox and the card drawer, and the answer resumes the author at the same round with the answer and its earlier outputs (`services/api/test/questions.test.ts`). The board groups cards by agent (`apps/web/src/lib/council.test.ts`, `apps/web/src/features/board/board.test.tsx`). Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
