# Risk: The terminal room signs a decision with the security key

- **CLI token reach.** Two routes join CLI_ROUTES: a decision's challenge and the decision. app.ts refuses a decision from the token without a terminal-key signature, checked as every terminal key is (touch and PIN flags, the person's own unrevoked key, issued to the person, taken once, counter forward). Known limit, not changed here (Codex, 2026-12-13): SSH security keys carry no attestation, so the app cannot tell a hardware key from a software key in the same format, and `controlrod key add` (wave 5, PR 424) takes a key with the token alone. So a program that reads the token on this computer could add a key of its own and sign with it; it could already get a browser session with the token (`/auth/cli/sign-in-link`). Closing that needs attested enrollment, a separate owner decision.
- **Terminal text.** Titles, branches, findings and the diff from the app are stripped of control and direction characters before the room draws them, so no title can disguise what a signature is for.
- **What is signed.** The challenge binds the package, the decision, the revision and the subject digest (decisionChallenge), as for a passkey; a changed card is refused as stale. The room shows the decision and revision first in the signing frame. Known limit (Codex, 2026-12-13): the room does not send the subject digest it showed, so outputs that change within the same revision between the review and the signature are what gets signed; the room's review marks a changed revision digest and holds deciding.
- **Signing policy.** Unchanged for the app. From the terminal, every decision is signed, even where the policy would take a press.
- **Fallback.** With no key, a key the app does not know, or no gate or revision reading, nothing is signed and the room says why or opens the app.
- **Trust surface:** services/api/src/auth.ts. Owner's yes recorded in ship.md.

## Selected mode

- **Mode:** Standard
- Basis: a second place to sign an existing decision with an existing, fully checked key type; revert removes it and the app is unchanged.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

In bare `controlrod`, on the decision card, `a` signs the gate's decision (release or accept) for the revision shown, with the person's FIDO2 security key through `ssh-keygen -Y sign`, whose PIN and touch prompts run inside the room's frame. The app checks the signature in full, as it checks a passkey. The command line's token never decides without a security-key signature, whatever the signing policy allows; `r` (return) opens the app, where the note is written. With no key, or without the gate and revision readings, the room says so or opens the app, as before. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
