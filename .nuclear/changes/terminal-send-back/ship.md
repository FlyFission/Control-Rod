# Ship: Send work back, and see why it stopped, from the terminal

Release decision: **deferred**. Merge needs the owner's recorded yes naming the pull request and its trust surfaces: `scripts/`, `daemon/internal/runner/` and `services/api/src/auth.ts` (comments only). The rule itself changes in `services/api/src/app.ts`, which is not on that list and is named here because it matters most.

- Rollback: revert the merge. No data or migration; returns already made stay on the record.
- Monitoring after merge: send one real card back from the terminal with a press, and one that needs a hardware key, and confirm the note reaches the next revision.
- Limits: signing was tested with a software stand-in for the security key, never a hardware one. Linux only.

## Signature

Pending. Not signed.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`controlrod send-back <card> "<note>"` and r on the terminal room's decision card return work with a note, by a press where the project's signing settings take one and by a checked security key signature where they ask for one; without a note nothing is recorded. From the terminal, release, accept and reject still need the signature. `controlrod cards` says "Did not finish" with the reason for a card whose run ended, and what holds a card that has not started. In a terminal, a task for a repository outside the Repo folders asks once before adding its folder; anywhere else nothing is added. Launcher, terminal, daemon and API tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
