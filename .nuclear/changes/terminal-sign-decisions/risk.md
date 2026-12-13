# Risk: The terminal room signs a decision with the security key

- **CLI token reach.** Two routes join CLI_ROUTES: a decision's challenge and the decision. The token alone decides nothing: app.ts refuses a decision from it without a security-key signature, and the signature check is the existing one for terminal keys (touch and PIN required, counter forward, issued to the person, taken once). An agent that read the token from this computer still cannot touch the key or type its PIN.
- **What is signed.** The challenge binds the package, the decision, the revision and the subject digest (decisionChallenge), as for a passkey; a changed card is refused as stale. The room shows the revision it signs.
- **Signing policy.** Unchanged for the app. From the terminal, every decision is signed, even where the policy would take a press.
- **Fallback.** With no key, a key the app does not know, or no gate or revision reading, nothing is signed and the room says why or opens the app.
- **Trust surface:** services/api/src/auth.ts. Owner's yes recorded in ship.md.

## Selected mode

- **Mode:** Standard
- Basis: a second place to sign an existing decision with an existing, fully checked key type; revert removes it and the app is unchanged.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

In bare `controlrod`, on the decision card, `a` (the gate's decision: release or accept) and `r` (return, at the accept gate) sign that decision for the revision shown, with the person's FIDO2 security key through `ssh-keygen -Y sign`, whose PIN and touch prompts run inside the room's frame. The app checks the signature in full, as it checks a passkey. The command line's token never decides without a security-key signature, whatever the signing policy allows. With no key, or without the gate and revision readings, the room says so or opens the app, as before. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
