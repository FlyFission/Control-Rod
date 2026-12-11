# Trace: install Control Rod in one line

| Need | Code | Test |
| --- | --- | --- |
| One line installs on Mac and Ubuntu/WSL and ends with `controlrod` | `scripts/install.sh` | `scripts/test/install.test.mjs`; `desktop-installers.yml` (`installed-linux`, Mac build step) |
| A release still being built, a pre-release or a bad download never installs | `scripts/install.sh` | `scripts/test/install.test.mjs` |
| `controlrod update` works in an installed app | `scripts/cr.mjs` (`packagedUpdate`) | live run, verification.md |
| The website serves the script | `site/prepare-assets.mjs` | `scripts/test/install.test.mjs` |
| `pnpm cr link` can take over the Mac command | `scripts/lib/link.mjs` | `scripts/test/install.test.mjs` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Following the published directions on a clean Mac, Ubuntu 24.04/26.04 or Windows (Ubuntu on WSL) ends with the app installed and a working `controlrod` command, from one line; CI proves the line against every built .deb and .dmg before a release gets them.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
