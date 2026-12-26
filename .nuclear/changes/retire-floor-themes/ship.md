# Ship: Retire the floor themes

Release decision: **owner said yes to deleting the floor themes; merge on green CI after review.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Delete the switched-off floor themes, including the copy in `scripts/build-desktop.mjs` and the `themes` field and theme picker in `spec/api.tsp` (sole-maintainer sign-off) | Decision card: "Delete the old office floor themes you asked to archive?" (option: "I remove about 595 files (3.2 MB) behind the off switch in a separate PR, kept in git history, and record your yes since it touches build scripts.") | Chose "Yes, delete them" | 2026-12-09 06:50 America/New_York (11:50 UTC) | Ben's project thread with the agent | Recorded by the agent; not the maintainer's signature or initials |

## Rollback and monitoring

- Rollback: revert the merge. The themed floor, its art and the theme picker come back; no data changes.
- Monitoring: the floor screen still opens, and the office worlds under Advanced still show.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The floor screen shows only the plain floor; `apps/web/public/floor-themes/`, the themed floor code and the `theme.select` command are gone; the office worlds under Advanced still build and pass `tools/build_office_worlds.py --check`; web, API and tools tests and the release build stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
