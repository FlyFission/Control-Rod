# Trace: Control Rod on Ubuntu

| Need | Code | Test |
| --- | --- | --- |
| Nested sandboxes work on Ubuntu 26.04 under the app profile | planned: `daemon/internal/runner/` | planned |
| Installed .deb proven before release | planned: `.github/workflows/desktop-installers.yml` | planned |
| Measurement | `.github/workflows/ubuntu-userns-probe.yml` (temporary) | its pull request run |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

On stock Ubuntu 24.04 and 26.04 with the user-namespace restriction on, the installed .deb runs a sandboxed author and checker with no manual system step, proven by a CI job that gates the release attach; the website offers the Ubuntu and Windows downloads.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
