import { useEffect, useState } from "react";
import { liveFallback } from "../lib/live.js";
import { Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, explain } from "../api/client.js";
import type {
  ProviderPause,
  SubscriptionView,
  UsageCostSummary,
  UsageLimitsView,
  UsageProvider,
  UsageWindow,
} from "../api/types.js";
import {
  ago,
  allReservesDepleted,
  burnRateRatio,
  orderProviders,
  ownAge,
  providerName,
  readWindow,
  runsOutBefore,
  shortDuration,
  sortBySoonestToRunOut,
  sourceWords,
  spokenDuration,
  windowLabel,
  windowObservedAt,
  type Reading,
} from "../lib/usage-limits.js";
import { countSeats, deriveSeats, roomHeadline } from "../lib/seats.js";
import { seatCardId } from "./control-room/SeatStrip.js";
import { BurndownChart } from "./control-room/BurndownChart.js";
import { VendorBadge } from "./VendorBadge.js";

type SubscriptionProbe = SubscriptionView["probes"][number];
type SortMode = "lowest" | "soonest";

/** A clock that ticks every `ms` while the tab is visible, and catches up when it becomes visible again. */
function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => {
      if (!document.hidden) setNow(Date.now());
    };
    const id = window.setInterval(tick, ms);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [ms]);
  return now;
}

const TICKS = Array.from({ length: 11 }, (_, i) => i);

function readoutWords(r: Reading): string {
  if (r.state === "stale") return `was ${r.left}% left`;
  return r.state === "rejected" ? "limit reached" : `${r.left}% left`;
}

function stateWord(r: Reading): string | null {
  return r.state === "rejected" ? "Limit reached" : r.state === "critical" ? "Almost out" : r.state === "low" ? "Running low" : null;
}

function resetText(r: Reading): string {
  if (r.state === "stale") return "window has reset since this reading";
  return r.resetsInMs === null ? "reset time not reported" : `resets in ${shortDuration(r.resetsInMs)}`;
}

function ExpandableBurndown({
  provider,
  w,
  now,
  observedAt,
}: {
  provider: UsageProvider;
  w: UsageWindow;
  now: number;
  observedAt?: string;
}) {
  const [open, setOpen] = useState(false);
  const hours = w.window_minutes && w.window_minutes > 24 * 60 ? 168 : 24;
  const history = useQuery({
    queryKey: ["usage-limits-history", provider.id, w.id, hours],
    queryFn: () => api.usageLimitsHistory({ provider: provider.id, window: w.id, hours }),
    enabled: open,
  });

  const label = windowLabel(w);
  const name = providerName(provider.id);
  const r = readWindow(w, now, observedAt);

  // Compact inline Tide-Guide trajectory preview computed strictly from the current measured window.
  const elapsedFrac = r.timeLeft !== null ? Math.min(1, Math.max(0.06, 1 - r.timeLeft)) : 0.65;
  const nowX = 2 + elapsedFrac * 44;
  const curY = 2 + (1 - Math.min(100, Math.max(0, r.left)) / 100) * 12;
  const early = runsOutBefore(w, r);
  const projX = early !== null && r.timeLeft !== null && w.window_minutes
    ? Math.min(46, Math.max(nowX + 2, 2 + (1 - early / (w.window_minutes * 60_000)) * 44))
    : null;

  return (
    <div className="cr-bd-wrap">
      <button
        type="button"
        className="cr-bd-toggle"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <svg className="cr-bd-spark" viewBox="0 0 48 16" width="48" height="16" aria-hidden="true" focusable="false">
          <line x1="2" y1="2" x2="46" y2="14" className="cr-bd-spark-guide" />
          <path d={`M 2 2 L ${nowX.toFixed(1)} ${curY.toFixed(1)}`} fill="none" className={`cr-bd-spark-line tone-${r.tone}`} />
          {projX !== null && (
            <line x1={nowX} y1={curY} x2={projX} y2="14" className="cr-bd-spark-proj" />
          )}
          <circle cx={nowX} cy={curY} r="2" className={`cr-bd-spark-dot tone-${r.tone}`} />
        </svg>
        <span>{open ? "Hide burndown curve" : `Burndown curve (${name} ${label})`}</span>
      </button>
      {open && (
        <div className="cr-bd-panel">
          {history.isError ? (
            <p className="muted small">History unavailable — showing live point.</p>
          ) : null}
          <BurndownChart
            providerName={name}
            windowLabel={label}
            window={w}
            points={history.data?.points ?? []}
            now={now}
            observedAt={observedAt ?? null}
          />
        </div>
      )}
    </div>
  );
}

