# Basis: Windows and Linux installers

**Change slug:** `desktop-windows-linux`
**Owner:** Ben Huffer
**Date:** 2026-12-08
**Status:** In progress.

## Mission / need

The desktop app ships only as a macOS .dmg (`desktop-dmg-release`). People on Windows and Linux have to build the workspace from source. Installers for both widen who can try Control Rod with one download.

## Proposal

1. `scripts/build-desktop.mjs` builds the installers of the OS it runs on (`scripts/lib/desktop-targets.mjs`): .dmg on macOS, NSIS .exe on Windows, AppImage and .deb on Linux. It starts pnpm through the shell on Windows, where pnpm is a .cmd script.
2. `apps/desktop/electron-builder.config.mjs`: a per-user NSIS installer for x64 that keeps `~/.controlrod` on uninstall; AppImage and .deb for the build machine's architecture, the .deb recommending bubblewrap and socat. `apps/desktop/package.json` gains the homepage, author and desktop name the .deb needs, using the GitHub no-reply address.
3. `apps/desktop/verify-dmg.mjs` becomes `apps/desktop/verify-installer.mjs`: the same checks for the .exe (installed silently into a scratch folder, then uninstalled), the AppImage (`--appimage-extract`) and the .deb (`dpkg-deb -x`).
4. `.github/workflows/desktop-dmg.yml` becomes `.github/workflows/desktop-installers.yml` (trust surface, owner sign-off first) with Windows, Linux x64 and Linux arm64 runners. Releases get every installer and one `SHA256SUMS`. There is no schedule.
5. README and `docs/desktop.md` say how to install on each OS, including that native Windows opens the workspace while agent runs need WSL2.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
| --- | --- | --- | --- | --- | --- |
| D1 | Carry out the coordinator's pipeline items, Windows and Linux installers among them, without waiting for him. | "Execute all of these, especially any that dont need my permission, I am going to bed" | 2026-12-08, project chat at 03:31 UTC | Build the installers and open the pull request; the trust-surface workflow waits for his recorded yes before merge. | Merging; Windows code signing (paid); auto-update (separate change). |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

`node scripts/build-desktop.mjs` builds this OS's installers (`scripts/lib/desktop-targets.mjs`), and `apps/desktop/verify-installer.mjs` passes each one on its own OS. Once the owner signs off on `.github/workflows/desktop-installers.yml`, its pull request run builds and checks the .dmg on both Mac runners, the .exe on Windows, and the AppImage and .deb on x64 and arm64 Linux. Existing workspace tests and repo gates stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
