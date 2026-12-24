# Ship: The terminal room opens a card's shell

Release decision: **merge on green, after the Mac runs and Codex check (owner's yes, 2026-12-13).**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge PR 495 with its trust surface `services/api/src/auth.ts` | "Merge PR 495 once green, including its protected file services/api/src/auth.ts?" (option text: "PR 495 merges once CI is green, with services/api/src/auth.ts. In controlrod, t on a card opens that card's shell inside the room.") | "Yes, merge PR 495 on green" | 2026-12-13 02:07 UTC | Owner's decision card in the project thread (tapped in the app) | Recorded by the agent |

- Rollback: revert; the room's `t` goes away and the card shell stays app-only.
- Monitoring: the owner's next `controlrod` after `controlrod update`.


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

In bare `controlrod`, `t` on a picked card opens that card's own shell (the one the app shows) inside the room's frame, and Ctrl+] goes back to the room. Only the command line's token, and only for the person who set Control Rod up, opens the room's socket; a cookie alone is refused there, and the browser socket is unchanged. One view types at a time: the last to type sets the size, and the other view is told where typing went. Leaving the room lets go of the shell without ending it. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
