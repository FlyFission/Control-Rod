# Basis: Projects use plain folders or GitHub repositories

## Mission / need

Ben (2026-12-11): people must be able to use Control Rod on a plain folder or straight from a GitHub repository, with a seamless switch; "a major miss if we don't do that well".

## Proposal

The spec in [spec.md](spec.md): kinds detected (folder, local git, GitHub); GitHub repositories copied on pick; accepted work lands in local repositories with Undo; plain folders get a history kept beside them; a folder moves to GitHub with one press.

## Owner decisions

None asked yet. Merges, and the checkout-binding and autonomy PRs, need Ben's recorded yes (see [ship](ship.md)).

## Required links

[Spec](spec.md), [risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A GitHub repository that is not on this computer can be picked on the board and is copied into the first Repo folder (`services/api/test/github-clone.test.ts`, `apps/web/src/features/board/prompt-bar.test.tsx`). Later PRs in the spec add their own criteria here. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. Patterns only (no code copied): Vibe Kanban local merge, Cline/Roo shadow-git checkpoints.
