# Risk: Take an author's changes from its checkout, not from a hand-written patch

- **Host-side git in an agent-writable tree.** The daemon runs git (read-tree, add, diff) in the checkout outside the sandbox. All three go through HostGitCommand: hooks off, fsmonitor off, ext diff and textconv off, repository filter drivers pinned and re-read after the command (a changed driver fails the run). Same mechanism the setup step and the checker's diff already use. Residual: a filter driver already trusted in the user's own global config still runs on `git add`, as it would for any host git command there.
- **The real index is never written.** GIT_INDEX_FILE points at a throwaway file in the daemon's own temp folder, so HEAD, branch and index stay as the agent left them and checkoutAfterRun is unaffected.
- **What is delivered.** The checker and the publisher both get the daemon's patch, the same bytes, so the checked change is the published change. Files Git ignores are not delivered (as before, when agents ran git diff). Run directories are excluded by pathspec.
- **Size.** A patch over the per-output limit fails the run with a plain reason instead of being cut.
- **Trust surface:** daemon/internal/runner/ (CODEOWNERS). Needs the owner's recorded yes.

## Selected mode

- **Mode:** Standard
- Basis: reversible by revert; no data migration; the API already accepts changes.patch from any author.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An author in a checkout only edits files. After a successful run whose checkout identity is confirmed, the daemon reads the changes with git through a throwaway index and delivers them as changes.patch, replacing any patch the agent wrote and noting a mismatch. Ignored files and .controlrod-run-* are left out; the real index, HEAD and branch are untouched. The author prompt no longer asks for a patch. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
