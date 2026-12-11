# Risk: Sign with a security key from the terminal

- **An agent signs as the owner.** A signature needs a person's touch and PIN on the key; `controlrod sign` only hands it over. Runs cannot read `cli.token` (the Control Rod home is hidden from them), and even with it the key would not sign untouched.
- **A forged or replayed answer.** The server checks a terminal answer in full when the page sends it: the challenge is taken once, the key must be the person's own and not revoked, the person active, the SSHSIG must cover this challenge in Control Rod's namespace with touch and PIN, and the use counter only moves forward (same compare-and-swap as passkeys). The terminal's early check holds nothing the final check trusts.
- **Software keys.** Only `sk-ssh-ed25519@openssh.com` and `sk-ecdsa-sha2-nistp256@openssh.com` are accepted; plain SSH keys in an agent or a file are refused at add and at sign.
- **High-consequence work.** A terminal key has no attestation, so it never meets the hardware key floor; Safety and Material work still needs an attested passkey.
- **A wrong implementation of the SSH formats.** Test signatures are accepted by OpenSSH 9.6's own `ssh-keygen -Y verify`, and the test runs that check wherever ssh-keygen is installed.
- **Trust surfaces:** services/api/src/auth.ts, scripts/, spec/. Owner's yes recorded in ship.md before merge.

## Selected mode

- **Mode:** Standard
- Basis: an added way to sign, behind the same checks; passkeys and the passkeys-off default are unchanged. Revert removes it; keys already added stay as revocable credentials.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A FIDO2 security key added with `controlrod key add` signs every step a passkey signs, through `controlrod sign` (OpenSSH `ssh-keygen -Y sign`) on macOS, Windows and Linux; only hardware key types with touch and PIN are accepted; the server checks the answer in full like a passkey answer (challenge once, the person's own unrevoked key, use counter forward); the browser and the desktop window take the terminal's answer while a step waits; passkeys and the passkeys-off default are unchanged; signatures verify against OpenSSH's own `ssh-keygen -Y verify`; tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
