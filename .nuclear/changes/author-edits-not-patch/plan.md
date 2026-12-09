# Plan: Take an author's changes from its checkout, not from a hand-written patch

1. worktree_patch.go: worktreePatch reads the checkout's changes against the bound commit through a throwaway index; withWorktreePatch puts them in the outputs as changes.patch, replacing an agent patch and returning a note when they differ.
2. daemon.go: after a succeeded author run in a checkout whose identity was confirmed after the run, add the patch to the captured outputs; a failure to read it fails the run with the reason; a mismatch note is a run event.
3. checkout.go: the author prompt says to edit files and that no patch file is needed.
4. Tests: worktree_patch_test.go (edits, new, binary, deleted, ignored, run dirs, index untouched, applies cleanly, limit, end to end with the fake runtime). Whole runner package.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An author in a checkout only edits files. After a successful run whose checkout identity is confirmed, the daemon reads the changes with git through a throwaway index and delivers them as changes.patch, replacing any patch the agent wrote and noting a mismatch. Ignored files and .controlrod-run-* are left out; the real index, HEAD and branch are untouched. The author prompt no longer asks for a patch. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
