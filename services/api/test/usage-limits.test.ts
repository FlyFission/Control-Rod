import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Harness, VirtualAuthenticator, daemonHeaders, signIn, startHarness } from "./harness.js";
import { bus } from "../src/events.js";
import { RUNTIMES_EVENT } from "../src/live-frames.js";
import { recordUsageLimits } from "../src/usage-limits.js";

/** Control room usage limits: only contract fields are kept, and never a token. */
let h: Harness;
let cookie: string;
const key = new VirtualAuthenticator();
const secret = "sk-ant-secret-token";

beforeAll(async () => {
  h = await startHarness();
  cookie = await signIn(h.app, key);
}, 120_000);
afterAll(async () => h?.stop());

const get = () => h.app.inject({ method: "GET", url: "/usage/limits", headers: { cookie } });
const claim = (payload: unknown) => h.app.inject({ method: "POST", url: "/runner/claim", headers: daemonHeaders, payload: payload as object });

const codex = {
  id: "codex",
  source: "cli-log",
  observed_at: "2026-11-24T15:00:00Z",
  plan: "plus",
  windows: [
    { id: "five_hour", window_minutes: 300, used_percent: 11, resets_at: "2026-11-24T17:11:00Z" },
    { id: "seven_day", window_minutes: 10080, used_percent: 88, resets_at: "2026-11-29T14:00:00Z", status: "warning" },
  ],
};

