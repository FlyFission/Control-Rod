# Ship: Public website on GitHub Pages

Release decision: **approved by the owner.**

## Signature

| Decision | Question asked | Answer (word for word) | When | Where | Recorded by |
|---|---|---|---|---|---|
| approve merge of PR #313 | "Merge PR 313 once CI is green? It adds .github/workflows/pages.yml and edits scripts/ site build and test." | "Yes, merge when green" (Ben, sole maintainer, chosen on a decision card in his own client) | 2026-12-07 14:41 UTC (9:41 AM America/New_York) | Control Rod project thread "Build the Control Rod website" | recorded by the implementing agent |

- Rollback: revert the merge, or turn Pages off under Settings. No data, route or migration change.
- Monitoring after merge: the pages workflow run, and the live site at https://flyfission.github.io/Control-Rod/.
- Limits: screenshots from headless Chromium, not Safari; the Download buttons fall back to the releases page if the release lookup fails during a build.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

The site builds from `site/` with Astro and Starlight, loads nothing from another host, passes the public-claims rules, reads every number it shows from a measured file, and publishes to GitHub Pages from main and on each release. Script tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
