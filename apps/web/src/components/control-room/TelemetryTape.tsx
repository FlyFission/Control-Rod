import { useEffect, useMemo, useState } from "react";
import type { ActiveRunSummary, LocalInferenceReport, UsageProvider } from "../../api/types.js";
import { providerName, readWindow, shortDuration, windowLabel, windowObservedAt } from "../../lib/usage-limits.js";

export interface TelemetryTapeProps {
  activeRuns: ActiveRunSummary[] | undefined;
  providers: UsageProvider[];
  localInference: LocalInferenceReport | null | undefined;
  readAt: string | null | undefined;
  now: number;
}

interface TapeEntry {
  key: string;
  tag: string;
  text: string;
  tone: "ok" | "needs" | "stuck";
}

const ROLE_TAG: Record<ActiveRunSummary["role"], string> = {
  intake: "INTAKE",
  author: "AUTHOR",
  "pre-check": "CHECK",
  "requirements-preparer": "REQ",
  "technical-preparer": "TECH",
};

/**
 * Quiet 1-line live telemetry bus strip summarizing real measured plant signals:
 * active runs, local generator throughput, held queue items, and soonest refueling.
 */
export function TelemetryTape({ activeRuns, providers, localInference, readAt, now }: TelemetryTapeProps) {
  const [index, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);

  const entries = useMemo<TapeEntry[]>(() => {
    const list: TapeEntry[] = [];

    const running = (activeRuns ?? []).filter((r) => r.status === "running");
    for (const run of running) {
      const target = run.title || run.package_id;
      const detail = run.label ? ` — ${run.label}` : "";
      list.push({
        key: `run-${run.id}`,
        tag: ROLE_TAG[run.role] ?? "RUN",
        text: `${providerName(run.runtime.provider)} on ${target}${detail}`,
        tone: "ok",
      });
    }

    for (const node of localInference?.nodes ?? []) {
      if (node.status === "offline") continue;
      const parts: string[] = [node.engine === "omlx" ? "oMLX" : "Local"];
      if (node.tg_tps !== undefined) parts.push(`${node.tg_tps.toFixed(1)} tok/s`);
      if (node.kv_cache_hit_ratio !== undefined) parts.push(`KV ${Math.round(node.kv_cache_hit_ratio * 100)}%`);
      if (node.active_streams !== undefined && node.active_streams > 0) {
        parts.push(`${node.active_streams} ${node.active_streams === 1 ? "stream" : "streams"}`);
      }
      list.push({
        key: `gen-${node.engine}-${node.model_id ?? "local"}`,
        tag: "GEN",
        text: parts.join(" · "),
        tone: node.status === "degraded" ? "needs" : "ok",
      });
    }

    const held = (activeRuns ?? []).filter((r) => r.status === "queued" && r.waiting_cause === "usage-limit");
    for (const run of held) {
      list.push({
        key: `hold-${run.id}`,
        tag: "HOLD",
        text: `${run.title || run.package_id} waiting on ${providerName(run.runtime.provider)} reset`,
        tone: "needs",
      });
    }

    let soonest: { label: string; ms: number; tone: "ok" | "needs" | "stuck" } | null = null;
    for (const p of providers) {
      if (p.source === "none") continue;
      for (const w of p.windows) {
        const r = readWindow(w, now, windowObservedAt(w, p, readAt ?? undefined));
        if (r.stale || r.resetsInMs === null || r.resetsInMs <= 0) continue;
        if (!soonest || r.resetsInMs < soonest.ms) {
          soonest = {
            label: `${providerName(p.id)} ${windowLabel(w).toLowerCase()}`,
            ms: r.resetsInMs,
            tone: r.tone,
          };
        }
      }
    }
    if (soonest) {
      list.push({
        key: "refuel-next",
        tag: "REFUEL",
        text: `${soonest.label} resets in ${shortDuration(soonest.ms)}`,
        tone: soonest.tone,
      });
    }

    return list;
  }, [activeRuns, providers, localInference, readAt, now]);

  const count = entries.length;
  const active = (activeRuns ?? []).some((r) => r.status === "running") ||
    (localInference?.nodes ?? []).some((n) => n.status !== "offline" && (n.tg_tps ?? 0) > 0);

  useEffect(() => {
    if (count <= 1 || paused) return;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const id = window.setInterval(() => {
      if (!document.hidden) setIndex((i) => (i + 1) % count);
    }, 5500);
    return () => window.clearInterval(id);
  }, [count, paused]);

  const current = count > 0 ? entries[index % count]! : null;
  const syncLabel = readAt && Number.isFinite(Date.parse(readAt))
    ? new Date(Date.parse(readAt)).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    : null;

  return (
    <div
      className="cr-tape"
      data-active={active ? "true" : "false"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      aria-label="Live telemetry bus"
    >
      <span className="cr-tape-lead mono">
        <span className={`cr-tape-pulse${active ? " is-live" : ""}`} aria-hidden="true" />
        BUS
      </span>
      <div className="cr-tape-track">
        {current ? (
          <span key={current.key} className={`cr-tape-entry tone-${current.tone}`}>
            <span className={`cr-tape-tag mono tone-${current.tone}`}>{current.tag}</span>
            <span className="cr-tape-text">{current.text}</span>
          </span>
        ) : (
          <span className="cr-tape-entry muted">
            <span className="cr-tape-tag mono">IDLE</span>
            <span className="cr-tape-text">All telemetry channels quiet</span>
          </span>
        )}
      </div>
      <div className="cr-tape-meta mono">
        {count > 1 && (
          <button
            type="button"
            className="cr-tape-step"
            onClick={() => setIndex((i) => (i + 1) % count)}
            aria-label={`${(index % count) + 1}/${count} — Next telemetry signal`}
            title="Cycle telemetry bus"
          >
            {(index % count) + 1}/{count}
          </button>
        )}
        {syncLabel && <span className="cr-tape-sync muted">SYNC {syncLabel}</span>}
      </div>
    </div>
  );
}
