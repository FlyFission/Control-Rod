# Basis: Public website on GitHub Pages

On 2026-12-07 the owner asked for an excellent public website for Control Rod, with the nuclear-grade context engineering method as a section of the same site, and chose to start on the free github.io address rather than a custom domain.

The earlier `site/` page was a single dense page that predated the calm, ADHD-friendly writing rules and the desktop `.dmg`, and its Pages workflow was never enabled. Astro with Starlight was chosen for the rebuild: a static site generator with docs, search (Pagefind) and sidebar built in, MIT licensed, widely used for open-source project docs.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The site builds from `site/` with Astro and Starlight, loads nothing from another host, passes the public-claims rules, reads every number it shows from a measured file, and publishes to GitHub Pages from main and on each release. Script tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
