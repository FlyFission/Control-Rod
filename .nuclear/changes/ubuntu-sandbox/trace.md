# Trace: Control Rod on Ubuntu

| Need | Code | Test |
| --- | --- | --- |
| Nested sandboxes work on Ubuntu 26.04 under the app profile | `daemon/internal/runner/checker_bwrap_linux.go`, `checker_mount_linux.go` | `checker_bwrap_linux_test.go`; `installed-linux` job |
| The .deb brings the sandbox tools | `apps/desktop/electron-builder.config.mjs` (`deb.depends`) | `apps/desktop/test/packaging.test.ts`; `installed-linux` (`dpkg-deb -f`) |
| Installed .deb proven before release | `.github/workflows/desktop-installers.yml` (`installed-linux`, `attach` needs it) | the job's own run on this pull request |
| Releases publish from a draft, no replaced installers | `.github/workflows/desktop-installers.yml` (`resolve`, `attach`) | first release run (v0.3.0) |
| Website and guides list Mac, Ubuntu, Windows | `site/`, `apps/desktop/test/release-assets.test.ts` | `scripts/test/site.test.mjs`, `release-assets.test.ts` |
| Measurement | `ubuntu-userns-probe` workflow (removed after use) | its pull request runs on #421 |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On stock Ubuntu 24.04 and 26.04 with the user-namespace restriction on, the installed .deb runs a sandboxed author and checker with no manual system step, proven by a CI job that gates the release attach; the website offers the Ubuntu and Windows downloads.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
