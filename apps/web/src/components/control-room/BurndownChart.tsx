import { useMemo } from "react";
import type { UsageLimitSnapshotPoint, UsageWindow } from "../../api/types.js";
import { readWindow, shortDuration } from "../../lib/usage-limits.js";

export interface BurndownChartProps {
  providerName: string;
  windowLabel: string;
  window: UsageWindow;
  points: UsageLimitSnapshotPoint[];
  now: number;
  observedAt?: string | null;
}

const W = 440;
const H = 128;
const PAD_L = 34;
const PAD_R = 14;
const PAD_T = 12;
const PAD_B = 22;
const PLOT_W = W - PAD_L - PAD_R;
const PLOT_H = H - PAD_T - PAD_B;

const xFor = (frac: number) => PAD_L + Math.min(1, Math.max(0, frac)) * PLOT_W;
const yFor = (reservePct: number) => PAD_T + (1 - Math.min(100, Math.max(0, reservePct)) / 100) * PLOT_H;

/**
 * Tide Guide-inspired SVG burndown curve: actual reserve vs diagonal even-use guide,
 * a vertical "now" marker, and a dashed projected exhaustion marker when burning faster than time.
 */
export function BurndownChart({
  providerName,
  windowLabel,
  window: w,
  points,
  now,
  observedAt,
}: BurndownChartProps) {
  const chart = useMemo(() => {
    const r = readWindow(w, now, observedAt);
    const resetMs = w.resets_at ? Date.parse(w.resets_at) : NaN;
    const durationMs = w.window_minutes ? w.window_minutes * 60_000 : NaN;
    const hasWindowBounds = Number.isFinite(resetMs) && Number.isFinite(durationMs) && durationMs > 0;

    // Fallback bounds when window_minutes is absent: use snapshot span or last 24h ending at now.
    const pointTimes = points
      .map((p) => Date.parse(p.recorded_at))
      .filter((t) => Number.isFinite(t));
    const minPt = pointTimes.length > 0 ? Math.min(...pointTimes) : now - 6 * 3_600_000;
    const startMs = hasWindowBounds ? resetMs - durationMs : Math.min(minPt, now - 60_000);
    const endMs = hasWindowBounds ? resetMs : Math.max(now, minPt + 60_000);
    const spanMs = Math.max(60_000, endMs - startMs);

    const fracAt = (t: number) => Math.min(1, Math.max(0, (t - startMs) / spanMs));
    const nowFrac = fracAt(now);

    const filtered = points
      .map((p) => ({ t: Date.parse(p.recorded_at), left: Math.min(100, Math.max(0, 100 - p.used_percent)) }))
      .filter((p) => Number.isFinite(p.t) && p.t >= startMs && p.t <= endMs)
      .sort((a, b) => a.t - b.t);

    // Ensure current live reading is anchored at observedAt/now if no recent point matches it.
    const anchorMs = observedAt && Number.isFinite(Date.parse(observedAt)) ? Math.min(now, Date.parse(observedAt)) : now;
    const series = filtered.slice();
    if (series.length === 0 || Math.abs(series[series.length - 1]!.t - anchorMs) > 30_000) {
      series.push({ t: Math.max(startMs, Math.min(endMs, anchorMs)), left: r.left });
    }
    if (series.length === 1) {
      series.unshift({ t: startMs, left: 100 });
    }

    const linePath = series
      .map((pt, i) => `${i === 0 ? "M" : "L"}${xFor(fracAt(pt.t)).toFixed(1)} ${yFor(pt.left).toFixed(1)}`)
      .join(" ");

    // Projected exhaustion when ahead of pace: linear extrapolation from current burn rate.
    let exhaustX: number | null = null;
    let exhaustInMs: number | null = null;
    if (!r.stale && hasWindowBounds && r.paceLeftMs !== null) {
      const elapsed = durationMs - r.paceLeftMs;
      if (elapsed >= durationMs * 0.05 && w.used_percent > 0 && r.left > 0) {
        const outAfter = (r.left / w.used_percent) * elapsed;
        const outAtMs = Math.min(now, anchorMs) + outAfter;
        if (outAtMs < endMs - 60_000) {
          exhaustX = xFor(fracAt(outAtMs));
          exhaustInMs = Math.max(0, outAtMs - now);
        }
      }
    }

    const curPt = series[series.length - 1]!;
    const curX = xFor(fracAt(curPt.t));
    const curY = yFor(curPt.left);

    return {
      r,
      hasWindowBounds,
      nowX: xFor(nowFrac),
      curX,
      curY,
      linePath,
      exhaustX,
      exhaustInMs,
      pointCount: filtered.length,
    };
  }, [w, points, now, observedAt]);

  const titleId = `burndown-${providerName.replace(/[^a-z0-9]+/gi, "-")}-${w.id}`;

  return (
    <div className="cr-burndown">
      <div className="cr-burndown-meta">
        <span className="cr-burndown-caption">
          Reserve trajectory ({chart.pointCount > 0 ? `${chart.pointCount} snapshots` : "current reading"})
        </span>
        {chart.exhaustInMs !== null && (
          <span className="cr-burndown-warn mono">
            Projected exhaustion in {shortDuration(chart.exhaustInMs)}
          </span>
        )}
      </div>
      <svg
        className="cr-burndown-svg"
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-labelledby={titleId}
        focusable="false"
      >
        <title id={titleId}>
          {`${providerName} ${windowLabel} fuel reserve burndown curve, currently ${chart.r.left}% left${
            chart.exhaustInMs !== null ? `, projected exhaustion in ${shortDuration(chart.exhaustInMs)}` : ""
          }`}
        </title>

        {/* Horizontal reserve rules (100%, 50%, 20%, 0%) */}
        {[100, 50, 20, 0].map((pct) => {
          const y = yFor(pct);
          return (
            <g key={pct}>
              <line
                x1={PAD_L}
                y1={y}
                x2={W - PAD_R}
                y2={y}
                className={pct === 20 ? "cr-bd-rule-low" : "cr-bd-rule"}
              />
              <text x={PAD_L - 6} y={y + 3} textAnchor="end" className="cr-bd-axis">
                {pct}%
              </text>
            </g>
          );
        })}

        {/* Diagonal even-use guide (100% -> 0% over the window) */}
        {chart.hasWindowBounds && (
          <line
            x1={xFor(0)}
            y1={yFor(100)}
            x2={xFor(1)}
            y2={yFor(0)}
            className="cr-bd-guide"
          />
        )}

        {/* Dashed projected exhaustion segment & vertical marker */}
        {chart.exhaustX !== null && (
          <>
            <line
              x1={chart.curX}
              y1={chart.curY}
              x2={chart.exhaustX}
              y2={yFor(0)}
              className="cr-bd-proj"
            />
            <line
              x1={chart.exhaustX}
              y1={PAD_T}
              x2={chart.exhaustX}
              y2={H - PAD_B}
              className="cr-bd-exhaust"
            />
            <circle cx={chart.exhaustX} cy={yFor(0)} r={3} className="cr-bd-exhaust-dot" />
          </>
        )}

        {/* Actual reserve curve */}
        <path d={chart.linePath} fill="none" className={`cr-bd-line tone-${chart.r.tone}`} />
        <circle cx={chart.curX} cy={chart.curY} r={3.5} className={`cr-bd-dot tone-${chart.r.tone}`} />

        {/* "Now" marker */}
        <line x1={chart.nowX} y1={PAD_T - 2} x2={chart.nowX} y2={H - PAD_B + 2} className="cr-bd-now" />
        <text x={chart.nowX} y={H - 6} textAnchor="middle" className="cr-bd-now-label">
          NOW
        </text>
        {chart.hasWindowBounds && (
          <text x={W - PAD_R} y={H - 6} textAnchor="end" className="cr-bd-axis">
            REFUEL
          </text>
        )}
      </svg>
    </div>
  );
}
