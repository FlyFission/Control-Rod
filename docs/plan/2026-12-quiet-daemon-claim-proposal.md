# Proposal: make the daemon's idle claim loop cost close to nothing

Status: proposed. daemon/internal/runner is a protected path, and the server's claim handler is
the custody path, so neither was changed on this branch.
Kept beside the [live-push-channel proposal](2026-12-live-push-channel-proposal.md) (whose section 2 proposes the same long-poll
claim); its measurements come from the second overhaul attempt's harness run, not from this branch. Option 2 is done here
(claim sweeps only when sweepNeeded says so, through recordQuietSweep); option 3 is partly done (lockRunForLog).


## Measured (live-load harness, same machine, the second overhaul attempt)

Idle, board open: web 0 requests/min; database 892 statements/min, of which 840 come from
`POST /runner/claim` (30 claims/min, 28 statements each). Busy: the daemon's claims cost 1135 and
its log batches 3570 statements/min (15 per batch), which together are now about 70% of all
database work; the web's share fell from about 14,100 to about 1,700.

## Options, in order of payoff

1. Long-poll claim (daemon and API): the daemon's `POST /runner/claim` waits up to ~25 s on the
   server for work (woken by the in-process bus on `run.queued`, a released package, an agent
   update request), instead of returning 204 every 2 s. Idle claims fall from 30 to about 2 per
   minute. Needs a daemon change (PollInterval loop in daemon.go) and a claim-protocol version.
2. Server only, no daemon change: in the claim handler, (a) sweep only when `sweepNeeded` says the
   sweep has work, as page reads do (API-16; the 15 s timer keeps `lastSweepAt` fresh), and (b) skip
   rewriting `settings.runtime_status` when the report's content is unchanged and the stored
   `reported_at` is under ~10 s old, serving the in-memory report time (already kept for the stream
   heartbeat) on `GET /runtimes`. Needs the custody owner to confirm the claim-time sweep is not
   relied on for ordering beyond what the timer gives.
3. `runLog` (15 statements per batch): fold the lease check, generation check and owner lookup
   into the row-lock read; read the open-key state from the last stored lines only.
