# Risk: Projects use plain folders or GitHub repositories

- R-01: A clone lands in the wrong place or over a person's folder. Mitigated: only the first readable Repo folder; a same-named folder that is not the repository is refused and left untouched; a half-made clone holds nothing of the person's and is removed.
- R-02: A clone's origin is not the repository asked for. Mitigated: origin is read after cloning and must match owner/name.
- R-03 (later PRs): landing overwrites unsaved edits, or lands unchecked work. Mitigated in the spec: fast-forward only with no autostash, the reviewed commit is a parent of what lands, conflicts change nothing.
- Trust surface: `spec/` (additive routes). Needs the sole maintainer's recorded yes naming the pull request and `spec/`.

## Selected mode

- **Mode:** Standard
- Basis: additive API and UI for this PR; no kernel, policy, sign-in, signing or checkout-binding change, and a revert undoes it.

## Required links

[Spec](spec.md), [risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A GitHub repository that is not on this computer can be picked on the board and is copied into the first Repo folder (`services/api/test/github-clone.test.ts`, `apps/web/src/features/board/prompt-bar.test.tsx`). Later PRs in the spec add their own criteria here. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. Patterns only (no code copied): Vibe Kanban local merge, Cline/Roo shadow-git checkpoints.
