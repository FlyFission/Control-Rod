# Trace: Retire the floor themes

| Need | Code | Test |
| --- | --- | --- |
| The floor screen shows the plain floor | `apps/web/src/pages/Floor.tsx` | `apps/web/e2e/legacy-floor.spec.ts` |
| Release builds carry no draft pages or art | `apps/web/vite.config.ts` | `apps/web/e2e/build-isolation.spec.ts`, `apps/web/e2e/release-distribution.spec.ts` |
| Office worlds still drawn from the same art | `tools/theme_catalog.json`, `tools/build_theme_art.py`, `tools/build_office_worlds.py` | `tools/test_build_office_worlds.py`, `tools/test_check_theme_assets.py` |
| No theme picker in the API | `services/api/src/admin.ts`, `services/api/src/app.ts`, `spec/api.tsp` | `services/api/test/admin.test.ts`, `services/api/test/refusals.test.ts` |
| Desktop build copies only what the app reads | `scripts/build-desktop.mjs` | `node --check`; the desktop-dmg pull request run |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The floor screen shows only the plain floor; `apps/web/public/floor-themes/`, the themed floor code and the `theme.select` command are gone; the office worlds under Advanced still build and pass `tools/build_office_worlds.py --check`; web, API and tools tests and the release build stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
