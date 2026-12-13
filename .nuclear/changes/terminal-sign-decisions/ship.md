# Ship: The terminal room signs a decision with the security key

Release decision: **merge on green, after the Mac runs and Codex check (owner's yes, 2026-12-13).**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge PR 498 with its trust surface `services/api/src/auth.ts` | "Merge PR 498 once green, including its protected file services/api/src/auth.ts?" (option text: "PR 498 merges once CI is green, with services/api/src/auth.ts. In controlrod, a on a decision card signs it with your security key.") | "Yes, merge PR 498 on green" | 2026-12-13 03:25 UTC | Owner's decision card in the project thread (tapped in the app) | Recorded by the agent |

- Rollback: revert; a and r on the decision card open the app again.
- Monitoring: the owner's next `controlrod` after `controlrod update`.


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

In bare `controlrod`, on the decision card, `a` signs the gate's decision (release or accept) for the revision shown, with the person's FIDO2 security key through `ssh-keygen -Y sign`, whose PIN and touch prompts run inside the room's frame. The app checks the signature in full, as it checks a passkey. The command line's token never decides without a security-key signature, whatever the signing policy allows; `r` (return) opens the app, where the note is written. With no key, or without the gate and revision readings, the room says so or opens the app, as before. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
