# Basis for D-10 merge controls

**Date:** 2026-12-31

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | D-10, enforce both merge rules | "Turn on both" | 2026-12-31, Conductor Chief Engineer chat, D-10 at 2026-12-31T01:33:12.119Z UTC | The selected option specified "Green CI required on main, and squash merges only." | Implementation details, permission to apply, protected file signature, merge or release. |
| D2 | Proposal to use the existing default branch ruleset for CI and repository flags for merge methods. | none: authoring agent's choice, open to the owner | 2026-12-31, Codex preparation of this record | All bases, including stacks, lose merge commits and rebase. CI follows the default branch while it is main. | No additional ruleset or method restriction inside the rule. |
| D3 | Proposal to bind the twelve unfiltered ci jobs to the observed Actions app, keep strict updates off, request no creation exception and preserve the existing review policy. | none: authoring agent's choice, open to the owner | 2026-12-31, Codex preparation of this record | See [plan](plan.md) for the proposed contexts and [baseline](evidence/baseline.json) for existing controls. | No change to workflows, bypass rights or approval counts. |

Ben selected "Turn on both" for D-10. The Chief Engineer coordinator running Codex read the stored answer through Conductor and supplied the decision text to the Codex agent writing this record. The author had no direct access to the stored decision. There was no later human confirmation. The question was "Should GitHub enforce Control Rod's merge rules?" The other choices were "Only require green CI" and "Leave it as it is".

## Scope

[AGENTS.md](../../../AGENTS.md) rule 1 applies because merge eligibility changes. This change adds only the record. The [API split](../ci-api-job/basis.md) left required checks undecided.

The proposal adopts the twelve checks and squash recommendation in [Branch protection](../../../docs/collaboration.md#branch-protection). It preserves required pull requests, thread resolution and an empty bypass list. It leaves the recommendations for an approving review, Code Owner review and up-to-date branches unimplemented. The [existing draft](https://github.com/FlyFission/Control-Rod/pull/642) discloses AI authorship. Its assigned branch remains in use. No closing issue was linked at the read-only check. Issue linkage and independent review remain open.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

Apply the separate review, implementation and release gates in [ship](ship.md).

## Source-lineage note

Local configuration record under [collaboration rules](../../../docs/collaboration.md). [Workflow source map](https://github.com/FlyFission/nuclear-grade-context-engineering/blob/8122269a5b55e5694c8f998ad17955e7ce45798a/docs/00-standards-foundation/source-map.md).
