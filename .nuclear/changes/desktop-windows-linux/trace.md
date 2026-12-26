# Trace: Windows and Linux installers

| Need | Code | Test |
| --- | --- | --- |
| Each OS builds its own installers | `scripts/lib/desktop-targets.mjs`, `scripts/build-desktop.mjs` | `scripts/test/desktop-targets.test.mjs` |
| NSIS, AppImage and .deb settings | `apps/desktop/electron-builder.config.mjs`, `apps/desktop/package.json` | `apps/desktop/test/packaging.test.ts` |
| Every installer proven before upload | `apps/desktop/verify-installer.mjs` | `apps/desktop/test/verify-installer.test.ts`, the workflow's own pull request run |
| Installers built on pull requests and attached to releases | `.github/workflows/desktop-installers.yml` | the workflow's own pull request run |
| Install instructions | `README.md`, `docs/desktop.md` | `tools/check_public_claims.py` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`node scripts/build-desktop.mjs` builds this OS's installers (`scripts/lib/desktop-targets.mjs`), and `apps/desktop/verify-installer.mjs` passes each one on its own OS. Once the owner signs off on `.github/workflows/desktop-installers.yml`, its pull request run builds and checks the .dmg on both Mac runners, the .exe on Windows, and the AppImage and .deb on x64 and arm64 Linux. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
