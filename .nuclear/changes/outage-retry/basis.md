# Basis: Wait and try again after a service outage; whole token counts

**Change slug:** `outage-retry`
**Owner:** Ben Huffer
**Date:** 2026-12-23
**Status:** Built, for owner review.

## Mission / need

When an agent's vendor has a bad few minutes, a card stops and waits for the person. An agent that exits with an error gets one immediate second try, usually into the same outage. An agent that reports the failure itself and exits cleanly gets none. Waiting a little usually fixes it.

Found with it: Claude's runs under-reported their input. Claude Code reports input read from the cache and written to it beside its fresh input, and Control Rod kept the first apart and dropped the second. Codex counts cached input inside its input. So token totals and token budgets, which add input and output, ran far lower for Claude than for Codex on the same work.

The idea of a few spaced tries comes from a public study of n8n's Werk (Apache-2.0); ideas only, no code taken.

## Proposal

1. `spec/work.tsp`: `service-outage` in `FailureKind` and in the run's `waiting_cause`; optional `retry_after` on the run. Additive. Generated files regenerated.
2. Daemon: a run is a `service-outage` only when the agent CLI's own failed report names a server error (5xx) or an overload. A stderr line or the model's text never makes one. Usage limits, sign-in problems, timeouts and stops keep their own kinds.
3. API: `retryFailedRun` queues the run again and holds it until 1, 5, then 15 minutes have passed: three tries in a row, then it stops for the person. The existing rules stay: a signing policy that lets the step run on its own, the same revision, no stop requested, and for an author the daemon's account of its processes.
4. The card says the agent's service had a problem and when it tries again. The Inbox lists it as waiting on the service, not on the person.
5. Daemon: input tokens are all the input the model read, for Claude, OpenCode and OMP. Cached tokens stay a separate count of the part read from the cache.
6. Product defaults (the three waits) chosen by Claude under the owner's standing rule to make product-default calls.

## Out of scope

Switching to another agent during an outage. Grok and Antigravity token counts: it is not settled whether their input already includes the cached part, so they are recorded as reported. `kernel/`, `policies/`, `.github/`, ADRs untouched.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run that the agent's vendor cut short with a server error or an overload is queued again on its own after 1, 5 and then 15 minutes, for authors and checks alike, and then stops for the person. No daemon is handed the run before its time. Every other failure behaves as before. A run's input tokens include the cached input for Claude, OpenCode and OMP, as they already do for Codex. API, Go and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
