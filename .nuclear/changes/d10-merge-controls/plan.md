# Plan for D-10 merge controls

This is a proposal. Follow the [hold and recovery rules](ship.md). Paths below are relative to `/repos/FlyFission/Control-Rod`. The [GitHub REST schema](https://github.com/github/rest-api-description/blob/f6e4f83cce295bae027f1e53bb6d36c97c945f5e/descriptions/api.github.com/api.github.com.json) describes request fields. It does not establish access, atomic updates, server defaults or acceptance of a particular payload.

## Before each forward step or normal undo

If a known change prevents normal undo, stop here. Only [separately authorized incident recovery](ship.md#incident-recovery) can address that changed state.

1. Require independent review of the exact record and proposed deltas, separate authority for the operation and coordination with other administrators to exclude competing edits. If exclusive coordination or a complete view of applicable controls is unavailable, stop. GET followed by PUT or PATCH can race.
2. Repeat the [full comparison](verification.md#repeat-the-comparison) immediately before each write. Save a private before image. Match the reviewed controls at A for the first write. For subsequent writes match both the expected controls and the last verified readback. Separate [activity from controls](verification.md#repeat-the-comparison) throughout. Require `main` as default, `allow_squash_merge: true` and squash allowed by every applicable rule on every branch, including branches without open work. Check inherited, effective and classic restrictions. Stop on incomplete visibility, concurrent edits, control drift or uncertain squash eligibility.
3. Verify the current API contract can preserve all fields. Build from fresh values, retaining every unrelated parameter. Archive each response privately. After each attempt repeat all reads, save the result and compare the entire control state to the expected delta. A response alone never advances the plan. Follow [recovery](ship.md#rollback-and-monitoring) on any ambiguity.

## Expected stages

- **A** is the fresh before image with controls matching the [baseline](evidence/baseline.json). Preserve deletion and non-fast-forward protection, every review parameter including `require_extra_approval_for_unattributed_changes: true`, selector, enforcement, empty bypass list and original allowed methods.
- **A to B**. PUT `/rulesets/25645703` with the current `name`, `target`, `enforcement`, `conditions`, `bypass_actors` and complete `rules`. Omit response metadata. Append just one rule of type `required_status_checks`. Its proposed parameters are `strict_required_status_checks_policy: false`, `do_not_enforce_on_create: false` and `required_status_checks`, one object per bare `context` with `integration_id: 15368`. Use `typescript`, `api`, `web-e2e`, `rust`, `go`, `kernel-wasm`, `product`, `gates`, `python`, `licenses`, `change-records`, `sbom`. The optional creation flag would exempt creation if true. The pinned schema gives no default. Propose false explicitly so there is no exemption. Review the risk of blocking default branch recreation without checks before authorizing this choice.
- **B checkpoint**. Verify that exact addition in both stored and effective main rules, with unchanged repository flags and no other control changes. Record server metadata separately. Require the documented creation behavior and strict setting in readback. Stop on unknown defaults, omitted values without documented equivalence or unexplained normalization. Save this verified B before considering the second operation.
- **B to C**. Repeat every precondition against B, including the new check rule. PATCH only the repository root with `{"allow_merge_commit":false,"allow_rebase_merge":false}`. Leave squash enabled. Schema defaults for repository flags are not saved values or evidence of PATCH behavior. Verify C differs from B only in those flags. Confirm squash is the sole common method for each base. Complete the [live checks](ship.md#verification-after-application).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Apply the separate review, implementation and release gates in [ship](ship.md).

## Source-lineage note

Local configuration record under [collaboration rules](../../../docs/collaboration.md). [Workflow source map](https://github.com/FlyFission/nuclear-grade-context-engineering/blob/8122269a5b55e5694c8f998ad17955e7ce45798a/docs/00-standards-foundation/source-map.md).
