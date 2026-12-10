# Plan: Public website on GitHub Pages

1. Replace the hand-written `site/` page with an Astro + Starlight site: landing page, The method, and short docs.
2. Copy the app's own Plant art, fonts, agent marks and screenshots in at build time (`site/prepare-assets.mjs`); read token counts from `packs/nuclear-grade/budgets.json` and the Download links from the newest release.
3. Point `scripts/build-site.mjs` and `scripts/serve-site.mjs` at the new build; rewrite `scripts/test/site.test.mjs` for the built pages.
4. Move the staged `deploy/github-pages.yml` into `.github/workflows/pages.yml`, install only the site's dependencies, and rebuild on each published release.
5. After merge the owner sets Settings, Pages, Source to GitHub Actions once.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The site builds from `site/` with Astro and Starlight, loads nothing from another host, passes the public-claims rules, reads every number it shows from a measured file, and publishes to GitHub Pages from main and on each release. Script tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
