# Plan for D-10 merge controls

Proposed REST changes relative to `/repos/FlyFission/Control-Rod`. No writes before independent review of this record and both changes.

1. Refresh repository settings, parent and repository rulesets, effective main rules, classic protection, Actions permissions, workflow jobs, open bases and head results. Compare to [verification](verification.md). Save fresh before images. Stop and reassess drift.
2. PUT `/rulesets/25645703` with only current writable `name`, `target`, `enforcement`, `conditions`, `bypass_actors` and `rules`. Append one rule of type `required_status_checks`. Set its parameters to `strict_required_status_checks_policy: false` and `required_status_checks` containing one object with `integration_id: 15368` and bare `context` for each of `typescript`, `api`, `web-e2e`, `rust`, `go`, `kernel-wasm`, `product`, `gates`, `python`, `licenses`, `change-records`, `sbom`.
3. Verify the sole addition in stored and effective rules. Recheck settings for drift. PATCH the repository with only `{"allow_merge_commit":false,"allow_rebase_merge":false}`. Squash is enabled. Keep the rule's method list unchanged. Verify the effective intersection and all [ship checks](ship.md).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Independent review of this revision and the settings, green CI, resolved threads and verified live results as specified in [ship](ship.md).

## Source-lineage note

Local configuration record under [collaboration rules](../../../docs/collaboration.md). [Workflow source map](https://github.com/FlyFission/nuclear-grade-context-engineering/blob/8122269a5b55e5694c8f998ad17955e7ce45798a/docs/00-standards-foundation/source-map.md).