function Meter({ provider, w, now, readAt }: { provider: UsageProvider; w: UsageWindow; now: number; readAt: string | undefined }) {
  const observedAt = windowObservedAt(w, provider, readAt);
  const r = readWindow(w, now, observedAt);
  const own = ownAge(w, provider, readAt, now);
  const label = windowLabel(w);
  const early = runsOutBefore(w, r);
  const rate = burnRateRatio(w, r);
  const paceAhead = early !== null;
  const word = stateWord(r);
  const spoken =
    r.state === "stale"
      ? "reading is out of date, the window has reset since it was recorded"
      : `${r.state === "rejected" ? "limit reached" : `${r.left} percent left`}${r.resetsInMs === null ? "" : `, resets in ${spokenDuration(r.resetsInMs)}`}`;
  return (
    <div className={`cr-row tone-${r.tone}${r.stale ? " is-stale" : ""}`}>
      <div className="cr-row-label">
        <span>{label}</span>
        {word && <span className="cr-state">{word}</span>}
      </div>
      <div className="cr-gauge">
        <div
          className="cr-track"
          role="meter"
          aria-label={`${providerName(provider.id)} ${label}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={r.left}
          aria-valuetext={spoken}
        >
          <div className="cr-fill" style={{ width: `${r.left}%` }} />
          {r.timeLeft !== null && !r.stale && (
            <div className="cr-pace" style={{ left: `${(r.timeLeft * 100).toFixed(2)}%` }} title="Time left in this window" />
          )}
        </div>
        <div className="cr-scale" aria-hidden="true">
          {TICKS.map((i) => (
            <span key={i} className={i % 5 === 0 ? "major" : undefined} style={{ left: `${i * 10}%` }} />
          ))}
        </div>
      </div>
      <div className="cr-readout">
        <span className="cr-big mono">{readoutWords(r)}</span>
        <span className="cr-reset mono">{resetText(r)}</span>
        {rate !== null && rate >= 1.1 && !r.stale && (
          <span className="cr-burn-rate mono">Burn rate {rate.toFixed(1)}×</span>
        )}
        {own && <span className="cr-reset mono cr-own-age">{own}</span>}
      </div>
      {paceAhead && r.tone !== "stuck" && (
        <p className="cr-pace-note">ahead of pace: runs out about {shortDuration(early)} before reset</p>
      )}
      {!r.stale && <ExpandableBurndown provider={provider} w={w} now={now} {...(observedAt ? { observedAt } : {})} />}
    </div>
  );
}

function ProviderGroup({
  p,
  now,
  readAt,
  pauseInfo,
  onTogglePause,
  pausePending,
  pauseError,
}: {
  p: UsageProvider;
  now: number;
  readAt: string | undefined;
  pauseInfo: ProviderPause | undefined;
  onTogglePause: (p: UsageProvider, currentlyPaused: boolean, nextResetIso?: string) => void;
  pausePending: boolean;
  pauseError: string | null;
}) {
  const name = providerName(p.id);
  const when = p.observed_at ? ago(p.observed_at, now) : null;
  const fresh = p.source === "codexbar" && !when ? "from CodexBar" : `${when ? `as of ${when}, ` : ""}from ${sourceWords(p)}`;

  // Determine whether any live window is burning ahead of pace or running low/stuck, plus soonest future reset.
  let burningAhead = false;
  let soonestResetIso: string | undefined;
  let soonestResetMs = Infinity;
  let needsAttention = false;

  for (const w of p.windows) {
    const r = readWindow(w, now, windowObservedAt(w, p, readAt));
    if (r.stale) continue;
    if (runsOutBefore(w, r) !== null) burningAhead = true;
    if (r.tone !== "ok") needsAttention = true;
    if (w.resets_at) {
      const ms = Date.parse(w.resets_at);
      if (Number.isFinite(ms) && ms > now && ms < soonestResetMs) {
        soonestResetMs = ms;
        soonestResetIso = w.resets_at;
      }
    }
  }

  const isPaused = Boolean(pauseInfo?.paused);
  const showPaceControls = isPaused || burningAhead || needsAttention;

  return (
    <section id={seatCardId(p.id)} tabIndex={-1} className={`cr-provider${isPaused ? " is-paused" : ""}`} aria-label={`${name} limits`}>
      <header className="cr-provider-head">
        <h3>{name}</h3>
        <VendorBadge provider={p.id} />
        {p.plan && <span className="mono cr-plan">{p.plan}</span>}
        {isPaused && <span className="tag cr-paused-tag">Paused</span>}
        <span className="muted small cr-fresh">{fresh}</span>
      </header>
      {p.windows.length === 0 ? (
        <p className="muted small">No windows reported.</p>
      ) : (
        p.windows.map((w, i) => <Meter key={`${w.id}-${i}`} provider={p} w={w} now={now} readAt={readAt} />)
      )}
      {showPaceControls && (
        <div className="cr-pace-actions">
          {burningAhead && !isPaused && (
            <span className="cr-burn-flag small">Burn rate ahead of refueling schedule</span>
          )}
          {isPaused && (
            <span className="cr-burn-flag small">
              New runs paused
              {pauseInfo?.resets_at && Number.isFinite(Date.parse(pauseInfo.resets_at))
                ? ` until refueling (${shortDuration(Math.max(0, Date.parse(pauseInfo.resets_at) - now))})`
                : ""}
            </span>
          )}
          <div className="cr-pace-buttons">
            <button
              type="button"
              className="btn small"
              disabled={pausePending}
              onClick={() => onTogglePause(p, isPaused, soonestResetIso)}
            >
              {isPaused ? "Resume new runs" : "Pause new runs"}
            </button>
            <Link to="/agents" className="btn small">
              Shift seat
            </Link>
          </div>
          {pauseError && (
            <p className="error small" role="alert">
              {pauseError}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/** The harnesses Control Rod reads itself. They always get a card, so a fresh install shows them before any reading. */
const NATIVE = ["claude", "codex"] as const;
type NativeId = (typeof NATIVE)[number];

const WAIT_WORDS: Record<NativeId, string> = {
  claude: "Claude Code reports its limits only while it works. Numbers appear here once a Claude run that Control Rod makes reports them.",
  codex: "Codex records its limits in its own session log. Numbers appear here once a Codex session on this machine records them.",
};

function waitingText(id: NativeId, probe: SubscriptionProbe | undefined): { state: string; detail: string } {
  if (probe && !probe.installed) return { state: "Not found on this machine", detail: `Install ${providerName(id)} and sign in to see its limits here.` };
  if (probe?.auth === "signed-out") return { state: "Not signed in", detail: `Run ${id} in a terminal and sign in. ${WAIT_WORDS[id]}` };
  return { state: probe?.auth === "signed-in" ? "Signed in, no reading yet" : "No reading yet", detail: WAIT_WORDS[id] };
}

/** A card for a built-in harness that has no reading yet: says whether it was found and signed in, and when numbers arrive. */
function WaitingGroup({ id, probe }: { id: NativeId; probe: SubscriptionProbe | undefined }) {
  const name = providerName(id);
  const { state, detail } = waitingText(id, probe);
  return (
    <section id={seatCardId(id)} tabIndex={-1} className="cr-provider cr-waiting" aria-label={`${name} limits`}>
      <header className="cr-provider-head">
        <h3>{name}</h3>
        <VendorBadge provider={id} />
        <span className="muted small cr-fresh">{state}</span>
      </header>
      <p className="muted small">{detail}</p>
    </section>
  );
}

function CostSummaryStrip({ cost }: { cost: UsageCostSummary }) {
  return (
    <div className="cr-cost-strip" aria-label="CodexBar spend summary">
      <span className="cr-cost-title mono">CODEXBAR SPEND</span>
      {cost.today_usd !== undefined && (
        <span className="mono small">Today: ${cost.today_usd.toFixed(2)}</span>
      )}
      {cost.last_30d_usd !== undefined && (
        <span className="mono small">30d: ${cost.last_30d_usd.toFixed(2)}</span>
      )}
      {cost.cache_read_ratio !== undefined && (
        <span className="mono small">Cache read: {Math.round(cost.cache_read_ratio * 100)}%</span>
      )}
    </div>
  );
}

const CODEXBAR_URL = "https://github.com/steipete/CodexBar";

/** Whether this browser runs on macOS, where CodexBar runs. Control Rod runs locally, so this is usually the daemon's machine too. */
const onMac = () => typeof navigator !== "undefined" && /Mac/.test(navigator.platform);

/** What the engine adds, and which harnesses still report nothing. */
function EngineLine({ engine, silent }: { engine: UsageLimitsView["engine"]; silent: UsageProvider[] }) {
  return (
    <div className="cr-engine muted small">
      {engine?.found ? (
        <p>Using CodexBar{engine.version ? ` ${engine.version}` : ""} for the other tools.</p>
      ) : (
        <p>
          Limits for Cursor, Copilot, Gemini, Grok and 12 more come from{" "}
          <a href={CODEXBAR_URL} target="_blank" rel="noreferrer">
            CodexBar
          </a>
          , a free open-source usage tracker (MIT). Install it and Control Rod reads its numbers; CodexBar signs in to each tool itself, Control Rod never sees a token.
          {!onMac() && " CodexBar is built for macOS, so on other systems these limits may stay unreported."}
        </p>
      )}
      {silent.length > 0 && <p>Not reported: {silent.map((p) => providerName(p.id)).join(", ")}.</p>}
    </div>
  );
}

/** The usage-limits module: each agent subscription's windows as fuel reserve gauges, with pace & burndown. */
export function UsageLimits() {
  const qc = useQueryClient();
  const [sortMode, setSortMode] = useState<SortMode>("lowest");
  const [pauseErrors, setPauseErrors] = useState<Record<string, string>>({});

  const q = useQuery({ queryKey: ["usage-limits"], queryFn: api.usageLimits, refetchInterval: () => liveFallback(60_000), refetchIntervalInBackground: false });
  // Shared with the agents roster. Fetched only while a built-in harness has no reading, to say whether it was found and signed in.
  const needsProbe =
    q.isSuccess &&
    NATIVE.some((id) => !q.data.providers.some((p) => p.id === id && p.source !== "none" && p.windows.length > 0));
  const subs = useQuery<SubscriptionView>({ queryKey: ["subscriptions"], queryFn: api.subscriptions, enabled: needsProbe });
  const now = useNow(30_000);

  const pauseMutation = useMutation({
    mutationFn: async ({ providerId, pause, resetsAt }: { providerId: string; pause: boolean; resetsAt?: string }) => {
      if (pause) {
        return api.pauseUsageProvider(providerId, {
          auto_resume_at_reset: true,
          ...(resetsAt ? { resets_at: resetsAt } : {}),
        });
      }
      return api.unpauseUsageProvider(providerId);
    },
    onSuccess: (_res, vars) => {
      setPauseErrors((prev) => {
        const next = { ...prev };
        delete next[vars.providerId];
        return next;
      });
      void qc.invalidateQueries({ queryKey: ["usage-limits"] });
      void qc.invalidateQueries({ queryKey: ["control-room-summary"] });
    },
    onError: (err, vars) => {
      setPauseErrors((prev) => ({
        ...prev,
        [vars.providerId]: explain(err, "Could not update provider pause state."),
      }));
    },
  });

  if (q.isError) {
    return (
      <p className="error" role="alert">
        Usage limits could not be loaded.
      </p>
    );
  }
  if (q.data === undefined) return <p className="muted">Loading</p>;

  // A built-in harness counts as reporting only with at least one window; otherwise it gets a waiting card.
  const isNative = (id: string) => (NATIVE as readonly string[]).includes(id);
  const reportingRaw = q.data.providers.filter((p) => p.source !== "none" && !(isNative(p.id) && p.windows.length === 0));
  const reporting =
    sortMode === "soonest"
      ? sortBySoonestToRunOut(reportingRaw, now, q.data.read_at)
      : orderProviders(reportingRaw, now);

  const readingIds = new Set(reporting.map((p) => p.id));
  const waiting = NATIVE.filter((id) => !readingIds.has(id));
  const silent = q.data.providers.filter((p) => p.source === "none" && !isNative(p.id));
  const probeOf = (id: string) => subs.data?.probes.find((p) => p.id === id);
  const hasReadings = q.data.reported && reporting.some((p) => p.windows.length > 0);
  const depletedAll = hasReadings && allReservesDepleted(reporting, now);
  const pausesByProvider = new Map((q.data.paused_providers ?? []).map((p) => [p.provider_id, p]));
  // What is true of the whole room: one state per seat, the same as the seat strip and the top-bar chip.
  const seats = deriveSeats({ providers: q.data.providers, now, readAt: q.data.read_at, pausedIds: new Set(pausesByProvider.keys()) });
  const room = countSeats(seats);
  const warm = room.out > 0 || room.low > 0;

  const onTogglePause = (p: UsageProvider, currentlyPaused: boolean, nextResetIso?: string) => {
    pauseMutation.mutate({
      providerId: p.id,
      pause: !currentlyPaused,
      ...(nextResetIso ? { resetsAt: nextResetIso } : {}),
    });
  };

  return (
    <div className="cr-usage">
      <div className="cr-usage-head">
        {hasReadings ? (
          <p className={`cr-summary${warm ? " warm" : ""}${room.allOut ? " all-out" : ""}${room.withReading === 0 ? " muted" : ""}`}>
            {room.withReading === 0
              ? "No current readings: every window has reset since it was read."
              : roomHeadline(seats)}
          </p>
        ) : (
          <p className="cr-summary">No readings yet.</p>
        )}
        {hasReadings && (
          <div className="cr-seg" role="group" aria-label="Sort providers">
            <button
              type="button"
              className={`cr-seg-btn${sortMode === "lowest" ? " active" : ""}`}
              aria-pressed={sortMode === "lowest"}
              onClick={() => setSortMode("lowest")}
            >
              Lowest reserve
            </button>
            <button
              type="button"
              className={`cr-seg-btn${sortMode === "soonest" ? " active" : ""}`}
              aria-pressed={sortMode === "soonest"}
              onClick={() => setSortMode("soonest")}
            >
              Soonest to run out
            </button>
          </div>
        )}
      </div>

      {depletedAll && (
        <div className="cr-depleted-banner" role="alert">
          <p className="cr-depleted-title mono">ALL RESERVES DEPLETED</p>
          <p className="small">
            Every reporting cloud provider is at 0% fuel reserve or rejecting runs. New cloud work is held until refueling, or{" "}
            <Link to="/agents">shift a seat</Link> to an on-site generator.
          </p>
        </div>
      )}

      {q.data.cost_summary && <CostSummaryStrip cost={q.data.cost_summary} />}

      <div className="cr-providers">
        {reporting.map((p) => (
          <ProviderGroup
            key={p.id}
            p={p}
            now={now}
            readAt={q.data.read_at}
            pauseInfo={pausesByProvider.get(p.id)}
            onTogglePause={onTogglePause}
            pausePending={pauseMutation.isPending && pauseMutation.variables?.providerId === p.id}
            pauseError={pauseErrors[p.id] ?? null}
          />
        ))}
        {waiting.map((id) => (
          <WaitingGroup key={id} id={id} probe={probeOf(id)} />
        ))}
      </div>
      {hasReadings && (
        <p className="muted small cr-key">
          Fuel reserve bar: reserve left. Pace line: share of the window still to come before refueling.
        </p>
      )}
      <EngineLine engine={q.data.engine} silent={silent} />
    </div>
  );
}
