# Plan: install Control Rod in one line

1. `scripts/install.sh` (POSIX sh; patterns from the uv, rustup and Homebrew installers, no code copied), served at `https://flyfission.github.io/Control-Rod/install.sh` (copied by `site/prepare-assets.mjs`).
   - Picks the newest release that carries this machine's installer, so a release still being built never breaks it; skips pre-releases unless named with `CONTROLROD_VERSION`.
   - Checks the file against the release's SHA256SUMS; refuses without one.
   - Ubuntu/Debian and WSL: `apt-get install` of the .deb (one password), retrying after `apt-get update`; adds `wslu` in WSL. The .deb already ships `/usr/bin/controlrod`.
   - Mac: app to /Applications (else ~/Applications) with no quarantine flag, so no Open Anyway; writes `~/.local/bin/controlrod` running the app's launcher (as the .deb's command does) and adds that folder to PATH once, like `pnpm cr link`. Never replaces a `controlrod` someone else wrote.
   - Ends by running `controlrod --version`; says "up to date" when nothing changed.
2. `controlrod update` in an installed app reruns the installer (stop, install, start again if it was running); `--check` compares versions.
3. `pnpm cr link` may replace the installer's Mac command (`scripts/lib/link.mjs`).
4. CI: `installed-linux` installs through the script instead of a bare `apt-get`, and runs it twice; the Mac build installs its .dmg through the script and runs the command with Go off PATH.
5. Docs: README "Install" (pick your system, one line), site download page and the three guides, Updating page, quickstart-check.
6. Release v0.3.0 so Ubuntu and Windows have files: needs the owner (releases cannot be created from this session).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Following the published directions on a clean Mac, Ubuntu 24.04/26.04 or Windows (Ubuntu on WSL) ends with the app installed and a working `controlrod` command, from one line; CI proves the line against every built .deb and .dmg before a release gets them.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
