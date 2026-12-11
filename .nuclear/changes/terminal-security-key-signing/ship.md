# Ship: Sign with a security key from the terminal

Release decision: **approved by the owner; merge on green.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge this PR (auth.ts, scripts, spec) (sole-maintainer sign-off) | Decision card: "Merge PR 424, security key signing from the terminal?" | Chose "Yes, merge PR 424" | 2026-12-10 21:26 America/New_York (2026-12-11 02:26 UTC) | Ben's tap on the decision card in the project thread "Continue the Gemini governance work" | Recorded by the agent; not the maintainer's signature or initials |

- Rollback: revert; the commands and routes go, passkeys work as before. Keys already added stay as credentials and can be revoked in Setup.
- Monitoring: the owner's first `controlrod key add` and `controlrod sign` with a real key.
- Limits: tested with OpenSSH-verified stand-in keys; no real security key in the cloud session.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A FIDO2 security key added with `controlrod key add` signs every step a passkey signs, through `controlrod sign` (OpenSSH `ssh-keygen -Y sign`) on macOS, Windows and Linux; only hardware key types with touch and PIN are accepted; the server checks the answer in full like a passkey answer (challenge once, the person's own unrevoked key, use counter forward); the browser and the desktop window take the terminal's answer while a step waits; passkeys and the passkeys-off default are unchanged; signatures verify against OpenSSH's own `ssh-keygen -Y verify`; tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
