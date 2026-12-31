# Basis for D-10 merge controls

**Date:** 2026-12-31

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | D-10 | "Turn on both" | 2026-12-31, D-10 decision at 2026-12-31T01:33:12.119Z as relayed in the task | Require green CI on main and allow only squash merges repository wide. | Protected file signature, strict updates, review policy changes, bypasses, merge or release. |

## Scope

AGENTS.md rule 1 applies because merge eligibility changes. This draft adds only the record. The proposed configuration follows the check list in [Branch protection](../../../docs/collaboration.md#branch-protection) and [ci.yml](../../../.github/workflows/ci.yml) at `4f3cb0d953510555c339bac0a7b38158eeb1429d`. The [API split](../ci-api-job/basis.md) left required checks undecided. Reassess if the default branch, checks, app or rules change.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Independent review of this revision and the settings, green CI, resolved threads and verified live results as specified in [ship](ship.md).

## Source-lineage note

Local configuration record under [collaboration rules](../../../docs/collaboration.md). [Workflow source map](https://github.com/FlyFission/nuclear-grade-context-engineering/blob/8122269a5b55e5694c8f998ad17955e7ce45798a/docs/00-standards-foundation/source-map.md).
