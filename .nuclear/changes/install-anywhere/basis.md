# Basis: install Control Rod in one line

**Change slug:** `install-anywhere`
**Owner:** Ben Huffer
**Date:** 2026-12-11
**Status:** Built; waiting on the owner's yes to merge.

## Mission / need

The owner typed `controlrod update` in Ubuntu on WSL and got "command not found". Walking every published route on clean Ubuntu 24.04 containers showed: the Ubuntu and Windows guides' one-step install fails with a curl URL error, because the newest release (v0.2.0) carries only the Mac files; the Mac `.dmg` gives no `controlrod` command at all and needs Open Anyway; `controlrod update` in an installed app says "not a git clone" and suggests cloning; the README's 30-second checker build writes the same path `pnpm cr link` uses. The from-source route works.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
| --- | --- | --- | --- | --- | --- |
| D1 | Installing must work from the published directions. | "We need to make this intuitive for users. Like, if they install it or follow directions on our repo, it should work.  Does it?" | 2026-12-11, project chat at 19:01 UTC | Walk every route on a clean machine; fix what breaks; prove it in CI. | Apple signing (owner: only where it adds real value). |
| D2 | Several clear ways to install. | "It needs to be extremely clear and easy to install our product in a variety of ways." | 2026-12-11, project thread at 19:01 UTC | One line per system plus downloads and from source; guides rewritten around it. | Native Windows agents. |
| D3 | Merge on green. | "Yes, merge when green" | 2026-12-12, decision card in the project thread at 01:16 UTC | Covers PR #478 and its trust surfaces. | Publishing a release. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Following the published directions on a clean Mac, Ubuntu 24.04/26.04 or Windows (Ubuntu on WSL) ends with the app installed and a working `controlrod` command, from one line; CI proves the line against every built .deb and .dmg before a release gets them.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
