# Ship: Send work back, and see why it stopped, from the terminal

Release decision: **deferred**. Merge needs the owner's recorded yes naming the pull request and its trust surfaces: `scripts/` and `daemon/internal/runner/`.

- Rollback: revert the merge. No data or migration; returns already signed stay on the record.
- Monitoring after merge: send one real card back from the terminal with a hardware key and confirm the note reaches the next revision.
- Limits: signing was tested with a software stand-in for the security key, never a hardware one. Linux only.

## Signature

Pending. Not signed.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`controlrod send-back <card> "<note>"` and r on the terminal room's decision card return work with a note, and only with a security key signature the server checks; without a key, a note or a signature nothing is recorded. `controlrod cards` says "Did not finish" with the reason for a card whose run ended, and what holds a card that has not started. In a terminal, a task for a repository outside the Repo folders asks once before adding its folder; anywhere else nothing is added. Launcher, terminal, daemon and API tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
