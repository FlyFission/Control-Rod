# Risk: Wait and try again after a service outage; whole token counts

- R-01: a loop that spends tokens. Three tries at most in a row, counted along the run chain in the database, then the card stops for the person.
- R-02: a second run beside a live first one. An author runs again only when the daemon accounted for its processes, the same rule as change record `failure-kinds`. A check works read-only in its sandbox.
- R-03: an agent steering its own retry. The kind comes from the CLI's own failed end report, never from the model's text or stderr. An agent that forged such a report would gain three more tries of the same card, under the same policy, and nothing else.
- R-04: a held run that is never released. The hold is checked against the clock at each claim, and the claim clears it. A SCRAM is checked first and still stops everything.
- R-05: an older daemon handed a field it does not know. The claim removes the hold and its time before the Job is built, so claim protocol version 1 stays; a test holds this.
- R-06: token history. Runs recorded before this change keep their lower Claude input, so totals across the change do not compare. The closing line of an old run is still added up correctly. Token budgets only track and warn; a Claude budget will fill faster than before because it now counts everything.
- Trust surfaces: `daemon/internal/runner/` and `spec/` (additive). The owner's recorded yes is needed before merge.

## Selected mode

- **Mode:** Standard
- Basis: additive contract, bounded server rule under existing policy checks, reversible by revert.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

A run that the agent's vendor cut short with a server error or an overload is queued again on its own after 1, 5 and then 15 minutes, for authors and checks alike, and then stops for the person. No daemon is handed the run before its time. Every other failure behaves as before. A run's input tokens include the cached input for Claude, OpenCode and OMP, as they already do for Codex. API, Go and web tests and typecheck pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
