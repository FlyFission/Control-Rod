# Risk: install Control Rod in one line

- R-01: A piped install script is code people run as themselves, and on Ubuntu it calls sudo. Mitigation: the script lives in `scripts/` (a trust surface), installs only files from this repository's GitHub releases, checks each against the release's SHA256SUMS before use, and runs from a `main` function so a partial download runs nothing.
- R-02: The Mac command that runs the app's launcher could point at a moved or deleted app. Mitigation: the command says so and gives the reinstall line.
- R-03: `controlrod update` in an installed app now downloads and runs the installer from the website. Same trust as the first install; the website is built from `main`.
- R-04: A broken installer reaches people. Mitigation: `desktop-installers.yml` runs the script against every built .deb (24.04, 26.04, arm) and .dmg (Apple silicon, Intel) before the release attach.
- Trust surface: `scripts/` and `.github/` need the sole maintainer's recorded yes before merge.

## Selected mode

- **Mode:** Standard
- Basis: adds the code path people use to install, and edits the release workflow.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Following the published directions on a clean Mac, Ubuntu 24.04/26.04 or Windows (Ubuntu on WSL) ends with the app installed and a working `controlrod` command, from one line; CI proves the line against every built .deb and .dmg before a release gets them.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
