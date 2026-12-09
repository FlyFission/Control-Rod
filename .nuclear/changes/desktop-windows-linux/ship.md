# Ship: Windows and Linux installers

Release decision: **owner signed off on `.github/workflows/desktop-installers.yml` and `scripts/`; merge on green CI.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
| --- | --- | --- | --- | --- | --- |
| Merge PR #333, which renames `.github/workflows/desktop-dmg.yml` to `desktop-installers.yml` and changes `scripts/build-desktop.mjs` (sole-maintainer sign-off) | Project chat post listing PR 333 among the pull requests waiting on his yes to merge; an earlier post said 333 touches the release workflow and needs his recorded sign-off | "Yes merge all" | 2026-12-08 22:57 America/New_York (2026-12-09 03:57 UTC) | Ben's project chat with the agent | Recorded by the agent; not the maintainer's signature or initials |

## Rollback and monitoring

- Rollback: revert the merge. Releases return to the .dmg only, and no data is involved.
- Monitoring: the first release run attaches the .exe, AppImage and .deb files and one `SHA256SUMS`.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`node scripts/build-desktop.mjs` builds this OS's installers (`scripts/lib/desktop-targets.mjs`), and `apps/desktop/verify-installer.mjs` passes each one on its own OS. Once the owner signs off on `.github/workflows/desktop-installers.yml`, its pull request run builds and checks the .dmg on both Mac runners, the .exe on Windows, and the AppImage and .deb on x64 and arm64 Linux. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
