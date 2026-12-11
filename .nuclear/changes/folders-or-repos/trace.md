# Trace: Projects use plain folders or GitHub repositories

| Need | Where | Evidence |
| --- | --- | --- |
| Pick a GitHub repository not on this computer | `services/api/src/github-clone.ts`, `apps/web/src/features/board/RepoChip.tsx`, `PromptBar.tsx`, `spec/api.tsp` (`githubRepos`, `cloneRepo`) | `services/api/test/github-clone.test.ts`, `apps/web/src/features/board/prompt-bar.test.tsx` |

## Required links

[Spec](spec.md), [risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A GitHub repository that is not on this computer can be picked on the board and is copied into the first Repo folder (`services/api/test/github-clone.test.ts`, `apps/web/src/features/board/prompt-bar.test.tsx`). Later PRs in the spec add their own criteria here. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. Patterns only (no code copied): Vibe Kanban local merge, Cline/Roo shadow-git checkpoints.
