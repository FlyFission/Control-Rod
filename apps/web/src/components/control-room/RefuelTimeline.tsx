import { useMemo, useState } from "react";
import type { ActiveRunSummary, UsageProvider } from "../../api/types.js";
import { providerName, readWindow, shortDuration, windowLabel, windowObservedAt } from "../../lib/usage-limits.js";

export interface RefuelTimelineProps {
  providers: UsageProvider[];
  activeRuns: ActiveRunSummary[] | undefined;
  now: number;
  readAt?: string | null;
}

type Horizon = "24h" | "7d";

interface TimelineMarker {
  key: string;
  label: string;
  sublabel: string;
  atMs: number;
  kind: "refuel" | "held-resume";
  tone: "ok" | "needs" | "stuck";
}

/**
 * Flighty-style horizontal 24h / 7d timeline plotting every seated provider's refueling
 * timestamp alongside markers for held cards that will auto-resume at reset.
 */
export function RefuelTimeline({ providers, activeRuns, now, readAt }: RefuelTimelineProps) {
  const [horizon, setHorizon] = useState<Horizon>("24h");
  const spanMs = horizon === "24h" ? 24 * 3_600_000 : 7 * 24 * 3_600_000;

  const { inHorizon, later } = useMemo(() => {
    const markers: TimelineMarker[] = [];
    const providerResetMap = new Map<string, number>();

    for (const p of providers) {
      if (p.source === "none") continue;
      for (const w of p.windows) {
        const r = readWindow(w, now, windowObservedAt(w, p, readAt));
        if (r.stale || !w.resets_at) continue;
        const resetMs = Date.parse(w.resets_at);
        if (!Number.isFinite(resetMs) || resetMs <= now) continue;
        const prev = providerResetMap.get(p.id);
        if (!prev || resetMs < prev) providerResetMap.set(p.id, resetMs);
        markers.push({
          key: `refuel-${p.id}-${w.id}`,
          label: `${providerName(p.id)} · ${windowLabel(w)}`,
          sublabel: `Refueling in ${shortDuration(resetMs - now)} (${r.left}% left)`,
          atMs: resetMs,
          kind: "refuel",
          tone: r.tone,
        });
      }
    }

    for (const run of activeRuns ?? []) {
      if (run.status === "queued" && run.waiting_cause === "usage-limit") {
        const resetMs = providerResetMap.get(run.runtime.provider);
        if (resetMs !== undefined) {
          markers.push({
            key: `resume-${run.id}`,
            label: `${run.title || run.package_id} auto-resumes`,
            sublabel: `${providerName(run.runtime.provider)} reset in ${shortDuration(resetMs - now)}`,
            atMs: resetMs,
            kind: "held-resume",
            tone: "needs",
          });
        }
      }
    }

    markers.sort((a, b) => a.atMs - b.atMs);
    const inH = markers.filter((m) => m.atMs - now <= spanMs);
    const outH = markers.filter((m) => m.atMs - now > spanMs);
    return { inHorizon: inH, later: outH };
  }, [providers, activeRuns, now, readAt, spanMs]);

  const ticks = horizon === "24h" ? [0, 6, 12, 18, 24] : [0, 1, 3, 5, 7];
  const tickLabel = (v: number) => (v === 0 ? "NOW" : horizon === "24h" ? `+${v}h` : `+${v}d`);

  return (
    <div className="cr-timeline">
      <div className="cr-timeline-bar">
        <span className="muted small">
          {inHorizon.length === 0
            ? `No scheduled refuelings inside ${horizon}.`
            : `${inHorizon.length} scheduled ${inHorizon.length === 1 ? "event" : "events"} within ${horizon}`}
        </span>
        <div className="cr-seg" role="group" aria-label="Timeline horizon">
          {(["24h", "7d"] as const).map((h) => (
            <button
              key={h}
              type="button"
              className={`cr-seg-btn${horizon === h ? " active" : ""}`}
              aria-pressed={horizon === h}
              onClick={() => setHorizon(h)}
            >
              {h}
            </button>
          ))}
        </div>
      </div>

      <div className="cr-tl-track-wrap">
        <div
          className="cr-tl-track"
          data-has-events={inHorizon.length > 0 ? "true" : undefined}
          data-has-held={inHorizon.some((m) => m.kind === "held-resume") ? "true" : undefined}
          aria-hidden="true"
        >
          <span className={`cr-tl-now${inHorizon.length > 0 ? " is-live" : ""}`} style={{ left: "0%" }} />
          {inHorizon.map((m) => {
            const pct = Math.min(98, Math.max(2, ((m.atMs - now) / spanMs) * 100));
            return (
              <span
                key={m.key}
                className={`cr-tl-pip kind-${m.kind} tone-${m.tone}`}
                style={{ left: `${pct.toFixed(1)}%` }}
                title={`${m.label} — ${m.sublabel}`}
              />
            );
          })}
        </div>
        <div className="cr-tl-axis" aria-hidden="true">
          {ticks.map((t) => {
            const max = horizon === "24h" ? 24 : 7;
            const left = (t / max) * 100;
            return (
              <span key={t} className="mono" style={{ left: `${left}%` }}>
                {tickLabel(t)}
              </span>
            );
          })}
        </div>
      </div>

      {inHorizon.length > 0 && (
        <ul className="cr-tl-list">
          {inHorizon.map((m) => (
            <li key={m.key} className={`cr-tl-item kind-${m.kind} tone-${m.tone}`}>
              <span className="cr-tl-dot" aria-hidden="true" />
              <span className="cr-tl-name">{m.label}</span>
              <span className="cr-tl-time mono">{m.sublabel}</span>
            </li>
          ))}
        </ul>
      )}

      {later.length > 0 && (
        <p className="muted small cr-tl-later">
          Beyond {horizon}: {later.length} later {later.length === 1 ? "refueling" : "refuelings"} ({later[0]!.label} — {later[0]!.sublabel}).
        </p>
      )}
    </div>
  );
}
