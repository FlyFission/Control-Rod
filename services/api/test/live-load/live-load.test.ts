import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync, readdirSync, statSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeDriver, type DriverContext } from "../dependency-driver.js";
import { type Harness, ORIGIN, VirtualAuthenticator, b64, claims, daemonHeaders, signIn, startHarness, withClaim } from "../harness.js";

/**
 * How much the web app's live updating costs the server, and how late it learns of changes.
 * Opt-in (it runs for about two and a half minutes):
 *   LIVE_LOAD=1 pnpm -C services/api test test/live-load/live-load.test.ts
 * Knobs: LIVE_LOAD_SECONDS (each measured window, default 60), LIVE_LOAD_CARDS (cards on the
 * board, default 20), LIVE_LOAD_OUT (also write the report to this file).
 *
 * The server is the real API on a real socket over its own test Postgres. The browser is the real
 * TanStack Query client (query-core from apps/web), the real web api client (apps/web/src/api/client.ts)
 * and the real invalidation map (scopedInvalidationKeys) and coalescer from apps/web/src/lib,
 * with every query a screen mounts declared below as an observer with the refetchInterval its
 * component sets (file:line beside each). The stream handler mirrors useLiveEvents. See README.md.
 */
const wanted = process.env["LIVE_LOAD"] === "1";
const SECONDS = Number(process.env["LIVE_LOAD_SECONDS"] ?? 60);
const CARDS = Number(process.env["LIVE_LOAD_CARDS"] ?? 20);
const WARMUP_MS = 5000;
const here = dirname(fileURLToPath(import.meta.url));
const WEB = resolve(here, "../../../../apps/web");

// query-core decides at import whether it runs on a server (no window) and, if so, never runs a
// refetchInterval. The client also builds every URL from window.location.origin. Both need a window.
const fakeWindow = { location: { origin: "http://127.0.0.1" }, addEventListener() {}, removeEventListener() {} };
(globalThis as unknown as { window: unknown }).window ??= fakeWindow;

/* ---------- counters ---------- */
let measuring = false;
const httpCount = new Map<string, number>();
const dbCount = new Map<string, number>();
const bump = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const streamTypes = new Map<string, number>();
const reqContext = new AsyncLocalStorage<{ label: string }>();

// Every statement the app sends to Postgres goes through pg.Client#query (both pools, and
// transaction begin/commit). Counted by the HTTP request whose async context issued it.
const realQuery = pg.Client.prototype.query;
function countingQuery(this: pg.Client, ...args: unknown[]) {
  if (measuring) {
    const text = typeof args[0] === "string" ? args[0] : (args[0] as { text?: string } | undefined)?.text ?? "";
    // A stream's drain is woken by a commit, inside the writer's async context: name it by its SQL.
    const label = /from events e\s+cross join lateral/.test(text) ? "stream drain (listEvents/eventPosition, any stream)" : (reqContext.getStore()?.label ?? "background (sweep, timers)");
    bump(dbCount, label);
  }
  return (realQuery as (...a: unknown[]) => unknown).apply(this, args);
}

/* ---------- delays ---------- */
type Pending = { kind: string; t0: number; test: (key: readonly unknown[], data: unknown) => boolean };
const pending = new Set<Pending>();
const delays = new Map<string, number[]>();
function expectChange(kind: string, t0: number, test: Pending["test"]) {
  if (measuring) pending.add({ kind, t0, test });
}

