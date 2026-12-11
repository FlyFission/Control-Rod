# Plan: Sign with a security key from the terminal

1. services/api/src/sshsig.ts: parse security key public keys and verify SSHSIG (PROTOCOL.sshsig, PROTOCOL.u2f) for the two hardware key types, with touch and PIN required.
2. services/api/src/auth.ts: a terminal key is a credential with id `ssh:` and its SHA256 fingerprint; `checkAssertion` checks its answers with the same rules as a passkey; prompts tell the page which ways the person can sign.
3. services/api/src/terminal-signing.ts: `controlrod key add` (with proof of touch and PIN), `controlrod key list`, `controlrod sign` (list waiting prompts, hand over a checked signature), and the page's pick-up route.
4. services/api/src/seals.ts: a seal signed with a terminal key checks from the seal and the retained key.
5. scripts/cr.mjs and scripts/lib/security-key.mjs: the commands, running `ssh-keygen -Y sign -n controlrod-decision-v1`.
6. apps/web: while a step waits, the page also waits for the terminal and shows one line saying how; the desktop window, which cannot reach passkeys, signs this way.
7. spec/api.tsp: the six routes; regenerate.
8. docs/getting-started.md and docs/threat-model.md.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A FIDO2 security key added with `controlrod key add` signs every step a passkey signs, through `controlrod sign` (OpenSSH `ssh-keygen -Y sign`) on macOS, Windows and Linux; only hardware key types with touch and PIN are accepted; the server checks the answer in full like a passkey answer (challenge once, the person's own unrevoked key, use counter forward); the browser and the desktop window take the terminal's answer while a step waits; passkeys and the passkeys-off default are unchanged; signatures verify against OpenSSH's own `ssh-keygen -Y verify`; tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
