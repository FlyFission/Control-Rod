# Ship: Take an author's changes from its checkout, not from a hand-written patch

Release decision: **approved by the owner; merge on green.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge PR #390 (daemon/internal/runner/) once CI is green (sole-maintainer sign-off) | Decision card in the project thread: "Merge PR 390 so cards can cross the board on their own?" | "Yes, merge PR 390" (tapped option) | 2026-12-09 08:21 America/New_York (2026-12-09 13:21 UTC) | Ben's tap on that card in the project thread | Recorded by the agent; not the maintainer's signature or initials |

- Rollback: revert the merge; authors fall back to being asked for a patch.
- Monitoring after merge: the ten-card rerun (issue #375) shows whether edit-only authors reach a pull request.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An author in a checkout only edits files. After a successful run whose checkout identity is confirmed, the daemon reads the changes with git through a throwaway index and delivers them as changes.patch, replacing any patch the agent wrote and noting a mismatch. Ignored files and .controlrod-run-* are left out; the real index, HEAD and branch are untouched. The author prompt no longer asks for a patch. Tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
