# Trace: Projects use plain folders or GitHub repositories

| Need | Where | Evidence |
| --- | --- | --- |
| Pick a GitHub repository not on this computer | `services/api/src/github-clone.ts`, `apps/web/src/features/board/RepoChip.tsx`, `PromptBar.tsx`, `spec/api.tsp` (`githubRepos`, `cloneRepo`) | `services/api/test/github-clone.test.ts`, `apps/web/src/features/board/prompt-bar.test.tsx` |
| Land accepted work in a local Git repository, with Undo | `services/api/src/repo-land.ts`, `work.ts` (`publishClaimed`, `undoLanded`), `spec/api.tsp` (`undoLanding`, `PackagePullRequest` landed/held), `apps/web/src/features/board/PullRequestLine.tsx` | `services/api/test/repo-land.test.ts`, `signing-policy.test.ts`, `apps/web/src/features/board/pull-request-line.test.tsx`, `cardOutcome.test.ts` |
| Use a plain folder as a project | `services/api/src/folder-history.ts`, `folder-land.ts`, `repos.ts` (`bindCheckout`, `materializeFolder`), `prompt.ts` | `services/api/test/folder-projects.test.ts`, `prompt.test.ts`, `daemon/internal/runner/checkout_folder_history_test.go` |
| Put a folder or local repository on GitHub, keeping its cards | `services/api/src/put-on-github.ts`, `spec/api.tsp` (`whereWorkLands`, `putOnGithub`), `apps/web/src/components/PutOnGithub.tsx`, `RailProjects.tsx` (⋯ Put on GitHub…) | `services/api/test/put-on-github.test.ts`, `apps/web/src/components/rail-projects.test.tsx` |

## Required links

[Spec](spec.md), [risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A GitHub repository that is not on this computer can be picked on the board and is copied into the first Repo folder (`services/api/test/github-clone.test.ts`, `apps/web/src/features/board/prompt-bar.test.tsx`). Accepted work in a repository with no GitHub origin is committed onto its checked-out branch (merged onto a moved head, held on a conflict, unsaved edits never touched) and can be undone with a new commit (`services/api/test/repo-land.test.ts`). A plain folder with no `.git` can be picked, each card works in a copy from its history, and accepted work is written back and can be undone (`services/api/test/folder-projects.test.ts`, daemon `TestCheckoutBindsAPlainFoldersHistoryWorktree`). Cards accepted before this change are never landed (`signing-policy.test.ts`). Put on GitHub sends only what passed the secret check over every commit it sends, offers one commit of today's files when an old commit held a key (old history kept on `controlrod/before-github`), waits while cards are open, and leaves a plain folder plain when nothing reached GitHub (`services/api/test/put-on-github.test.ts`). Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. Patterns only (no code copied): Vibe Kanban local merge, Cline/Roo shadow-git checkpoints.