let h: Harness;
let cookie: string;
const passkey = new VirtualAuthenticator();
const ctx = {} as DriverContext;
/** A drafted package, as an intake run proposes it (the shape orchestration-demo.test.ts uses). */
const draft = (id: string) => ({
  schema_version: "0.1.0", id, revision: 0, title: `Card ${id}`, project: "PRJ-LOAD", mode: "capital-projects", status: "draft",
  rigor_mode: "standard", data_lane: "internal", objective: `Produce ${id}`,
  deliverables: [{ id: `${id}-D1`, type: "report", format: ["md"] }], design_inputs: [],
  agent_assignment: [{ role: "general-author", agent_baseline: "author", baseline_revision: 0 }],
  acceptance_criteria: ["The report exists"],
  verification: { method: "agent-pre-check", verifier: "checker", verifier_receives: ["deliverables"], required_custody: { decisive_evidence_generated_by: "verifier", preparer_may_present: false } },
});
let base: string;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  if (!wanted) return;
  pg.Client.prototype.query = countingQuery as typeof realQuery;
  h = await startHarness();
  cookie = await signIn(h.app, passkey);
  ctx.h = h;
  ctx.cookie = cookie;
  await h.app.listen({ port: 0, host: "127.0.0.1" });
  const addr = h.app.server.address();
  if (!addr || typeof addr === "string") throw new Error("no address");
  base = `http://127.0.0.1:${addr.port}`;
  fakeWindow.location.origin = base;
  // Count each request by its route pattern and by who sent it (x-load-source: web or daemon).
  const server = h.app.server;
  const handlers = server.listeners("request") as ((req: IncomingMessage, res: ServerResponse) => void)[];
  server.removeAllListeners("request");
  server.on("request", (req: IncomingMessage, res: ServerResponse) => {
    const label = `${req.method} ${routeOf(req.method ?? "GET", req.url ?? "/")}`;
    const source = String(req.headers["x-load-source"] ?? "other");
    if (measuring) bump(httpCount, `${source}\t${label}`);
    reqContext.run({ label: `${source} ${label}` }, () => {
      for (const fn of handlers) fn.call(server, req, res);
    });
  });
  // The web client's fetch: same-origin cookie and a source tag. Node's fetch has no HTTP cache, so
  // cache: "no-store" changes nothing and is dropped.
  globalThis.fetch = ((input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set("cookie", cookie);
    headers.set("x-load-source", "web");
    const { cache: _c, credentials: _cr, ...rest } = init;
    return realFetch(input, { ...rest, headers });
  }) as typeof fetch;
}, 180_000);

afterAll(async () => {
  globalThis.fetch = realFetch;
  pg.Client.prototype.query = realQuery;
  await h?.stop();
});

function routeOf(method: string, url: string): string {
  const path = url.split("?")[0] ?? url;
  const found = h.app.findRoute({ method: method as "GET", url: path });
  if (!found) return path;
  let out = path;
  for (const [name, value] of Object.entries((found.params ?? {}) as Record<string, string>)) {
    out = out.replace(`/${encodeURIComponent(value)}`, `/:${name}`).replace(`/${value}`, `/:${name}`);
  }
  return out;
}

/* ---------- the daemon (simulated: the Go daemon's HTTP behaviour, from daemon/internal/runner) ---------- */
const daemonPost = async (url: string, payload: Record<string, unknown>) => {
  const r = await realFetch(base + url, { method: "POST", headers: { ...daemonHeaders, "content-type": "application/json", "x-load-source": "daemon" }, body: JSON.stringify(withClaim(url, payload)) });
  const body = await r.text();
  return { status: r.status, body };
};
const person = async (method: string, url: string, payload?: unknown) => {
  const r = await realFetch(base + url, { method, headers: { cookie, origin: ORIGIN, "content-type": "application/json", "x-load-source": "setup" }, ...(payload === undefined ? {} : { body: JSON.stringify(payload) }) });
  const body = await r.text();
  return { status: r.status, json: () => JSON.parse(body) as Record<string, unknown>, body };
};

/** The daemon asks for work every PollInterval (2 s, daemon/internal/runner/daemon.go:200) whatever it is running. */
function claimPoller(stop: { done: boolean }) {
  const loop = async () => {
    while (!stop.done) {
      await daemonPost("/runner/claim", { runtimes: ["no-such-runtime"] });
      await new Promise((r) => setTimeout(r, 2000));
    }
  };
  return loop();
}

const PLAN = ["Read the brief", "Find the code", "Write tests", "Change the code", "Run the tests", "Write the summary"];
const planLine = (doing: number) =>
  `tool TodoWrite ${JSON.stringify({ todos: PLAN.map((content, i) => ({ content, status: i < doing ? "completed" : i === doing ? "in_progress" : "pending", activeForm: content })) })}`;

