# Ship: Projects use plain folders or GitHub repositories

Release decision: **pending the owner's yes on `spec/` for PR #428.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Change `spec/` in PR #428 and merge (sole-maintainer sign-off) | deferred: asked once CI and review are green | deferred | deferred | Ben's project thread | deferred |

## Rollback and monitoring

- Rollback: revert the merge. Cloned repositories stay where they were copied, as ordinary local repositories.
- Monitoring: the board chip shows GitHub's own reason when it cannot be asked.

## Required links

[Spec](spec.md), [risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A GitHub repository that is not on this computer can be picked on the board and is copied into the first Repo folder (`services/api/test/github-clone.test.ts`, `apps/web/src/features/board/prompt-bar.test.tsx`). Later PRs in the spec add their own criteria here. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. Patterns only (no code copied): Vibe Kanban local merge, Cline/Roo shadow-git checkpoints.
