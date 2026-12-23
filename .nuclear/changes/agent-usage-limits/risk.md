# Risk: Know when Antigravity or Grok has used up its limit

- R-01: an agent parked by a page or tool that mentions a quota. Only the failed end-of-run line is read, and only its error field; tests cover tool errors and model text.
- R-02: a misread reset that parks an agent for long. A reset more than eight days away, or already past, is dropped.
- R-03: the wording is a guess. No real limit message from either CLI was available. If the real words differ, behavior is as before this change.
- R-04: a loop that spends tokens. One retry per run chain, as for other failures.
- R-05: a claim already waiting at the server could take the retry before the daemon reports the limit. It would hit the limit once more, then stop for the person.
- Trust surfaces: `daemon/internal/runner/` and `spec/` (additive).

## Selected mode

- **Mode:** Standard
- Basis: bounded change under existing policy checks, reversible by revert.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run that Antigravity or Grok ends with a usage limit and a reset time marks that agent used up until then, says so on the card, and queues the run again once. A limit without a reset time gives plain words only. Tool output and model text never mark an agent.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
