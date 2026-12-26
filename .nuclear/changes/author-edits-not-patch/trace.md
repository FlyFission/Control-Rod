# Trace: Take an author's changes from its checkout, not from a hand-written patch

| Need | Code | Test |
| --- | --- | --- |
| Changes read from the checkout, real index untouched | runner/worktree_patch.go worktreePatch | TestWorktreePatchTakesTheAuthorsChangesFromTheCheckout |
| Deletions, size limit, empty change | worktreePatch | TestWorktreePatchDeletionAndLimit, TestWorktreePatchUnchangedCheckoutIsEmpty |
| Daemon patch replaces the agent's, mismatch noted | withWorktreePatch | TestWithWorktreePatchReplacesTheAgentsPatch |
| An edit-only author delivers changes.patch | runner/daemon.go execute | TestCheckoutAuthorThatOnlyEditsDeliversAPatch |
| Prompt stops asking for a patch | runner/checkout.go checkoutPrompt | runner checkout tests |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An author in a checkout only edits files. After a successful run whose checkout identity is confirmed, the daemon reads the changes with git through a throwaway index and delivers them as changes.patch, replacing any patch the agent wrote and noting a mismatch. Ignored files and .controlrod-run-* are left out; the real index, HEAD and branch are untouched. The author prompt no longer asks for a patch. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
