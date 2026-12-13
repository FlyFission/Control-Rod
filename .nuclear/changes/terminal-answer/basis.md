# Basis: Answer a card or send it a note from the terminal

**Change slug:** `terminal-answer`
**Owner:** Ben Huffer
**Date:** 2026-12-13
**Status:** Built, for owner review.

## Mission / need

Issue #494: when a card's agent stops to ask, the terminal could see the card at Needs you but could not answer it, so the person had to open the app. Item 7 of the eight upgrades (spec reviewed by Codex, 2026-12-13). It builds on the note to a running card (#383).

## Proposal

1. `services/api/src/auth.ts` `CLI_ROUTES` adds `GET /packages/:id`, `POST /packages/:id/runs/:runId/answer` and `POST /packages/:id/runs/:runId/follow-up`. The routes keep their own checks: the run must be the person's (`runUser`), the question still open, the run still the newest author run.
2. `scripts/lib/cards.mjs` `answerCard` (option number from 1, or `--text`, as Codex advised so a number is never mistaken for words) and `noteCard`; `scripts/cr.mjs` commands `answer` and `note`.

## Authority this adds to the token

An answer or a note starts the card's next author run with the person's words in its brief, which is what the person can already do on the board. It does not sign, accept, release, send back or change a decision.

## Out of scope

Send back from the terminal: a signed return would have to bind its reason into the signed challenge (the challenge omits it today), which changes the signed request contract; left for its own change. Room keys for answering (daemon/internal/tui) come later.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

From a terminal, `controlrod answer <card> <n>` (or `--text`) answers the question a card's agent stopped on, and `controlrod note <card> <words>` sends a note to its working author. The command-line token opens exactly three more routes (read one card, answer, note), none of which signs, accepts, releases or changes a decision. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
