# Proposal: one push channel keeps every view live (propose-only parts)

Branch `claude/live-push-channel` implements the push channel in `services/api` and `apps/web`, which are not
trust surfaces. Three parts touch paths that are propose-only (`spec/`, `daemon/internal/runner/`,
`docs/adr/`). They are written here for the maintainer's signature and are not in the branch.

## 1. spec/: describe what the stream and the log read now carry

The branch extends, without changing, two operations whose shape `spec/api.tsp` declares:

- `GET /events/stream` (api.tsp:2208) declares one `event` message per appended entry. The branch
  keeps that and adds ephemeral frames, none with an SSE id, none stored:
  - `run-log`: `{ runId, packageId, from, total, stored, marker?, lines? }`. `lines` are the stored,
    masked lines of one daemon batch, masked again as the log read masks on the way out; `from` and
    `total` are the run's line cursor before and after (`runs.log_total`, migration 032), `stored`
    the stored log's length after the batch, `marker` the trim marker when the stored log starts
    with it. `lines` is left out above 256 KiB.
  - `run-activity` (existing) gains `events?: { seq, event }[]`, the masked NormalizedEvents the
    batch stored (left out above 64 KiB).
  - `runtimes`: `{ at }`, the daemon's report or an agent update changed.
  - `heartbeat` gains `daemon_seen_at?` and `runs: { runId, packageId, log, events }[]` (the
    organization's runs that logged in the last 5 minutes, with their cursors).
  Every run frame goes only to the organization owning both the run and its subject.
- `GET /packages/{id}/runs/{runId}/log` (api.tsp:685) gains the response header
  `x-controlrod-log-total` (the cursor), not a body field, so the declared body is unchanged.

Proposed spec text: declare the four frame payloads as models next to `Event` and name them in the
stream operation's doc comment; declare the header on `runLog`. Generated clients are unaffected
(the web app reads the frames by name and the header by name).

## 2. daemon/internal/runner/: stop the claim poll from setting the idle floor

See also [2026-12-quiet-daemon-claim-proposal.md](2026-12-quiet-daemon-claim-proposal.md): the same long-poll claim, with the
server-only options ranked beside it.

Measured with the branch (live-load harness, idle board): the daemon's `POST /runner/claim` every
2 s is now 30 of 32 requests a minute and 338 of 397 statements a minute. The server side of the
claim was cut from 28 statements to about 11 (check before sweeping, unchanged reports stored at
most every 30 s); the remaining floor is the poll itself.

Proposal: a long-poll claim. The daemon sends `wait_seconds` (for example 25) with its claim; the
server answers at once when a run is claimable and otherwise holds the request until a run is
queued (the in-process bus already announces `run.queued`) or the wait ends, then answers 204 as
today. Presence stays exact because the daemon is connected the whole time (the heartbeat's
`daemon_seen_at` would be the time the held request was last open). Expected idle cost: about
2-3 claims a minute instead of 30. Needs: a claim protocol bump so an old server refuses
`wait_seconds` cleanly, and a daemon change in `daemon.go` (PollInterval loop). Out of the branch
because `daemon/internal/runner/` is protected.

## 3. docs/adr/: record "push first, poll only as a fallback"

An ADR stating: views follow the stream; a view polls on its own only while the stream is not live
(`liveFallback` in `apps/web/src/lib/live.ts`); one reconciliation every 10 minutes refreshes any
read nothing refreshed; every ephemeral frame carries a per-run cursor so a missed frame is found at
the next frame or heartbeat and costs one read. New screens should add a frame or an invalidation,
never a timer.
