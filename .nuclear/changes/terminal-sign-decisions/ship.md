# Ship: The terminal room signs a decision with the security key

Release decision: **pending the owner's yes on a card naming this PR and services/api/src/auth.ts.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge this PR with its trust surface `services/api/src/auth.ts` | deferred | deferred | deferred | Owner's decision card in the project thread | deferred |

- Rollback: revert; a and r on the decision card open the app again.
- Monitoring: the owner's next `controlrod` after `controlrod update`.


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

In bare `controlrod`, on the decision card, `a` signs the gate's decision (release or accept) for the revision shown, with the person's FIDO2 security key through `ssh-keygen -Y sign`, whose PIN and touch prompts run inside the room's frame. The app checks the signature in full, as it checks a passkey. The command line's token never decides without a security-key signature, whatever the signing policy allows; `r` (return) opens the app, where the note is written. With no key, or without the gate and revision readings, the room says so or opens the app, as before. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
