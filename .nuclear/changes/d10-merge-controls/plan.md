# Plan for D-10 merge controls

This is a proposal. Follow the [hold and recovery rules](ship.md). Paths below are relative to `/repos/FlyFission/Control-Rod`. The [GitHub REST schema](https://github.com/github/rest-api-description/blob/f6e4f83cce295bae027f1e53bb6d36c97c945f5e/descriptions/api.github.com/api.github.com.json) describes request fields. It does not establish access, atomic updates, server defaults or acceptance of a particular payload.

## Before every operation, including undo

1. Require independent review of the exact record and proposed deltas, separate authority for the operation and coordination with other administrators to exclude competing edits. If exclusive coordination or a complete view of applicable controls is unavailable, stop. GET followed by PUT or PATCH can race.
2. Repeat the [full comparison](verification.md#repeat-the-comparison) immediately before each write. Save a private before image. Match the reviewed baseline for the first write, then the last saved and verified readback for each subsequent write. Compare against the expected stage as well. Require `main` as default, `allow_squash_merge: true` and squash allowed by every applicable rule on every affected base. Check parent and branch restrictions too. Stop on missing fields, conflict, drift, new restrictions or uncertain squash eligibility. Reconcile changes in open work before proceeding.
3. Verify the current API contract can preserve all fields. Build from fresh values, retaining every unrelated parameter. Archive each response privately. After each attempt repeat all reads, save the result and compare the entire control state to the expected delta. A response alone never advances the plan. Follow [recovery](ship.md#rollback-and-monitoring) on any ambiguity.

## Expected stages

- **A** is the verified before image, matching [baseline](evidence/baseline.json).
- **A to B**. PUT `/rulesets/25645703` with the current `name`, `target`, `enforcement`, `conditions`, `bypass_actors` and complete `rules`. Omit response metadata. Append just one rule of type `required_status_checks`. Its parameters are `strict_required_status_checks_policy: false` and `required_status_checks`, one object per bare `context` with `integration_id: 15368`. Use `typescript`, `api`, `web-e2e`, `rust`, `go`, `kernel-wasm`, `product`, `gates`, `python`, `licenses`, `change-records`, `sbom`. Preserve the original allowed methods.
- **B checkpoint**. Verify that exact addition in both stored and effective main rules, with unchanged repository flags and no other control changes. Record server metadata separately. Stop on unexplained normalization. Save this verified B before considering the second operation.
- **B to C**. Repeat every precondition against B, including the new check rule. PATCH only the repository root with `{"allow_merge_commit":false,"allow_rebase_merge":false}`. Verify C differs from B only in those flags. Confirm squash is the sole common method for each base. Complete the [live checks](ship.md#verification-after-application).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Apply the separate review, implementation and release gates in [ship](ship.md).

## Source-lineage note

Local configuration record under [collaboration rules](../../../docs/collaboration.md). [Workflow source map](https://github.com/FlyFission/nuclear-grade-context-engineering/blob/8122269a5b55e5694c8f998ad17955e7ce45798a/docs/00-standards-foundation/source-map.md).
