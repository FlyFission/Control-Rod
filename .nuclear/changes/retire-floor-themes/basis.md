# Basis: Retire the floor themes

**Change slug:** `retire-floor-themes`
**Owner:** Ben Huffer
**Date:** 2026-12-09
**Status:** In progress.

## Mission / need

The fifteen floor themes (the themed station floor and its theme picker) sat behind a build switch that was off, so no user could turn them on. Their worlds already live on as office themes under Advanced. The code, 240 art files and the API's theme picker were dead weight that every change still had to build, test and read past.

## Proposal

1. Delete the themed floor: `apps/web/src/features/floor/` except `LegacyFloor.tsx` and the e2e fixture data, `apps/web/public/floor-themes/`, the demo page `themes.html`, and their tests.
2. Remove the floor-theme copy from `apps/web/vite.config.ts` and `scripts/build-desktop.mjs` (trust surface).
3. Remove the `theme.select` admin command and the `themes` list on `GET /admin` (`spec/api.tsp`, trust surface). `Member.office_theme` stays in the spec so stored members still validate.
4. Keep the art generator the office worlds are drawn from: the catalogue moves to `tools/theme_catalog.json`, `tools/build_theme_art.py` now only redraws `design/overlay-themes/`, and `tools/check_theme_assets.py` keeps only the passive-SVG gate.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
| --- | --- | --- | --- | --- | --- |
| D1 | Delete the old floor themes that sit behind the off switch. | "Yes, delete them" | 2026-12-09, project thread at 11:50 UTC, the option chosen on the decision card "Delete the old office floor themes you asked to archive?" | Delete the switched-off floor themes, their art and build steps, and the API theme picker only they used; git history keeps a copy. | The office worlds under Advanced, which stay. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The floor screen shows only the plain floor; `apps/web/public/floor-themes/`, the themed floor code and the `theme.select` command are gone; the office worlds under Advanced still build and pass `tools/build_office_worlds.py --check`; web, API and tools tests and the release build stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
