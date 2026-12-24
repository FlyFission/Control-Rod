# Plan: The terminal room signs a decision with the security key

1. services/api/src/auth.ts: CLI_ROUTES gains POST /packages/:id/decisions/options and POST /packages/:id/decisions.
2. services/api/src/app.ts: the command line's token may ask for a decision's challenge only when the person has a security key added from the terminal, and its decision is refused (403 terminal-needs-key) unless it carries that key's signature. The decision is then checked by the same code as every signed decision (checkSshAssertion: challenge taken once, key the person's own and not revoked, touch and PIN, counter forward).
3. daemon/internal/tui: sign.go finds the key (`controlrod key add`'s remembered key, else the only one in ~/.ssh), asks for the challenge, runs ssh-keygen in the frame, and sends the signature; a on the decision card uses it when the gate and revision are known; r (return, which takes a note) opens the app. The room's readings are kept as plain text.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

In bare `controlrod`, on the decision card, `a` signs the gate's decision (release or accept) for the revision shown, with the person's FIDO2 security key through `ssh-keygen -Y sign`, whose PIN and touch prompts run inside the room's frame. The app checks the signature in full, as it checks a passkey. The command line's token never decides without a security-key signature, whatever the signing policy allows; `r` (return) opens the app, where the note is written. With no key, or without the gate and revision readings, the room says so or opens the app, as before. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
