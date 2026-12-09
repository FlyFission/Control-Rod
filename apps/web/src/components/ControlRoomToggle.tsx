import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client.js";
import { lowestReserve } from "../lib/usage-limits.js";

export interface ControlRoomToggleProps {
  active: boolean;
  keysOn: boolean;
  onToggle: () => void;
}

/**
 * Top-bar Control Room toggle with a live telemetry pip and compact status readout.
 * Clicking flips between the Control Room console and the previous workspace view.
 */
export function ControlRoomToggle({ active, keysOn, onToggle }: ControlRoomToggleProps) {
  const summary = useQuery({
    queryKey: ["control-room-summary"],
    queryFn: api.controlRoomSummary,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });

  const data = summary.data;
  const now = Date.now();
  const reporting = (data?.providers ?? []).filter((p) => p.source !== "none" && p.windows.length > 0);
  const lowest = reporting.length > 0 ? lowestReserve(reporting, now) : null;

  const scramActive = Boolean(data?.scram?.active);
  const scramDrill = Boolean(data?.scram?.drill);
  const activeRuns = data?.active_runs ?? 0;
  const waiting = data?.waiting_on_you ?? 0;

  let tone: "ok" | "needs" | "stuck" = "ok";
  if (scramActive) {
    tone = scramDrill ? "needs" : "stuck";
  } else if (lowest && lowest.reading.tone === "stuck") {
    tone = "stuck";
  } else if (data?.lowest_reserve && data.lowest_reserve.remaining_percent <= 5) {
    tone = "stuck";
  } else if (waiting > 0 || (lowest && lowest.reading.tone === "needs")) {
    tone = "needs";
  } else if (data?.lowest_reserve && data.lowest_reserve.remaining_percent <= 20) {
    tone = "needs";
  }

  // Compact measured readout: surface abnormal fuel reserve first, otherwise active run count.
  let chip: string | null = null;
  if (scramActive) {
    chip = scramDrill ? "DRILL" : "SCRAM";
  } else if (lowest && lowest.reading.tone !== "ok") {
    chip = lowest.reading.state === "rejected" ? "0%" : `${lowest.reading.left}%`;
  } else if (data?.lowest_reserve && data.lowest_reserve.remaining_percent <= 20) {
    chip = `${Math.round(data.lowest_reserve.remaining_percent)}%`;
  } else if (activeRuns > 0) {
    chip = `${activeRuns} ${activeRuns === 1 ? "run" : "runs"}`;
  }

  const hint = `${active ? "Return from Control room" : "Open Control room"}${keysOn ? "  `" : ""}`;

  return (
    <button
      type="button"
      className={`btn small cr-top-toggle tone-${tone}${active ? " is-active" : ""}${activeRuns > 0 ? " is-running" : ""}`}
      aria-pressed={active}
      aria-keyshortcuts={keysOn ? "`" : undefined}
      title={hint}
      onClick={onToggle}
    >
      <span className={`cr-top-pip tone-${tone}${activeRuns > 0 ? " is-running" : ""}`} aria-hidden="true" />
      <span className="cr-top-label">Control room</span>
      {chip && <span className={`cr-top-chip mono tone-${tone}`}>{chip}</span>}
    </button>
  );
}