/* ---------- the report ---------- */
const report: string[] = [];
function section(title: string, ms: number) {
  const perMin = (n: number) => ((n * 60_000) / ms).toFixed(1);
  report.push(`== ${title} (${(ms / 1000).toFixed(1)} s measured) ==`);
  const rows = [...httpCount].sort((a, b) => b[1] - a[1]);
  const total = (src: string) => rows.filter(([k]) => k.startsWith(`${src}\t`)).reduce((s, [, n]) => s + n, 0);
  report.push(`HTTP requests per minute: web ${perMin(total("web"))}, daemon ${perMin(total("daemon"))}, all ${perMin(rows.reduce((s, [, n]) => s + n, 0))}`);
  for (const [k, n] of rows) report.push(`  ${perMin(n).padStart(8)}  ${k.replace("\t", "  ")}`);
  const dbRows = [...dbCount].sort((a, b) => b[1] - a[1]);
  report.push(`Database statements per minute: ${perMin(dbRows.reduce((s, [, n]) => s + n, 0))}`);
  for (const [k, n] of dbRows) report.push(`  ${perMin(n).padStart(8)}  ${k}`);
  report.push(`Stream frames per minute by type: ${[...streamTypes].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${perMin(n)}`).join(", ") || "none"}`);
  if (delays.size > 0 || pending.size > 0) {
    report.push("Update delay, server commit to the web client holding the new data (ms):");
    const kinds = new Set([...delays.keys(), ...[...pending].map((p) => p.kind)]);
    for (const kind of kinds) {
      const d = [...(delays.get(kind) ?? [])].sort((a, b) => a - b);
      const q = (p: number) => (d.length ? d[Math.min(d.length - 1, Math.floor(p * d.length))]!.toFixed(0) : "-");
      const open = [...pending].filter((p) => p.kind === kind).length;
      report.push(`  ${kind}: n=${d.length} median=${q(0.5)} p95=${q(0.95)} max=${d.length ? d.at(-1)!.toFixed(0) : "-"} not-seen-by-end=${open}`);
    }
  }
  report.push("");
}
function reset() {
  httpCount.clear();
  streamTypes.clear();
  dbCount.clear();
  delays.clear();
  pending.clear();
}

describe.skipIf(!wanted)("live load: polling and stream cost of the board", () => {
  it("measures an idle board and a board with four busy agents", async () => {
    /* ----- the web layer, real modules from apps/web ----- */
    const requireWeb = createRequire(join(WEB, "package.json"));
    const rq = (await import(pathToFileURL(requireWeb.resolve("@tanstack/react-query")).href)) as QueryCore;
    const { QueryClient, QueryObserver } = rq;
    const web = (p: string) => import(pathToFileURL(join(WEB, "src", p)).href);
    const { api } = (await web("api/client.ts")) as WebModule;
    const { scopedInvalidationKeys } = (await web("lib/live.ts")) as WebModule;
    const { createEventCoalescer } = (await web("lib/eventCoalescer.ts")) as WebModule;
    const { planStep } = (await web("lib/planStep.ts")) as WebModule;
    const { LIVE_SAFETY_POLL_MS } = (await web("components/run-tail.ts")) as WebModule;
    // PlanStepLine.tsx is JSX; its interval is read from the source rather than imported.
    const PLAN_POLL_MS = Number(/PLAN_POLL_MS = ([\d_]+)/.exec(readFileSync(join(WEB, "src/features/board/PlanStepLine.tsx"), "utf8"))![1]!.replaceAll("_", ""));

    // Same defaults as apps/web/src/main.tsx:9-11.
    const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 5000, refetchOnWindowFocus: true } } });
    qc.mount();
    qc.getQueryCache().subscribe((e) => {
      if (e.type !== "updated" || e.action.type !== "success") return;
      const now = performance.now();
      for (const p of pending) {
        if (p.test(e.query.queryKey, e.query.state.data)) {
          pending.delete(p);
          if (!delays.has(p.kind)) delays.set(p.kind, []);
          delays.get(p.kind)!.push(now - p.t0);
        }
      }
    });
    type Opts = { refetchInterval?: number | false | ((q: { state: { data: unknown } }) => number | false); enabled?: boolean; refetchOnMount?: boolean | "always" };
    const mounted = new Map<string, () => void>();
    const mount = (id: string, queryKey: readonly unknown[], queryFn: () => Promise<unknown>, opts: Opts = {}) => {
      if (mounted.has(id)) return;
      const o = new QueryObserver(qc, { queryKey, queryFn, ...opts } as never);
      mounted.set(id, o.subscribe(() => {}));
    };
    const unmount = (id: string) => {
      mounted.get(id)?.();
      mounted.delete(id);
    };
    const session = (await api.session()) as { user?: string };
    const user = session.user ?? "";

    /** Shell (components/Shell.tsx) and the board (features/board), as mounted on the board page on a wide screen. */
    const mountBoard = () => {
      mount("shell.scrams", ["scrams", false], () => api.scrams(false), { refetchInterval: (q) => ((q.state.data as { scrams?: { stopped?: unknown }[] } | undefined)?.scrams?.some((s) => !s.stopped) ? 2000 : 30_000) }); // features/office/Scram.tsx:275 via Shell.tsx:361
      mount("shell.scramBanner", ["scrams", false], () => api.scrams(false), { refetchInterval: (q) => ((q.state.data as { scrams?: { stopped?: unknown }[] } | undefined)?.scrams?.some((s) => !s.stopped) ? 2000 : 30_000) }); // Scram.tsx:275 via ScramBanner, Shell.tsx:889
      mount("shell.crSummary", ["control-room-summary"], api.controlRoomSummary, { refetchInterval: 30_000 }); // ControlRoomToggle.tsx:20
      mount("shell.crLimits", ["usage-limits"], api.usageLimits, { refetchInterval: 60_000 }); // ControlRoomToggle.tsx:28
      mount("shell.agentUpdates", ["runtimes"], api.runtimes, { refetchOnMount: "always", refetchInterval: (q) => ((q.state.data as { agent_update_request?: { state?: string } } | undefined)?.agent_update_request ? 2000 : false) }); // AgentUpdates.tsx:98
      mount("shell.inbox", ["inbox", user, "badge"], () => api.inbox()); // Shell.tsx:336
      mount("shell.projects", ["workspace-projects", user], api.workspaceProjects); // Shell.tsx:338
      mount("board.session", ["session"], api.session); // useBoardData.ts:122
      mount("board.packages", ["packages"], api.packages); // useBoardData.ts:123
      mount("board.office", ["office"], api.office); // useBoardData.ts:124
      mount("board.admin", ["admin"], api.admin); // useBoardData.ts:125
      mount("board.captures", ["captures"], api.captures); // useBoardData.ts:126
      mount("board.runtimes", ["runtimes"], api.runtimes); // BoardView.tsx:543
      mount("board.agentNow.usage", ["usage-limits"], api.usageLimits, { refetchInterval: 60_000 }); // agentNow.ts:56 via BoardView.tsx:547
      mount("board.agentNow.runtimes", ["runtimes"], api.runtimes, { refetchInterval: 5_000 }); // agentNow.ts:57 via BoardView.tsx:547
      mount("prompt.agentNow.usage", ["usage-limits"], api.usageLimits, { refetchInterval: 60_000 }); // agentNow.ts:56 via PromptBar.tsx:145
      mount("prompt.agentNow.runtimes", ["runtimes"], api.runtimes, { refetchInterval: 5_000 }); // agentNow.ts:57 via PromptBar.tsx:145
      mount("prompt.localRepos", ["local-repos"], () => api.localRepos()); // PromptBar.tsx:104 (github-repos at :107 left out: it calls GitHub)
      mount("daemonNotice.runtimes", ["runtimes"], api.runtimes, { refetchInterval: 5_000 }); // daemon.ts:48 via BoardView.tsx:927
    };
    /** Per card (useBoardData.ts:132-133) and, for a card whose run is running, its PlanStepLine (Card.tsx:186). */
    const reconcileCards = () => {
      const pkgs = (qc.getQueryData(["packages"]) as { id: string; status: string }[] | undefined) ?? [];
      for (const p of pkgs.filter((x) => x.status !== "closed")) {
        mount(`card.package.${p.id}`, ["package", p.id], () => api.packageView(p.id));
        mount(`card.actions.${p.id}`, ["actions", p.id], () => api.packageActions(p.id));
        const view = qc.getQueryData(["package", p.id]) as { runs?: { id: string; status: string }[] } | undefined;
        const running = view?.runs?.find((r) => r.status === "running");
        for (const id of [...mounted.keys()].filter((k) => k.startsWith(`card.plan.${p.id}.`) && k !== `card.plan.${p.id}.${running?.id}`)) unmount(id);
        if (running) mount(`card.plan.${p.id}.${running.id}`, ["runlog", p.id, running.id], () => api.runLog(p.id, running.id), { refetchInterval: PLAN_POLL_MS }); // PlanStepLine.tsx:19
      }
    };
    qc.getQueryCache().subscribe((e) => {
      if (e.type === "updated" && e.action.type === "success" && (e.query.queryKey[0] === "packages" || e.query.queryKey[0] === "package")) queueMicrotask(reconcileCards);
    });

    /* ----- the event stream, as useLiveEvents (apps/web/src/lib/live.ts:244-405) handles it ----- */
    const RUN_TERMINAL_EVENTS = new Set(["run.finished", "run.failed", "run.stopped", "run.lost", "run.reconciled", "run.late-completion"]); // live.ts:48
    const streamAbort = new AbortController();
    let streamFrames = 0;
    const openStream = async () => {
      const pendingKeys = new Map<string, readonly unknown[]>();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const flush = () => {
        timer = undefined;
        const batch = [...pendingKeys.values()];
        pendingKeys.clear();
        for (const queryKey of batch) void qc.invalidateQueries({ queryKey });
      };
      const coalescer = createEventCoalescer({
        onFlush: (frames: { runId: string; packageId: string; maxSeq: number }[]) => {
          const seen = new Map<string, { packageId: string; runId: string }>();
          for (const f of frames) seen.set(`${f.packageId}\0${f.runId}`, f);
          for (const { packageId, runId } of seen.values()) {
            void qc.invalidateQueries({ queryKey: ["run-transcript", packageId, runId] });
            void qc.invalidateQueries({ queryKey: ["run-events", packageId, runId] });
            void qc.invalidateQueries({ queryKey: ["package", packageId] });
          }
          void qc.invalidateQueries({ queryKey: ["active-runs"] });
          void qc.invalidateQueries({ queryKey: ["office"] });
          void qc.invalidateQueries({ queryKey: ["office-figures"] });
        },
        onOverflow: () => void qc.invalidateQueries(),
      });
      const res = await realFetch(base + "/events/stream", { headers: { cookie, "x-load-source": "web" }, signal: streamAbort.signal });
      if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = "";
      void (async () => {
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) return;
            buf += value;
            let cut: number;
            while ((cut = buf.indexOf("\n\n")) >= 0) {
              const frame = buf.slice(0, cut);
              buf = buf.slice(cut + 2);
              let type = "message";
              let data = "";
              for (const line of frame.split("\n")) {
                if (line.startsWith("event: ")) type = line.slice(7);
                else if (line.startsWith("data: ")) data += line.slice(6);
              }
              if (!data) continue;
              streamFrames++;
              if (type === "event") {
                const ev = JSON.parse(data) as { type: string };
                if (measuring) bump(streamTypes, ev.type);
                if (RUN_TERMINAL_EVENTS.has(ev.type)) coalescer.flushNow();
                for (const k of scopedInvalidationKeys(ev as never)) pendingKeys.set(JSON.stringify(k), k);
                if (timer === undefined) timer = setTimeout(flush, 300);
              } else if (type === "run-activity") {
                if (measuring) bump(streamTypes, "(run-activity frame)");
                coalescer.push(JSON.parse(data));
              } else if (type === "loss") {
                void qc.invalidateQueries();
              }
            }
          }
        } catch {
          /* aborted at the end */
        }
      })();
    };

    /* ----- the board with N cards: one capture whose intake run drafts N packages (as orchestration-demo.test.ts does) ----- */
    const driver = makeDriver(ctx, passkey);
    const cap = await driver.asOwner("POST", "/captures", { lane: "internal", text: "Plan the work for the live-load harness" });
    expect(cap.statusCode, cap.body).toBe(201);
    const intake = await driver.asDaemon("/runner/claim", { runtimes: ["fake"] });
    expect(intake.statusCode, intake.body).toBe(200);
    const intakeJob = intake.json() as { run: { id: string; role: string }; claim: { token: string } };
    expect(intakeJob.run.role).toBe("intake");
    claims.set(intakeJob.run.id, intakeJob.claim.token);
    const drafts = Array.from({ length: CARDS }, (_, i) => draft(`CARD${String(i + 1).padStart(2, "0")}`));
    const done = await driver.asDaemon(`/runner/runs/${intakeJob.run.id}/complete`, { status: "succeeded", outputs: drafts.map((p) => ({ name: `packages/${p.id}.json`, content_base64: b64(JSON.stringify(p)) })) });
    expect(done.statusCode, done.body).toBe(200);
    const cardIds = ((await driver.asOwner("GET", "/packages")).json() as { id: string }[]).map((p) => p.id).sort();
    expect(cardIds.length).toBe(CARDS);

    await openStream();
    mountBoard();
    await new Promise((r) => setTimeout(r, WARMUP_MS));

    /* ----- (a) idle ----- */
    const claimStop = { done: false };
    const claiming = claimPoller(claimStop);
    reset();
    measuring = true;
    let t = performance.now();
    await new Promise((r) => setTimeout(r, SECONDS * 1000));
    measuring = false;
    section(`(a) idle: board open with ${CARDS} cards, daemon connected and idle, stream open`, performance.now() - t);
    report.push(`   idle board observers mounted: ${mounted.size}; stream frames in window counted below as one long GET`);
    report.push("");

    /* ----- (b) four agents ----- */
    // Four of the drafted cards are released (a signed decision each) and their author runs claimed.
    const runs: { runId: string; packageId: string; n: number; events: number; step: number }[] = [];
    for (const id of cardIds.slice(0, 4)) {
      const r = await driver.decide(id, "release");
      expect(r.statusCode, r.body).toBe(201);
    }
    for (let i = 0; i < 4; i++) {
      const cl = await daemonPost("/runner/claim", { runtimes: ["fake"] });
      expect(cl.status, cl.body).toBe(200);
      const job = JSON.parse(cl.body) as { run: { id: string; package_id: string; role: string }; claim: { token: string } };
      expect(job.run.role).toBe("author");
      claims.set(job.run.id, job.claim.token);
      runs.push({ runId: job.run.id, packageId: job.run.package_id, n: 0, events: 0, step: 0 });
    }
    const [A, B] = runs as [(typeof runs)[0], (typeof runs)[0]];
    for (const r of runs) {
      expect(planStep([planLine(0)])?.step).toBe(1);
      await daemonPost(`/runner/runs/${r.runId}/log`, { lines: ["starting", planLine(0)], events: [], events_from: 0 });
    }
    // One card terminal open on A's card, Run pane, default condensed detail (CardTerminal.tsx:127,
    // CardTerminalRun.tsx:142 and :222 via run-tail.ts:64), and B's full run log in the side panel (RunLog.tsx:385-397).
    const isLive = (r: { status: string }) => r.status === "running" || r.status === "queued";
    mount("terminal.package", ["package", A.packageId], () => api.packageView(A.packageId), { refetchInterval: (q) => ((q.state.data as { runs?: { status: string }[] } | undefined)?.runs?.some(isLive) ? 5000 : false) });
    const runEvents = (pkgId: string, runId: string, key: readonly unknown[]) => async () => {
      type E = { seq: number; event: { text?: string } }[];
      const held = qc.getQueryData(key) as E | undefined;
      const after = held?.at(-1)?.seq ?? 0;
      const fresh = (await api.runEvents(pkgId, runId, after)).events as E;
      return held === undefined ? fresh : fresh.length === 0 ? held : [...held, ...fresh];
    };
    const evKey = ["run-events", A.packageId, A.runId, "running"] as const;
    mount("terminal.tokens", evKey, runEvents(A.packageId, A.runId, evKey), { refetchInterval: LIVE_SAFETY_POLL_MS });
    mount("terminal.condensed", evKey, runEvents(A.packageId, A.runId, evKey), { refetchInterval: LIVE_SAFETY_POLL_MS });
    mount("runlog.package", ["package", B.packageId], () => api.packageView(B.packageId));
    mount("runlog.session", ["session"], api.session);
    mount("runlog.log", ["runlog", B.packageId, B.runId], () => api.runLog(B.packageId, B.runId), { refetchInterval: 2000 });

    // Each agent's daemon posts a batch about once a second (LogInterval, daemon.go:203), with a
    // few output lines and the normalized events parsed from them; every 10 s the agent moves to
    // the next step of its plan. A new card is added from another tab every 15 s.
    const agentsStop = { done: false };
    const agent = async (r: (typeof runs)[0], offset: number) => {
      await new Promise((res) => setTimeout(res, offset));
      while (!agentsStop.done) {
        r.n++;
        const mark = `MARK-${r.runId}-${r.n}`;
        const lines = [`${mark} editing src/file${r.n}.ts`, `ran 12 tests, 12 passed (${r.n})`];
        let step = r.step;
        if (r.n % 10 === 0 && r.step < PLAN.length - 1) {
          step = r.step + 1;
          lines.push(planLine(step));
        }
        const events = [{ kind: "message", at: new Date().toISOString(), text: `EV-${r.runId}-${r.n}` }];
        const post = await daemonPost(`/runner/runs/${r.runId}/log`, { lines, events, events_from: r.events });
        const t0 = performance.now();
        expect(post.status, post.body).toBe(200);
        r.events += events.length;
        r.step = step;
        if (r === B) expectChange("log line -> open run log panel (run B)", t0, (k, d) => k[0] === "runlog" && k[2] === r.runId && (d as { lines: string[] }).lines.some((l) => l.startsWith(mark)));
        if (r === A) expectChange("agent event -> open card terminal, condensed (run A)", t0, (k, d) => k[0] === "run-events" && k[2] === r.runId && (d as { event: { text?: string } }[]).some((e) => e.event.text === `EV-${r.runId}-${r.n}`));
        if (lines.length === 3) {
          const want = step + 1;
          const kind = r === B ? "plan step -> board card, run whose log panel is open (B)" : "plan step -> board card, runs with no log open (A, C, D)";
          expectChange(kind, t0, (k, d) => k[0] === "runlog" && k[2] === r.runId && (planStep((d as { lines: string[] }).lines)?.step ?? 0) >= want);
        }
        await new Promise((res) => setTimeout(res, 1000));
      }
    };
    const agents = runs.map((r, i) => agent(r, i * 250));
    await new Promise((r) => setTimeout(r, WARMUP_MS));
    reset();
    measuring = true;
    t = performance.now();
    const adds = (async () => {
      for (let i = 1; i * 15_000 < SECONDS * 1000; i++) {
        await new Promise((r) => setTimeout(r, 15_000 - ((performance.now() - t) % 15_000)));
        if (!measuring) return;
        const c = await person("POST", "/captures", { lane: "internal", text: `New capture ${i} during the busy window` });
        const t0 = performance.now();
        const id = c.json()["id"] as string;
        expectChange("new capture from another tab -> board (captures list)", t0, (k, d) => k[0] === "captures" && Array.isArray(d) && d.some((p: { id?: string }) => p.id === id));
      }
    })();
    await new Promise((r) => setTimeout(r, SECONDS * 1000));
    measuring = false;
    section(`(b) busy: 4 agents logging about once a second and stepping their plans every 10 s; board, one card terminal and one run log open`, performance.now() - t);
    report.push(`   observers mounted at the end: ${mounted.size}; stream frames received over the whole run: ${streamFrames}`);
    agentsStop.done = true;
    claimStop.done = true;
    await Promise.all([...agents, claiming, adds]);
    streamAbort.abort();
    for (const id of [...mounted.keys()]) unmount(id);
    qc.unmount();

    // A check that the declared timers still match the web app: the count of refetchInterval
    // sites outside tests, as of the commit this harness was written against.
    const sites = countRefetchIntervalSites(join(WEB, "src"));
    report.unshift(
      `live-load harness: ${SECONDS} s windows, ${CARDS} cards, idle cards are drafts awaiting release`,
      `refetchInterval sites in apps/web/src (non-test): ${sites}${sites === EXPECTED_SITES ? "" : ` (the harness was written for ${EXPECTED_SITES}: re-check the declared observers)`}`,
      "",
    );
    const text = report.join("\n");
    console.log(text);
    const out = process.env["LIVE_LOAD_OUT"];
    if (out) (await import("node:fs")).writeFileSync(out, text + "\n");
  }, (SECONDS * 2 + 120) * 1000);
});

const EXPECTED_SITES = 30;

// The web modules are loaded at run time from apps/web, outside this package's TypeScript project,
// so they are typed loosely here instead of imported for types.
type Fn = (...a: never[]) => unknown;
type WebModule = Record<string, any>;
interface CacheEvent { type: string; action: { type: string }; query: { queryKey: readonly unknown[]; state: { data: unknown } } }
interface QueryCore {
  QueryClient: new (o: unknown) => {
    mount(): void;
    unmount(): void;
    getQueryCache(): { subscribe(fn: (e: CacheEvent) => void): () => void };
    getQueryData(key: readonly unknown[]): unknown;
    invalidateQueries(f?: { queryKey: readonly unknown[] }): Promise<void>;
  };
  QueryObserver: new (qc: unknown, o: unknown) => { subscribe(fn: Fn): () => void };
}
function countRefetchIntervalSites(dir: string): number {
  let n = 0;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) n += countRefetchIntervalSites(p);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) n += (readFileSync(p, "utf8").match(/refetchInterval\b/g) ?? []).length;
  }
  return n;
}
