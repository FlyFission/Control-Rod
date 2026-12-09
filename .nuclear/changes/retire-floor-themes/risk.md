# Risk: Retire the floor themes

- R-01: Something live still used the deleted code. Mitigated: an import walk from `src/main.tsx` and `src/office-harness.tsx` found no live import once `pages/Floor.tsx` stopped importing the themed floor; every remaining reference was fixed or deleted, and the web typecheck, unit tests and release build pass.
- R-02: The office worlds lose their generator. Mitigated: the drawing code and catalogue stay; `tools/build_office_worlds.py --check` passes and `tools/build_theme_art.py` redraws `design/overlay-themes/` byte for byte.
- R-03: A stored member with an `office_theme` selection stops validating. Mitigated: the field stays in the spec; only the command that set it is removed.
- R-04: The desktop app misses files at run time. Mitigated: the API no longer reads `apps/web/public/floor-themes`, so the build no longer copies it.
- Trust surface: `scripts/build-desktop.mjs` and `spec/api.tsp` (with its generated OpenAPI) need the sole maintainer's recorded yes.

## Selected mode

- **Mode:** Standard
- Basis: deletion of a switched-off feature; a revert restores it.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The floor screen shows only the plain floor; `apps/web/public/floor-themes/`, the themed floor code and the `theme.select` command are gone; the office worlds under Advanced still build and pass `tools/build_office_worlds.py --check`; web, API and tools tests and the release build stay green.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
