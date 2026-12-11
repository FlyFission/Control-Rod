# Risk: Projects use plain folders or GitHub repositories

- R-01: A clone lands in the wrong place or over a person's folder. Mitigated: only the first readable Repo folder; a same-named folder that is not the repository is refused and left untouched; a half-made clone holds nothing of the person's and is removed.
- R-02: A clone's origin is not the repository asked for. Mitigated: origin is read after cloning and must match owner/name.
- R-03: landing overwrites unsaved edits, or lands unchecked work. Mitigated: fast-forward only with no autostash, the reviewed commit is a parent of what lands, conflicts change nothing and keep the work on a `controlrod/` branch (tested in `repo-land.test.ts`).
- R-04: writing into a plain folder loses a person's edits. Mitigated: the folder is snapshotted first, the write is a three-way read-tree that refuses to overwrite changed files, links and nested `.git` are refused, and a conflict saves a copy under `.controlrod-conflicts/` instead. Residual: the per-folder lock is in-process, so two API processes on one folder rely on the compare-and-swap ref update alone.
- R-05: Put on GitHub sends a password or key. Mitigated: every commit that would be sent is checked with the same rules as pull requests (file names and added lines); a hit sends nothing and names the commit; more than 2,000 commits are not checked one by one and only today's files are offered; private by default. Commit messages are checked too, and the walk ignores replace refs and refuses grafted or shallow history, so what is checked is what is sent. A GitHub repository left empty by a failed push is used again on the next try.
- Trust surfaces: `spec/` (additive routes), `daemon/internal/runner/` (one new test only), and what an agent's accepted work may do on its own (landing). Needs the sole maintainer's recorded yes naming the pull request and `spec/`.

## Selected mode

- **Mode:** Standard
- Basis: additive API and UI; the checkout binding gains one accepted common dir (a folder's history repo) checked by the daemon test; no kernel, policy, sign-in or signing change; a revert undoes it.

## Required links

[Spec](spec.md), [risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A GitHub repository that is not on this computer can be picked on the board and is copied into the first Repo folder (`services/api/test/github-clone.test.ts`, `apps/web/src/features/board/prompt-bar.test.tsx`). Later PRs in the spec add their own criteria here. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md. Patterns only (no code copied): Vibe Kanban local merge, Cline/Roo shadow-git checkpoints.
