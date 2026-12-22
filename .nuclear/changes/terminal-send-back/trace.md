# Trace: Send work back, and see why it stopped, from the terminal

| Need | Code | Test |
| --- | --- | --- |
| The command returns a card with its note, signed; a stranger's key decides nothing | `security-key.mjs` sendBack | `terminal-signing.test.ts` "`controlrod send-back` returns a card" |
| No key, no note or no signature: nothing recorded | same | `security-key.test.mjs` "send-back signs a return" |
| The room signs only the revision on screen, and keeps the note | `model.go` updateReturnNote, keepReturnNote | `sign_test.go` TestReturnNote |
| The note travels with the return | `sign.go` SendDecision | `sign_test.go` TestReturnSendsItsNote |
| Did not finish, and why | `cards.mjs` cardStatus, cardCause | `cards.test.mjs` "a card whose run ended" |
| One question before a folder is added | `cards.mjs` sendPrompt, `cr.mjs` offerFolder | `cards.test.mjs` "offers once to add" |
| No commits said plainly | `repos.ts` checkoutOrCreateBranch | `repos-materialize.test.ts` "says plainly" |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`controlrod send-back <card> "<note>"` and r on the terminal room's decision card return work with a note, and only with a security key signature the server checks; without a key, a note or a signature nothing is recorded. `controlrod cards` says "Did not finish" with the reason for a card whose run ended, and what holds a card that has not started. In a terminal, a task for a repository outside the Repo folders asks once before adding its folder; anywhere else nothing is added. Launcher, terminal, daemon and API tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
