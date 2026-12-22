# Trace: Send work back, and see why it stopped, from the terminal

| Need | Code | Test |
| --- | --- | --- |
| Where a press is enough, the command returns the card with no key; release, both accept kinds and reject by a press are refused | `app.ts` decisions route, `security-key.mjs` sendBack | `terminal-signing.test.ts` "where the board takes a press" |
| Where a signature is asked for, a press is refused and the command signs; a stranger's key decides nothing | `security-key.mjs` sendBack | `terminal-signing.test.ts` "`controlrod send-back` returns a card" |
| No note, or a signature asked for and no key: nothing recorded; no other refusal leads to signing | same | `security-key.test.mjs` "send-back takes a press", "send-back signs with the key only" |
| The room presses first and signs only when asked | `sign.go` SendReturn, `runner.go` | `sign_test.go` TestSendReturn |
| The room decides only the revision on screen, and keeps the note | `model.go` updateReturnNote, keepReturnNote | `sign_test.go` TestReturnNote |
| The note travels with the return | `sign.go` SendDecision | `sign_test.go` TestReturnSendsItsNote |
| Did not finish, and why | `cards.mjs` cardStatus, cardCause | `cards.test.mjs` "a card whose run ended" |
| One question before a folder is added | `cards.mjs` sendPrompt, `cr.mjs` offerFolder | `cards.test.mjs` "offers once to add" |
| No commits said plainly | `repos.ts` checkoutOrCreateBranch | `repos-materialize.test.ts` "says plainly" |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`controlrod send-back <card> "<note>"` and r on the terminal room's decision card return work with a note, by a press where the project's signing settings take one and by a checked security key signature where they ask for one; without a note nothing is recorded. From the terminal, release, accept and reject still need the signature. `controlrod cards` says "Did not finish" with the reason for a card whose run ended, and what holds a card that has not started. In a terminal, a task for a repository outside the Repo folders asks once before adding its folder; anywhere else nothing is added. Launcher, terminal, daemon and API tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
