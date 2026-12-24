# Plan: package setup and the press floor

1. Give every setup step its inputs (`SetupStep.Inputs`) and skip a step whose inputs, found anywhere in the commit or the checkout outside install folders, are not as committed (`setupInputChanges`). Remove the narrower JavaScript Git-source rule it replaces.
2. In `decideTx`, refuse an unsigned decision on Safety or Material work with hardware-key-required.
3. Tests for each, including the audit's proofs against the real package managers.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

SP-01 and SP-02 are implemented and tested, the runner suite and the whole API suite pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
