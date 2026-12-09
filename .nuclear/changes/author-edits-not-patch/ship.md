# Ship: Take an author's changes from its checkout, not from a hand-written patch

Release decision: **awaiting the owner.**

## Signature

Owner (sole maintainer): not yet signed. Trust surface touched (daemon/internal/runner/).

- Rollback: revert the merge; authors fall back to being asked for a patch.
- Monitoring after merge: the ten-card rerun (issue #375) shows whether edit-only authors reach a pull request.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An author in a checkout only edits files. After a successful run whose checkout identity is confirmed, the daemon reads the changes with git through a throwaway index and delivers them as changes.patch, replacing any patch the agent wrote and noting a mismatch. Ignored files and .controlrod-run-* are left out; the real index, HEAD and branch are untouched. The author prompt no longer asks for a patch. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
