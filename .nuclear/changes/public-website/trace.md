# Trace: Public website on GitHub Pages

| Need | Code | Test |
| --- | --- | --- |
| Nothing loads from another host | `site/prepare-assets.mjs`, `site/src/styles/fonts.css` | `scripts/test/site.test.mjs` "no page or stylesheet loads..." |
| Wording passes the public-claims rules | `site/src/pages/*.astro`, `site/src/content/docs/docs/*.md` | same file, "site wording and the quickstart doc..." |
| Numbers come from measured files | `site/prepare-assets.mjs` facts.json, `site/src/pages/method.astro` | same file, "the method page shows token counts..." |
| Every internal link and image is built | `site/astro.config.mjs` base | same file, "every link and image inside the site resolves..." |
| Publishes on main and on release only | `.github/workflows/pages.yml` | `tools/check_workflow_timeouts.py` |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The site builds from `site/` with Astro and Starlight, loads nothing from another host, passes the public-claims rules, reads every number it shows from a measured file, and publishes to GitHub Pages from main and on each release. Script tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
