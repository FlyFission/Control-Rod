# Ship: The terminal room opens a card's shell

Release decision: **pending the owner's yes on a card naming this PR and services/api/src/auth.ts.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge this PR with its trust surface `services/api/src/auth.ts` | deferred | deferred | deferred | Owner's decision card in the project thread | deferred |

- Rollback: revert; the room's `t` goes away and the card shell stays app-only.
- Monitoring: the owner's next `controlrod` after `controlrod update`.


## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

In bare `controlrod`, `t` on a picked card opens that card's own shell (the one the app shows) inside the room's frame, and Ctrl+] goes back to the room. Only the command line's token, and only for the person who set Control Rod up, opens the room's socket; a cookie alone is refused there, and the browser socket is unchanged. One view types at a time: the last to type sets the size, and the other view is told where typing went. Leaving the room lets go of the shell without ending it. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
