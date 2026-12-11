# Basis: Sign with a security key from the terminal

**Date:** 2026-12-11

Wave 5 of the governance plan (PR #414's Antigravity session): hardware key signing beside passkeys. Passkeys are off by default since Dec 2, so the owner was asked whether to build it now or hold it.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
| --- | --- | --- | --- | --- | --- |
| D1 | Build wave 5 as an option, not a requirement, for people without Touch ID, and work toward Windows and Ubuntu | "I'm okay with build wave 5, but I don't have Touch ID, so like I don't want to put people in a corner, but I don't mind having options.  And I eventually want to get this to Windows and Ubuntu long term." | 2026-12-11, project thread "Continue the Gemini governance work" (Dec 10, 8:45 PM America/New_York) | A security key signs from any terminal with OpenSSH, beside passkeys; nothing new is required of anyone | Merging; that needs the yes in ship.md |
| D2 | Security key through OpenSSH only; PIV smart cards left out | none: authoring agent's choice, open to the owner | 2026-12-11, this record | OpenSSH ships on all three systems and needs no extra install; PIV adds an enterprise certificate chain the owner did not ask for (no bells and whistles, Dec 11) | PIV X.509 signing (the Go verifier from #414 stays unused) |
| D3 | Touch and PIN on every signature, the same bar as a passkey | none: authoring agent's choice, open to the owner | 2026-12-11, this record | A key made with `-O verify-required`; a key without a PIN is refused with the command that fixes it | Touch-only keys |


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A FIDO2 security key added with `controlrod key add` signs every step a passkey signs, through `controlrod sign` (OpenSSH `ssh-keygen -Y sign`) on macOS, Windows and Linux; only hardware key types with touch and PIN are accepted; the server checks the answer in full like a passkey answer (challenge once, the person's own unrevoked key, use counter forward); the browser and the desktop window take the terminal's answer while a step waits; passkeys and the passkeys-off default are unchanged; signatures verify against OpenSSH's own `ssh-keygen -Y verify`; tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
