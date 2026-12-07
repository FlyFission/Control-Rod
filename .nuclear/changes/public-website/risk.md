# Risk: Public website on GitHub Pages

- Trust surfaces: `.github/workflows/pages.yml` (new workflow), `scripts/build-site.mjs`, `scripts/serve-site.mjs`, `scripts/test/site.test.mjs` (CODEOWNERS). Needs the owner's recorded yes.
- What the new workflow can do: build `site/` with a read-only token, then publish `site/dist` to GitHub Pages (`pages: write`, `id-token: write` on the deploy job only). It cannot push, merge, or touch releases. It runs on pushes to main that change the site and on published releases; no schedule.
- Not changed: how work is approved, signed or trusted inside Control Rod. The site only describes it.
- Third-party code: Astro and Starlight (MIT), dev dependencies of the private `site` package, so not shipped in the app.

## Selected mode

- **Mode:** Standard
- Basis: reversible by revert or by turning Pages off; no data, route or migration change.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The site builds from `site/` with Astro and Starlight, loads nothing from another host, passes the public-claims rules, reads every number it shows from a measured file, and publishes to GitHub Pages from main and on each release. Script tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
