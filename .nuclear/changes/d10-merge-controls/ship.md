# Ship for D-10 merge controls

## Release decision

**Hold.** No settings applied. D-10 records direction only. No protected paths changed and no maintainer signature is recorded. Independent review must cover this revision, both deltas, repository-wide impact and recovery. Separate authority is required before applying anything. Issue linkage, green CI on the actual candidate, required review and resolved threads remain merge gates. Earlier CI cannot accept a local follow-up. Apply the [retargeting check](verification.md#retargeted-stacks) before merging a stack. No merge or release is authorized.

## Verification after application

Repeat the [full comparison](verification.md#repeat-the-comparison) against C. Check the exact app and contexts, strict updates off, unchanged reviews, thread resolution, bypasses, selector and protections, and squash as the sole eligible method across bases. Inspect current stacks, bots and docs changes.

Require the effective rule and check-specific GitHub evidence for a current main target showing a failed or absent required context blocks CI eligibility and a passing set satisfies that requirement. Use naturally occurring results on eligible non-draft work. Draft state, aggregate blockage and green jobs alone prove no such thing. Until both cases are evidenced, record enforcement as unverified and refer the decision to retain or reverse the configuration to the owner. A decision to retain it does not establish enforcement. Other merge gates still apply.

## Rollback and monitoring

**Freeze on uncertainty.** On failure, timeout, conflict or unexpected results, stop all writes. Save the request, response or error and full before and after reads. Establish settlement and attribution. A settled unchanged state needs no undo. For partial, mixed, delayed or ambiguous results, require administrator reconciliation. Never retry blindly or continue on incomplete evidence. This applies to recovery attempts too.

**Normal undo.** Apply the [forward guards](plan.md#before-each-forward-step-or-normal-undo) before each authorized inverse. Match the expected controls and verified readback after reassessing activity. From C, PATCH only the two flags to their saved pre-PATCH values. Verify and save B. From B, including when only the first step succeeded, confirm the original B checkpoint, remove only the attributed check rule from fresh writable fields and verify A. Save full readbacks after each step. After any recovery, recheck open work without triggering CI and monitor flags, rules, workflow identity, targets and missing checks.

## Incident recovery

A known change can make normal undo unsafe. This proposal grants no authority to act. No bypass or improvised repair.

1. Administrators must reconcile the changed state with the operation history and verified readbacks. Establish exactly which D-10 changes remain, their effects and all unrelated live controls. Require complete visibility, adequate access and exclusive coordination with no concurrent writers. Assess method availability, restrictions and check effects on every branch before and after the proposed repair.
2. Have an independent reviewer check the observed state, attribution, exact minimal delta, expected result and risks. Then obtain separate owner approval for that precise repair against that state. Immediately before writing, repeat and save the [full reads](verification.md#repeat-the-comparison). Match the approved incident state and the affected fields to their verified D-10 values. Stop on any new control change, conflict, uncertain attribution or insufficient evidence. Reconcile and review again before any changed repair.
3. Proceed only if the current API can express the approved operation and preserve every unrelated live control and branch restriction. Save the request, response and fresh full readbacks. Verify settlement, attribution, the exact delta and effective results across branches, then stop. Apply the freeze rule on any discrepancy. Another operation needs its own review and approval.

- **Lost merge method.** If a new merge-only restriction leaves a branch without any method at C, PATCH only the two D-10 flags to their exact saved pre-PATCH values. Verify restored viability under that restriction and the approved impact of widening methods elsewhere. Squash need not be available everywhere. Leave CI and the restriction intact.
- **Unusable checks.** A verified workflow rename or permission change can justify removing the added requirement even if workflow equivalence has been lost. Identify exactly one unchanged D-10 rule by repository, ruleset ID, source and full parameters against the verified addition. PUT the current writable fields minus only that rule. Never replay a saved ruleset or change repository flags. Verify removal in stored and effective rules and preservation of every other live parameter. Hold merges without fresh CI.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Apply the separate review, implementation and release gates in [ship](ship.md).

## Source-lineage note

Local configuration record under [collaboration rules](../../../docs/collaboration.md). [Workflow source map](https://github.com/FlyFission/nuclear-grade-context-engineering/blob/8122269a5b55e5694c8f998ad17955e7ce45798a/docs/00-standards-foundation/source-map.md).
