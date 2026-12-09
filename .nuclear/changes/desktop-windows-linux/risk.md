# Risk: Windows and Linux installers

- R-01: An installer that does not start reaches users. Mitigated: `verify-installer.mjs` installs or unpacks every installer on its own OS and runs the bundled launcher and daemon before anything is uploaded.
- R-02: Windows users expect agent runs and get none. Native Windows cannot sandbox agents (`scripts/lib/doctor.mjs`). Mitigated: README, `docs/desktop.md` and Setup say agent runs need WSL2.
- R-03: Unsigned Windows installer. SmartScreen warns once; the docs say how to continue. No secret is added.
- R-04: Release write access. Unchanged: only the `attach` job can write, and it never runs on a pull request. No new secret is used.
- R-05: Personal details in the public repository. The .deb maintainer is the GitHub no-reply address.
- Trust surface: `.github/workflows/desktop-installers.yml` (renamed from `desktop-dmg.yml`) and `scripts/` need the sole maintainer's recorded yes, naming this pull request, before merge.

## Selected mode

- **Mode:** Standard
- Basis: build and packaging only. There is no runtime, kernel, policy or spec change, and a revert undoes it.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`node scripts/build-desktop.mjs` builds this OS's installers (`scripts/lib/desktop-targets.mjs`), and `apps/desktop/verify-installer.mjs` passes each one on its own OS. Once the owner signs off on `.github/workflows/desktop-installers.yml`, its pull request run builds and checks the .dmg on both Mac runners, the .exe on Windows, and the AppImage and .deb on x64 and arm64 Linux. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
