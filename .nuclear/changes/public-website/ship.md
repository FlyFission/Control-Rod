# Ship: Public website on GitHub Pages

Release decision: **waiting on the owner's yes.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
|---|---|---|---|---|---|
| deferred | deferred: asked in the project thread once the pull request is open | deferred | deferred | deferred | recorded by the implementing agent |

- Rollback: revert the merge, or turn Pages off under Settings. No data, route or migration change.
- Monitoring after merge: the pages workflow run, and the live site at https://flyfission.github.io/Control-Rod/.
- Limits: screenshots from headless Chromium, not Safari; the Download buttons fall back to the releases page if the release lookup fails during a build.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The site builds from `site/` with Astro and Starlight, loads nothing from another host, passes the public-claims rules, reads every number it shows from a measured file, and publishes to GitHub Pages from main and on each release. Script tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
