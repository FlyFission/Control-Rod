# Verification: Know when Antigravity or Grok has used up its limit

- E-01: `go test ./internal/runner ./internal/wire` passes but for `TestRunCheckGitDiffNeutralizesTextconvOverridesAndReadsBaseCriteria`, which fails the same way without this change in the same container.
- E-02: `signing-policy` and `claim-protocol` API tests pass (50).
- Not tested: a real limit message from either CLI; a search of the existing daemon logs found none. The samples are hand-written in each stream's shape.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run that Antigravity or Grok ends with a usage limit and a reset time marks that agent used up until then, says so on the card, and queues the run again once. A limit without a reset time gives plain words only. Tool output and model text never mark an agent.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
