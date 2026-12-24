# Basis: Know when Antigravity or Grok has used up its limit

**Change slug:** `agent-usage-limits`
**Owner:** Ben Huffer
**Date:** 2026-12-23
**Status:** Built, for owner review.

## Mission / need

Claude and Codex report their usage windows, so a card waits for the reset or goes to a free agent. Antigravity and Grok report a limit only as words in the failed result that ends a run. Control Rod did not read that result, so the card stopped with no reason and other cards kept going to the used-up agent.

The idea comes from claudexor (MIT); ideas only, no code taken.

## Proposal

1. Daemon: read the reason from Antigravity's failed result line and the Grok bridge's failed result line, as already done for Claude and Codex.
2. When that reason is a usage limit and states when it resets (a span, or a full date and time), record a used-up window until then. The existing rules hold cards for it or pick a free agent.
3. `spec/work.tsp`: `usage-limit` in `FailureKind`. Additive. It is needed because Antigravity exits cleanly after a failed turn, which left the run with no kind and so no second try. Generated files regenerated.
4. API: an author run with that kind is queued again once, under the existing retry rules. The claim then holds it until the reset.
5. A daemon reading newer than CodexBar's wins for these two agents, as it does for Claude and Codex.

## Out of scope

Guessing a reset time, switching accounts, reading vendor tokens, OpenCode.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run that Antigravity or Grok ends with a usage limit and a reset time marks that agent used up until then, says so on the card, and queues the run again once. A limit without a reset time gives plain words only. Tool output and model text never mark an agent.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
