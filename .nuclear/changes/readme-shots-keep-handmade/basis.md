# Basis: readme-shots-commit keeps pictures it did not make

**Change slug:** `readme-shots-keep-handmade`
**Owner:** Ben Huffer
**Date:** 2026-12-23
**Status:** Approved by the owner, 2026-12-23, for head `e5910c66`; the changed workflow awaits a fresh yes (see ship.md).

## Mission / need

A pull request that touches `readme-shots.yml` or its spec makes the readme-shots bot run `rm -f docs/assets/readme/app/*.png` and copy in the artifact. `terminal.png` is a hand-made crop (docs/assets/readme/tour.md) that the artifact never holds, so the bot deleted it on #547 twice, and README.md line 99 showed a broken picture until #554 restored it.

## Proposal

Remove the `rm -f docs/assets/readme/app/*.png` line from `.github/workflows/readme-shots-commit.yml` and say in the file's header why. The copy becomes `cp --remove-destination`, because the removed `rm` also kept the job from writing through a symlink the branch committed under a picture's name, and the job refuses a symlinked `docs/assets/readme/app` folder. No other check changes: the artifact is still validated, and the commit still may touch only `docs/assets/readme/app/*.png`.

## Owner decisions (fixed inputs)

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Fix the readme-shots-commit.yml deletion, and open the PR for the owner to sign. | "Yes, fix it. Open the readme-shots-commit.yml PR for me to sign." | 2026-12-23, in the authoring session | Includes this change to the workflow. | The merge, asked separately (see ship.md). |

## Out of scope

Making `terminal.png` reproducible by the spec, and removing a picture the spec stops making (done by hand from now on).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The bot adds and replaces pictures and never deletes one, so a hand-made picture survives any run.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
