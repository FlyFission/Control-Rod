# Trace: The terminal room signs a decision with the security key

| Need | Code | Test |
| --- | --- | --- |
| Token alone, or a passkey answer, decides nothing from the terminal | services/api/src/app.ts decisions route | terminal-signing.test.ts "decides only with the security key..." |
| The room signs with the key and the app takes it once | app.ts, auth.ts CLI_ROUTES | terminal-signing.test.ts (same test: 201, then 403 on replay) |
| The room finds the key the app knows | daemon/internal/tui/sign.go FindSecurityKey, credentialIDOf | sign_test.go TestSecurityKeyIsTheOneTheAppKnows |
| The room sends the signature in the app's shape | sign.go SendDecision | sign_test.go TestDecisionGoesWithTheKeysSignature |
| a follows the gate, r opens the app; held reviews hold | model.go decideKey | sign_test.go TestDecideKeysFollowTheGate |
| Titles cannot disguise a signature | client.go plainFleet, PlainText | sign_test.go TestTitlesAreText |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

In bare `controlrod`, on the decision card, `a` signs the gate's decision (release or accept) for the revision shown, with the person's FIDO2 security key through `ssh-keygen -Y sign`, whose PIN and touch prompts run inside the room's frame. The app checks the signature in full, as it checks a passkey. The command line's token never decides without a security-key signature, whatever the signing policy allows; `r` (return) opens the app, where the note is written. With no key, or without the gate and revision readings, the room says so or opens the app, as before. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
