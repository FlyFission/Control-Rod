# Basis: The terminal room signs a decision with the security key

Plan step 14 of the terminal control-room plan (owner's "Execute all", 2026-12-12; "We need to work all these things to completion", 2026-12-13). The room shows the 30-second decision card, but a and r only opened the app, because a decision needs the person's signature. The owner has no Touch ID and asked for signing options that work on macOS, Windows and Linux (2026-12-10); wave 5 (PR 424) added FIDO2 security keys through OpenSSH for `controlrod sign`. This change lets the room itself ask for a decision's challenge and sign it with that key, so a decision can be made without leaving the terminal.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

In bare `controlrod`, on the decision card, `a` signs the gate's decision (release or accept) for the revision shown, with the person's FIDO2 security key through `ssh-keygen -Y sign`, whose PIN and touch prompts run inside the room's frame. The app checks the signature in full, as it checks a passkey. The command line's token never decides without a security-key signature, whatever the signing policy allows; `r` (return) opens the app, where the note is written. With no key, or without the gate and revision readings, the room says so or opens the app, as before. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
