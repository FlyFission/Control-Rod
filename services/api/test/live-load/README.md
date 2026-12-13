# Live-load harness

Measures what keeping the web app live costs the server, and how late the web app learns of a
change. Test-only and opt-in, like `RUN_LOG_TIMING`:

```
LIVE_LOAD=1 LIVE_LOAD_OUT=/tmp/live-load.txt pnpm -C services/api test test/live-load/live-load.test.ts
```

Knobs: `LIVE_LOAD_SECONDS` (each measured window, default 60), `LIVE_LOAD_CARDS` (cards on the
board, default 20), `LIVE_LOAD_OUT` (write the report to a file; vitest hides console output of a
passing test). A run takes about two and a half minutes.

## Scenarios

- (a) Idle: the board open with N cards (drafts proposed by an intake run), the event stream open,
  a daemon connected with nothing to do. Nothing changes on the server.
- (b) Busy: four of those cards released and their author runs claimed. Each agent's daemon posts a
  log batch about once a second (two output lines and one normalized event) and moves to the next
  plan step every 10 s. The board is open, one card terminal is open on run A (Run pane, condensed
  detail, the default), and run B's full log is open in the side panel. Every 15 s another tab adds
  a capture.

## What it reports

- HTTP requests per minute by route pattern and sender (`web` or `daemon`), counted at the real
  socket. The event stream is one long request.
- Database statements per minute, counted at `pg.Client#query` (both pools; `begin` and `commit`
  count), attributed to the HTTP request whose async context sent them. Stream drains are named by
  their SQL, because a commit wakes them inside the writer's context.
- Stream frames per minute by event type.
- Update delay: from the daemon's or person's POST returning (the change is committed by then) to
  the web client's query cache holding data that shows it. Kinds: a log line in the open run log, an
  agent event in the open terminal, a plan step on a board card, a new capture on the board.

## How the browser is modelled, and why

The server is the real API on a real socket over its own test Postgres. The browser side uses the
real code where it runs without a DOM: TanStack Query's `QueryClient` and `QueryObserver` (from
apps/web's own dependency, with `main.tsx`'s defaults), the real `api` client, the real
`createLiveFrames` (the stream frame handling `useLiveEvents` uses: invalidation map, coalesced
frame patches, heartbeat catch-up), `liveFallback`, `startReconciliation` and `planStep`. Each query a mounted component
declares is an observer with the component's own key and `refetchInterval`, with its file:line in a
comment. Frames go to the app's own `createLiveFrames`; the stream is marked live when it opens, as the
hook's open handler does. Rendering React was not worth it: the cost and delay come from the
query layer and the server, not from rendering.

## Limits

- The observer list is a hand-made copy of what the board, card terminal and run log mount. It can
  drift: the report prints the count of `refetchInterval` sites in apps/web/src and flags a change
  from the count it was written for. Pages other than the board (Today, Office, Control Room, case
  page, terminals list) are not mounted.
- The stream is driven by `createLiveFrames`, not the hook itself: no stall timer, no recovery,
  no multi-tab leader election (one tab only). Without `requestAnimationFrame` the
  coalescer flushes on its 50 ms timer, where a visible browser tab flushes on the next frame.
- Node's fetch has no HTTP cache; the run-log ETag path still works (the client keeps its own tags).
  `github-repos` is not mounted because it calls GitHub.
- The daemon is simulated from daemon/internal/runner's timings (claim every 2 s, log batch about
  every second); it posts no receipt and runs no agent. Idle cards are drafts, not finished work.
- Delays include POST latency on the near side only, and are sampled: a change still unseen when the
  window ends is counted as `not-seen-by-end`. One machine, real time, so numbers vary run to run;
  compare runs on the same machine.
