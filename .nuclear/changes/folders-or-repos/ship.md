# Ship: Projects use plain folders or GitHub repositories

Release decision: **approved by the owner on 2026-12-11 for PR #428 and the folders PR that follows it.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Change `spec/` (PR #428), then the folders PR (landing in local repos with Undo, plain-folder history: `spec/`, `daemon/internal/runner/` test, autonomy), and merge each on green (sole-maintainer sign-off) | "Merge PR 428 now, and the folders PR when it's green?" | "Yes, merge both on green" (decision card option, pressed by Ben) | 2026-12-11T03:21:44Z | Ben's project thread "Let projects use folders or repos" | Claude (agent), on the owner's card press |
| Change `spec/` for Put on GitHub (`whereWorkLands`, `putOnGithub`) and merge PR #434 (sole-maintainer sign-off) | "Merge PR 434 (Put on GitHub, plus the Repo folders fix)?" | "Yes, merge it" (decision card option, pressed by Ben) | 2026-12-11T13:29:51Z | Ben's project thread "Let projects use folders or repos" | Claude (agent), on the owner's card press |

## Rollback and monitoring

- Rollback: revert the merge. Cloned repositories stay where they were copied, as ordinary local repositories.
- Monitoring: the board chip shows GitHub's own reason when it cannot be asked.

## Required links

[Spec](spec.md), [risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A GitHub repository that is not on this computer can be picked on the board and is copied into the first Repo folder (`services/api/test/github-clone.test.ts`, `apps/web/src/features/board/prompt-bar.test.tsx`). Later PRs in the spec add their own criteria here. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. Patterns only (no code copied): Vibe Kanban local merge, Cline/Roo shadow-git checkpoints.
