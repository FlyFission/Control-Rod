# Plan: Windows and Linux installers

1. Build per OS in `scripts/build-desktop.mjs`, with a test for the targets.
2. Configure NSIS, AppImage and .deb in `apps/desktop/electron-builder.config.mjs`, with tests.
3. Extend the install check to .exe, AppImage and .deb, with tests.
4. Build the Linux installers locally, run the install check on them, and start the packaged app as a normal user.
5. Extend the workflow to Windows and Linux runners; update README and `docs/desktop.md`.
6. After the owner's recorded yes, merge once every runner is green.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`node scripts/build-desktop.mjs` builds this OS's installers (`scripts/lib/desktop-targets.mjs`), and `apps/desktop/verify-installer.mjs` passes each one on its own OS. Once the owner signs off on `.github/workflows/desktop-installers.yml`, its pull request run builds and checks the .dmg on both Mac runners, the .exe on Windows, and the AppImage and .deb on x64 and arm64 Linux. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