describe("usage limits", () => {
  it("reports nothing until a daemon sends a reading", async () => {
    const res = await get();
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ reported: false, providers: [] });
  });

  it("needs a signed-in person", async () => {
    const res = await h.app.inject({ method: "GET", url: "/usage/limits" });
    expect(res.statusCode).toBe(401);
  });

  it("keeps contract fields, drops duplicates and unknown extras, and never stores a token", async () => {
    await claim({
      runtimes: [],
      usage_limits: {
        read_at: "2026-11-24T15:05:00Z",
        providers: [
          { ...codex, token: secret, windows: [{ ...codex.windows[0], observed_at: "2026-11-22T15:00:00+00:00" }, codex.windows[1], { id: "five_hour", used_percent: 50 }, { id: "primary", used_percent: 5, note: secret }] },
          { id: "claude", source: "cli-stream", plan: "enterprise-gold", windows: [{ id: "seven_day_opus", used_percent: 93, status: "rejected", resets_at: "not a time" }] },
          { id: "grok", source: "none", windows: [{ id: "five_hour", used_percent: 3 }] },
          { id: "codex", source: "cli-log", windows: [] },
        ],
      },
    });
    const body = (await get()).json();
    expect(body.reported).toBe(true);
    expect(body.read_at).toBe("2026-11-24T15:05:00.000Z");
    expect(body.providers.map((p: { id: string }) => p.id)).toEqual(["codex", "claude", "grok"]);
    const [cx, cl, gk] = body.providers;
    expect(cx.windows).toEqual([
      { id: "five_hour", window_minutes: 300, used_percent: 11, resets_at: "2026-11-24T17:11:00.000Z", observed_at: "2026-11-22T15:00:00.000Z" },
      { id: "seven_day", window_minutes: 10080, used_percent: 88, resets_at: "2026-11-29T14:00:00.000Z", status: "warning" },
      { id: "primary", used_percent: 5 },
    ]);
    expect(cx.plan).toBe("plus");
    expect(cl).toEqual({ id: "claude", source: "cli-stream", windows: [{ id: "seven_day_opus", used_percent: 93, status: "rejected" }] });
    expect(gk).toEqual({ id: "grok", source: "none", windows: [] });
    expect(JSON.stringify(body)).not.toContain(secret);
  });

  it("keeps CodexBar readings for allowlisted harnesses, and the engine record", async () => {
    await claim({
      runtimes: [],
      usage_limits: {
        read_at: "2026-11-24T16:30:00Z",
        engine: { id: "codexbar", found: true, version: "0.81.0", path: "/secret" },
        providers: [
          { id: "cursor", source: "codexbar", windows: [{ id: "monthly", label: "Weekly (Opus)", used_percent: 40 }, { id: "primary", label: secret, used_percent: 2 }] },
        ],
      },
    });
    const body = (await get()).json();
    expect(body.engine).toEqual({ id: "codexbar", found: true, version: "0.81.0" });
    expect(body.providers).toEqual([{ id: "cursor", source: "codexbar", windows: [{ id: "monthly", used_percent: 40 }, { id: "primary", used_percent: 2 }] }]);
    expect(JSON.stringify(body)).not.toContain("label");
    expect(JSON.stringify(body)).not.toContain(secret);
  });

  it("a later reading replaces the earlier one", async () => {
    await claim({ runtimes: [], usage_limits: { read_at: "2026-11-24T16:00:00Z", providers: [{ id: "claude", source: "cli-stream", windows: [{ id: "five_hour", used_percent: 22 }] }] } });
    const body = (await get()).json();
    expect(body.providers).toEqual([{ id: "claude", source: "cli-stream", windows: [{ id: "five_hour", used_percent: 22 }] }]);
  });

  // QA finding (Dec 11): with Codex used up, the board still promised "checked by Codex". The view says which agents
  // are used up by the claim's own rule, so every screen can tell the same truth.
  it("lists agents whose whole limit is used up now, by the claim's rule, and none once they reset", async () => {
    const future = new Date(Date.now() + 2 * 3600_000).toISOString();
    await claim({ runtimes: [], usage_limits: { read_at: new Date().toISOString(), providers: [
      { id: "codex", source: "cli-log", windows: [{ id: "primary", used_percent: 100, resets_at: future }] },
      { id: "claude", source: "cli-log", windows: [{ id: "seven_day_opus", used_percent: 100, status: "rejected", resets_at: future }] },
    ] } });
    expect((await get()).json().used_up).toEqual([{ agent: "codex", until: future }]);
    const past = new Date(Date.now() - 60_000).toISOString();
    await claim({ runtimes: [], usage_limits: { read_at: new Date().toISOString(), providers: [{ id: "codex", source: "cli-log", windows: [{ id: "primary", used_percent: 100, resets_at: past }] }] } });
    expect((await get()).json().used_up).toBeUndefined();
  });

  it("keeps only known plan names and numeric engine versions", async () => {
    await claim({ runtimes: [], usage_limits: { read_at: "2026-11-24T16:40:00Z", engine: { id: "codexbar", found: true, version: "Unauthorized" }, providers: [
      { id: "claude", source: "cli-stream", plan: "max", windows: [] },
      { id: "codex", source: "cli-log", plan: "pro-plus-extra", windows: [] },
      { id: "grok", source: "cli-log", plan: "Max", windows: [] },
    ] } });
    const body = (await get()).json();
    expect(body.engine).toEqual({ id: "codexbar", found: true });
    expect(body.providers.map((p: { plan?: string }) => p.plan)).toEqual(["max", undefined, undefined]);
  });

  it("a malformed report leaves the previous one untouched", async () => {
    await claim({ runtimes: [], usage_limits: { read_at: "2026-11-24T17:00:00Z", providers: [{ id: "claude", source: "cli-stream", windows: [{ id: "five_hour", used_percent: 30 }] }] } });
    const before = (await get()).json();
    const at = "2026-11-24T17:05:00Z";
    const good = { id: "codex", source: "cli-log", windows: [{ id: "five_hour", used_percent: 5 }] };
    const bads: unknown[] = [
      {},
      { providers: [] },
      { read_at: at },
      { read_at: "yesterday", providers: [] },
      { read_at: at, providers: "x" },
      { read_at: "2026-11-24T15:00:00", providers: [] },
      { read_at: "2026-02-30T00:00:00Z", providers: [] },
      { read_at: "2026-11-24T25:00:00Z", providers: [] },
      { read_at: at, providers: [null] },
      { read_at: at, providers: [good, "claude"] },
      { read_at: at, providers: [{ id: "claude", source: "cli-stream" }] },
      { read_at: at, providers: [{ id: "claude", source: "cli-stream", windows: "x" }] },
      { read_at: at, providers: [{ id: "not-a-harness", source: "cli-log", windows: [] }, good] },
      { read_at: at, providers: [{ id: "claude", source: "telepathy", windows: [] }] },
      { read_at: at, providers: [{ id: "claude", source: "cli-stream", windows: [{ id: "weird", used_percent: 1 }] }] },
      { read_at: at, providers: [{ id: "claude", source: "cli-stream", windows: [{ id: "monthly", used_percent: 140 }, { id: "primary", used_percent: 1 }] }] },
      { read_at: at, providers: [{ id: "claude", source: "cli-stream", windows: [null] }] },
      { read_at: at, providers: [{ id: "grok", source: "none", windows: [null] }] },
      { read_at: at, providers: [{ id: "grok", source: "none", windows: [{ id: "weird", used_percent: 1 }] }] },
      { read_at: at, providers: [{ id: "grok", source: "none" }] },
      { read_at: "9999-12-31T23:59:59-01:00", providers: [] },
      { read_at: "2027-02-29T00:00:00Z", providers: [] },
    ];
    for (const bad of bads) {
      await claim({ runtimes: [], usage_limits: bad });
      expect((await get()).json()).toEqual(before);
    }
  });

  it("accepts a valid empty providers list and offset timestamps", async () => {
    await claim({ runtimes: [], usage_limits: { read_at: "2026-11-24T18:00:00+02:00", providers: [] } });
    expect((await get()).json()).toEqual({ reported: true, read_at: "2026-11-24T16:00:00.000Z", providers: [] });
  });

  it("drops an optional timestamp without an offset or on an impossible date, keeping the window", async () => {
    await claim({ runtimes: [], usage_limits: { read_at: "2026-11-24T19:00:00Z", providers: [{ id: "claude", source: "cli-stream", observed_at: "2026-02-30T00:00:00Z", windows: [
      { id: "five_hour", used_percent: 1, resets_at: "2026-11-24T15:00:00", observed_at: "2026-02-30T00:00:00Z" },
    ] }] } });
    expect((await get()).json().providers).toEqual([{ id: "claude", source: "cli-stream", windows: [{ id: "five_hour", used_percent: 1 }] }]);
  });

  it("checks calendar components directly: leap days, year 0099, and years that overflow when normalized", async () => {
    const at = (read_at: string) => claim({ runtimes: [], usage_limits: { read_at, providers: [] } });
    await at("2028-02-29T00:00:00Z");
    expect((await get()).json().read_at).toBe("2028-02-29T00:00:00.000Z");
    await at("2027-02-29T00:00:00Z");
    expect((await get()).json().read_at).toBe("2028-02-29T00:00:00.000Z");
    await at("0099-06-01T00:00:00Z");
    expect((await get()).json().read_at).toBe("0099-06-01T00:00:00.000Z");
    await at("9999-12-31T23:59:59-01:00");
    expect((await get()).json().read_at).toBe("0099-06-01T00:00:00.000Z");
  });

  it("accepts the expanded provider allowlist, cost_summary, and local_inference while dropping unsafe extras", async () => {
    const claimRes = await claim({
      runtimes: [],
      usage_limits: {
        read_at: "2026-11-28T10:00:00Z",
        providers: [
          { id: "openrouter", source: "codexbar", windows: [{ id: "daily", used_percent: 12 }] },
          { id: "vertexai", source: "codexbar", windows: [{ id: "monthly", used_percent: 33 }] },
          { id: "bedrock", source: "codexbar", windows: [{ id: "monthly", used_percent: 21 }] },
          { id: "deepseek", source: "codexbar", windows: [{ id: "daily", used_percent: 45 }] },
          { id: "qwen", source: "codexbar", windows: [{ id: "daily", used_percent: 15 }] },
          { id: "kimi", source: "codexbar", windows: [{ id: "daily", used_percent: 8 }] },
          { id: "ollama", source: "codexbar", windows: [{ id: "primary", used_percent: 5 }] },
          { id: "perplexity", source: "codexbar", windows: [{ id: "monthly", used_percent: 60 }] },
        ],
        cost_summary: {
          source: "codexbar",
          currency: "USD",
          today_usd: 4.25,
          last_30d_usd: 82.1,
          cache_read_ratio: 0.72,
          observed_at: "2026-11-28T09:59:00Z",
          prompt: secret,
          tokens_text: secret,
        },
        local_inference: {
          read_at: "2026-11-28T10:00:00Z",
          nodes: [
            {
              engine: "omlx",
              status: "online",
              model_id: "mlx-community/Qwen2.5-Coder-32B-4bit",
              tg_tps: 68.4,
              pp_tps: 412.5,
              ttft_ms: 42.1,
              kv_cache_hit_ratio: 0.89,
              memory_mb: 18432,
              active_streams: 2,
              baseline_tg_tps: 75,
              observed_at: "2026-11-28T09:59:55Z",
              raw_prompt: secret,
            },
            {
              engine: "openai-compat",
              status: "degraded",
              model_id: "bad model name with spaces",
              tg_tps: -5,
              kv_cache_hit_ratio: 1.5,
              active_streams: -1,
            },
            {
              engine: "unknown-engine",
              status: "online",
            },
          ],
        },
      },
    });
    expect(claimRes.statusCode, claimRes.body).toBe(204);
    const body = (await get()).json();
    expect(body.providers.map((p: { id: string }) => p.id)).toEqual([
      "openrouter", "vertexai", "bedrock", "deepseek", "qwen", "kimi", "ollama", "perplexity",
    ]);
    expect(body.cost_summary).toEqual({
      source: "codexbar",
      currency: "USD",
      today_usd: 4.25,
      last_30d_usd: 82.1,
      cache_read_ratio: 0.72,
      observed_at: "2026-11-28T09:59:00.000Z",
    });
    expect(body.local_inference).toEqual({
      read_at: "2026-11-28T10:00:00.000Z",
      nodes: [
        {
          engine: "omlx",
          status: "online",
          model_id: "mlx-community/Qwen2.5-Coder-32B-4bit",
          tg_tps: 68.4,
          pp_tps: 412.5,
          ttft_ms: 42.1,
          kv_cache_hit_ratio: 0.89,
          memory_mb: 18432,
          active_streams: 2,
          baseline_tg_tps: 75,
          observed_at: "2026-11-28T09:59:55.000Z",
        },
        {
          engine: "openai-compat",
          status: "degraded",
        },
      ],
    });
    expect(JSON.stringify(body)).not.toContain(secret);
    expect(JSON.stringify(body)).not.toContain("raw_prompt");
  });

  it("records snapshot history on change or >=5m elapsed, prunes >30d, and queries /usage/limits/history", async () => {
    await h.admin.query("delete from usage_limit_snapshots");

    // Seed an old snapshot (>30 days) and a recent one (6 minutes ago, same used_percent).
    await h.admin.query(
      `insert into usage_limit_snapshots (provider_id, window_id, used_percent, recorded_at)
       values
         ('claude', 'five_hour', 10, now() - interval '31 days'),
         ('claude', 'five_hour', 25, now() - interval '6 minutes')`,
    );

    // Same used_percent (25) with >=5m elapsed -> appends a snapshot & prunes the 31d row.
    await claim({
      runtimes: [],
      usage_limits: {
        read_at: "2026-11-28T11:00:00Z",
        providers: [{ id: "claude", source: "cli-stream", windows: [{ id: "five_hour", used_percent: 25, window_minutes: 300 }] }],
      },
    });

    // Immediate repeat with same used_percent (25) -> does NOT append a duplicate snapshot.
    await claim({
      runtimes: [],
      usage_limits: {
        read_at: "2026-11-28T11:01:00Z",
        providers: [{ id: "claude", source: "cli-stream", windows: [{ id: "five_hour", used_percent: 25, window_minutes: 300 }] }],
      },
    });

    // Immediate repeat with changed used_percent (40) -> DOES append a snapshot.
    await claim({
      runtimes: [],
      usage_limits: {
        read_at: "2026-11-28T11:02:00Z",
        providers: [{ id: "claude", source: "cli-stream", windows: [{ id: "five_hour", used_percent: 40, window_minutes: 300 }] }],
      },
    });

    const hist = await h.app.inject({
      method: "GET",
      url: "/usage/limits/history?provider=claude&window=five_hour&hours=24",
      headers: { cookie },
    });
    expect(hist.statusCode).toBe(200);
    const points = hist.json().points as { provider_id: string; window_id: string; used_percent: number }[];
    expect(points.map((p) => p.used_percent)).toEqual([25, 25, 40]);

    // 31-day-old row was pruned.
    const oldCount = (await h.admin.query<{ n: number }>("select count(*)::int as n from usage_limit_snapshots where recorded_at < now() - interval '30 days'")).rows[0]!.n;
    expect(oldCount).toBe(0);

    // Clamps hours to 1..720 and rejects unknown providers.
    const badProvider = await h.app.inject({
      method: "GET",
      url: "/usage/limits/history?provider=unknown",
      headers: { cookie },
    });
    expect(badProvider.statusCode).toBe(400);
  });

  it("pauses and resumes providers, exposes paused_providers on GET /usage/limits, and auto-resumes on reset", async () => {
    const pastReset = new Date(Date.now() - 60_000).toISOString();
    const futureReset = new Date(Date.now() + 3_600_000).toISOString();

    const pauseRes = await h.app.inject({
      method: "POST",
      url: "/usage/limits/providers/claude/pause",
      headers: { cookie, origin: "http://localhost:7300" },
      payload: { auto_resume_at_reset: true, resets_at: futureReset },
    });
    expect(pauseRes.statusCode).toBe(200);
    expect(pauseRes.json()).toMatchObject({
      provider_id: "claude",
      paused: true,
      auto_resume_at_reset: true,
      resets_at: futureReset,
    });

    const limitsWithPause = (await get()).json();
    expect(limitsWithPause.paused_providers).toEqual([
      expect.objectContaining({ provider_id: "claude", paused: true, auto_resume_at_reset: true }),
    ]);

    const unpauseRes = await h.app.inject({
      method: "DELETE",
      url: "/usage/limits/providers/claude/pause",
      headers: { cookie, origin: "http://localhost:7300" },
    });
    expect(unpauseRes.statusCode).toBe(200);
    expect(unpauseRes.json()).toEqual({ provider_id: "claude", paused: false });
    expect((await get()).json().paused_providers).toBeUndefined();

    // Auto-resume at reset clears expired pauses when recordUsageLimits runs.
    await h.app.inject({
      method: "POST",
      url: "/usage/limits/providers/codex/pause",
      headers: { cookie, origin: "http://localhost:7300" },
      payload: { auto_resume_at_reset: true, resets_at: pastReset },
    });
    await claim({ runtimes: [], usage_limits: { read_at: new Date().toISOString(), providers: [] } });
    const rowsAfter = (await h.admin.query<{ n: number }>("select count(*)::int as n from provider_pauses where provider_id = 'codex'")).rows[0]!.n;
    expect(rowsAfter).toBe(0);
  });

  it("tells open views when a provider is paused, unpaused, or resumes at its reset", async () => {
    const sent: unknown[] = [];
    const on = (p: unknown) => sent.push(p);
    bus.on(RUNTIMES_EVENT, on);
    try {
      const pause = (resets_at: string) => h.app.inject({
        method: "POST", url: "/usage/limits/providers/claude/pause",
        headers: { cookie, origin: "http://localhost:7300" }, payload: { auto_resume_at_reset: true, resets_at },
      });
      expect((await pause(new Date(Date.now() + 3_600_000).toISOString())).statusCode).toBe(200);
      expect(sent).toHaveLength(1);
      const un = await h.app.inject({ method: "DELETE", url: "/usage/limits/providers/claude/pause", headers: { cookie, origin: "http://localhost:7300" } });
      expect(un.statusCode).toBe(200);
      expect(sent).toHaveLength(2);
      // A reading with no pause past its reset sends nothing; one that ends a pause sends a frame.
      await recordUsageLimits(h.db, { read_at: new Date().toISOString(), providers: [] });
      expect(sent).toHaveLength(2);
      expect((await pause(new Date(Date.now() - 60_000).toISOString())).statusCode).toBe(200);
      expect(sent).toHaveLength(3);
      await recordUsageLimits(h.db, { read_at: new Date().toISOString(), providers: [] });
      expect(sent).toHaveLength(4);
    } finally {
      bus.off(RUNTIMES_EVENT, on);
    }
  });

  it("returns /control-room/summary with scram, counts, lowest_reserve, providers, and local_inference", async () => {
    await claim({
      runtimes: [],
      usage_limits: {
        read_at: "2026-11-28T12:00:00Z",
        providers: [
          {
            id: "claude",
            source: "cli-stream",
            windows: [
              { id: "five_hour", used_percent: 30, resets_at: "2026-11-28T15:00:00Z" },
              { id: "seven_day", used_percent: 82, resets_at: "2026-12-01T00:00:00Z" },
            ],
          },
          {
            id: "codex",
            source: "cli-log",
            windows: [{ id: "five_hour", used_percent: 15, resets_at: "2026-11-28T16:00:00Z" }],
          },
        ],
        local_inference: {
          read_at: "2026-11-28T12:00:00Z",
          nodes: [{ engine: "omlx", status: "online", model_id: "qwen3-30b", tg_tps: 72.1 }],
        },
      },
    });

    const summaryRes = await h.app.inject({
      method: "GET",
      url: "/control-room/summary",
      headers: { cookie },
    });
    expect(summaryRes.statusCode).toBe(200);
    expect(summaryRes.json()).toEqual({
      read_at: "2026-11-28T12:00:00.000Z",
      scram: { active: false, drill: false },
      waiting_on_you: 0,
      active_runs: 0,
      held_cards: 0,
      lowest_reserve: {
        provider_id: "claude",
        window_id: "seven_day",
        remaining_percent: 18,
        resets_at: "2026-12-01T00:00:00.000Z",
      },
      providers: [
        {
          id: "claude",
          source: "cli-stream",
          windows: [
            { id: "five_hour", used_percent: 30, resets_at: "2026-11-28T15:00:00.000Z" },
            { id: "seven_day", used_percent: 82, resets_at: "2026-12-01T00:00:00.000Z" },
          ],
        },
        {
          id: "codex",
          source: "cli-log",
          windows: [{ id: "five_hour", used_percent: 15, resets_at: "2026-11-28T16:00:00.000Z" }],
        },
      ],
      local_inference: {
        read_at: "2026-11-28T12:00:00.000Z",
        nodes: [{ engine: "omlx", status: "online", model_id: "qwen3-30b", tg_tps: 72.1 }],
      },
    });
  });
});
