import type { CSSProperties } from "react";

export interface TelemetryBackdropProps {
  /** Number of currently executing runs. */
  activeRuns: number;
  /** Measured local inference decode throughput (tok/s), or 0 when idle/absent. */
  localTps: number;
  /** Overall plant alarm tone. */
  tone: "ok" | "needs" | "stuck";
}

/**
 * Low-contrast schematic conduit backdrop behind the Control Room instrument rack.
 * Strictly data-driven (design/references/screens.md): signal pulses travel along the
 * bus lines only while runs or local inference are active, scaled to measured load,
 * and halt when idle, under reduced motion, or in a hidden tab.
 */
export function TelemetryBackdrop({ activeRuns, localTps, tone }: TelemetryBackdropProps) {
  const flowing = activeRuns > 0 || localTps > 0;
  // Faster throughput shortens the transit cycle, clamped so motion stays calm and non-distracting.
  const durationSec = Math.max(5.5, Math.min(18, 16 - activeRuns * 1.8 - localTps / 18));
  const style = {
    "--cr-flow-dur": `${durationSec.toFixed(1)}s`,
  } as CSSProperties;

  return (
    <div
      className={`cr-backdrop tone-${tone}`}
      data-flowing={flowing ? "true" : "false"}
      style={style}
      aria-hidden="true"
    >
      <svg className="cr-backdrop-svg" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMin slice" focusable="false">
        <defs>
          <pattern id="cr-bus-grid" width="48" height="48" patternUnits="userSpaceOnUse">
            <path d="M 48 0 L 0 0 0 48" fill="none" className="cr-bg-grid-line" />
          </pattern>
        </defs>

        {/* Fine technical reticle grid */}
        <rect width="1440" height="900" fill="url(#cr-bus-grid)" />

        {/* Static orthogonal bus conduits */}
        <g className="cr-bg-conduits" fill="none">
          <path d="M 0 112 H 432 L 464 144 H 976 L 1008 112 H 1440" />
          <path d="M 0 368 H 288 L 320 400 H 1120 L 1152 368 H 1440" />
          <path d="M 0 656 H 528 L 560 624 H 880 L 912 656 H 1440" />
          <path d="M 240 0 V 368 M 720 144 V 624 M 1200 0 V 368" />
        </g>

        {/* Junction nodes */}
        <g className="cr-bg-nodes">
          <circle cx="432" cy="112" r="2.5" />
          <circle cx="1008" cy="112" r="2.5" />
          <circle cx="240" cy="368" r="2.5" />
          <circle cx="720" cy="400" r="3" />
          <circle cx="1200" cy="368" r="2.5" />
          <circle cx="720" cy="624" r="2.5" />
        </g>

        {/* Data-driven signal packets: rendered only when work is flowing */}
        {flowing && (
          <g className="cr-bg-pulses" fill="none">
            <path className="cr-bg-pulse cr-bg-pulse-a" d="M 0 112 H 432 L 464 144 H 976 L 1008 112 H 1440" />
            <path className="cr-bg-pulse cr-bg-pulse-b" d="M 0 368 H 288 L 320 400 H 1120 L 1152 368 H 1440" />
            <path className="cr-bg-pulse cr-bg-pulse-c" d="M 1440 656 H 912 L 880 624 H 560 L 528 656 H 0" />
            <path className="cr-bg-pulse cr-bg-pulse-v" d="M 720 144 V 624" />
          </g>
        )}
      </svg>
    </div>
  );
}
