# Trace: The terminal room waits for setup, and reads whether it is confirmed

| Need | Code | Test |
| --- | --- | --- |
| The token reads whether setup is confirmed | `auth.ts` `CLI_ROUTES` | `cli-token.test.ts` "reads whether setup is confirmed, and cannot change setup" |
| The token cannot change setup, and nothing is written | `auth.ts` `CLI_ROUTES` (the writes are absent) | same test |
| The room reads the answer; an answer that does not say, or a refusal, is an error | `setup.go` FetchSetupConfirmed | `setup_test.go` TestFetchSetupConfirmedHTTP |
| Unconfirmed setup holds every key; Enter opens Setup; s skips for the session; q leaves; confirmed lifts it | `setup.go` ApplySetup, updateSetupHold; `model.go` Update | `setup_test.go` TestSetupHoldTakesTheKeys |
| The box says where tasks will go, or that there is nowhere yet | `setup.go` setupLines | `setup_test.go` TestSetupBoxSaysWhereTasksGo |
| The running room sends nothing behind the box, opens the signed-in link without drawing it, and lifts by itself | `runner.go` | `setup_test.go` TestRoomHoldsUntilSetupIsConfirmed |
| A failed read holds nothing | `runner.go` | `setup_test.go` TestRoomIsNotHeldWhenSetupCannotBeRead |
| The link is asked for with the token and refused without it | `setup.go` SignInLink | `setup_test.go` TestSignInLinkHTTP |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On an installation whose setup has not been confirmed in the app, `controlrod` shows a box that says what Control Rod is and that setup is not confirmed, and no task can be typed or sent behind it. Enter opens the app signed in, where the unconfirmed setup shows first; s goes on without it for that session; q leaves. The box lifts by itself within a few seconds of setup being confirmed in the app. The command-line token reads `GET /setup` and is refused `PUT /setup` and `PUT /setup/seats/:runtime`. When the app cannot be asked, nothing is held.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
