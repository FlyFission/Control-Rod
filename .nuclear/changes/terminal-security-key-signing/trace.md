# Trace: Sign with a security key from the terminal

| Need | Code | Test |
| --- | --- | --- |
| SSHSIG verified as OpenSSH does; touch and PIN required; other key, namespace, message refused; flags cannot be forged | sshsig.ts verifySkSignature | sshsig.test.ts (including "OpenSSH's ssh-keygen -Y verify accepts the same signatures") |
| Only hardware keys added, with proof of touch and PIN; only by the terminal token | terminal-signing.ts /auth/cli/ssh-keys | terminal-signing.test.ts "adding a security key from the terminal" |
| A release signed from the terminal is accepted like a passkey answer; replay refused | auth.ts checkSshAssertion; terminal-signing.ts /auth/cli/sign, /auth/terminal-signatures | terminal-signing.test.ts "signs a release the page asked for..." |
| Unknown key, missing PIN, counter not forward, signature over another prompt refused | auth.ts checkSshAssertion | terminal-signing.test.ts "refuses a key that was never added...", "a signature over one prompt does not answer another" |
| The terminal cannot answer sign-in (refused by the server itself); the browser cannot hand in a signature | auth.ts NOT_FROM_TERMINAL in assertionOptions and checkSshAssertion; terminal-signing.ts isCli | terminal-signing.test.ts "the terminal cannot answer a sign-in prompt..." |
| Only prompts a page waits on are offered; a revoked key is explained, not re-added | terminal-signing.ts watched, key-revoked | terminal-signing.test.ts "lists only prompts a page is waiting on", "revokes it like a passkey..." |
| Seals signed with a terminal key check offline | seals.ts checkSealSignature | terminal-signing.test.ts "seals signed with a security key" |
| Commands find the key, run ssh-keygen with the namespace, sign the waiting step | scripts/lib/security-key.mjs | scripts/test/security-key.test.mjs |
| Page takes whichever answer comes first; desktop window waits for the terminal | apps/web/src/lib/decide.ts eitherSignature, lib/terminalSigning.ts | apps/web/src/lib/terminalSigning.test.ts |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A FIDO2 security key added with `controlrod key add` signs every step a passkey signs, through `controlrod sign` (OpenSSH `ssh-keygen -Y sign`) on macOS, Windows and Linux; only hardware key types with touch and PIN are accepted; the server checks the answer in full like a passkey answer (challenge once, the person's own unrevoked key, use counter forward); the browser and the desktop window take the terminal's answer while a step waits; passkeys and the passkeys-off default are unchanged; signatures verify against OpenSSH's own `ssh-keygen -Y verify`; tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
