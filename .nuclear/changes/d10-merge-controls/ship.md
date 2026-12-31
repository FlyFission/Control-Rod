# Ship for D-10 merge controls

## Release decision

**Hold.** No settings applied. D-10 records direction only. No protected paths changed and no maintainer signature is recorded. Independent review must cover this revision, both deltas, repository-wide impact and recovery. Separate authority is required before applying anything. Issue linkage, green CI on the actual candidate, required review and resolved threads remain merge gates. Earlier CI cannot accept a local follow-up. No merge or release is authorized.

## Verification after application

Repeat the [full comparison](verification.md#repeat-the-comparison) against C. Check the exact app and contexts, strict updates off, unchanged reviews, thread resolution, bypasses, selector and protections, and squash as the sole eligible method across bases. Inspect current stacks, bots and docs changes.

Require the effective rule and check-specific GitHub evidence for a current main target showing a failed or absent required context blocks CI eligibility and a passing set satisfies that requirement. Use naturally occurring results on eligible non-draft work. Draft state, aggregate blockage and green jobs alone prove no such thing. Until both cases are evidenced, record enforcement as unverified and refer the decision to retain or reverse the configuration to the owner. A decision to retain it does not establish enforcement. Other merge gates still apply.

## Rollback and monitoring

1. On failure, conflict, timeout or unexpected response, freeze further writes. Retain the before image, request, response or error, and fresh full reads. Establish whether the request settled. Compare stable control values with the saved before and intended after states. Never infer success from a response or failure from a timeout.
2. Unchanged and confirmed settled means no undo for that operation. For an exact, attributable after state, save and verify it before considering recovery. If only the first operation succeeded, undo only that operation. A partial flag change, mixed rules, conflicting writer, uncertain attribution, delayed propagation or unavailable readback requires administrator reconciliation. Do not retry, advance or restore a stale snapshot. Review any narrower repair against the observed state first.
3. For authorized reversal, apply [every precondition](plan.md#before-every-operation-including-undo) before each inverse. Start at the latest verified readback. From C, PATCH only the two changed flags with their exact saved pre-PATCH values. Verify and save the restored B, including unchanged check rules and creation behavior. From B, compare fresh state again with the verified B and the original forward checkpoint. PUT the saved pre-PUT writable fields only if the sole rules delta is the added check rule. Verify A. Compare control values exactly. Refresh and reassess changed pull requests, branch tips and timestamps. Once reconciled, activity alone does not block authorized reversal, even if a check is pending or failing. Require unchanged workflow content and identity, permissions, protections and squash eligibility on every current base. Stop on competing edits, unexplained control changes or uncertain attribution. Handle failed or ambiguous inverses by the same freeze and reconciliation procedure.
4. Repeat all reads after recovery and inspect open work without triggering checks. Monitor changes in repository flags, rules, workflow identity, branch targets and missing results. Escalate any discrepancy before relying on the configuration.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Apply the separate review, implementation and release gates in [ship](ship.md).

## Source-lineage note

Local configuration record under [collaboration rules](../../../docs/collaboration.md). [Workflow source map](https://github.com/FlyFission/nuclear-grade-context-engineering/blob/8122269a5b55e5694c8f998ad17955e7ce45798a/docs/00-standards-foundation/source-map.md).
