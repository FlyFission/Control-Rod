import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client.js";
import { useSeatAcks } from "../lib/seatAck.js";
import { chipLabel, chipWords, countSeats, deriveSeats } from "../lib/seats.js";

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

  // Paused seats come only with the full limits report, which the Control room page shares.
  const limits = useQuery({
    queryKey: ["usage-limits"],
    queryFn: api.usageLimits,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
  });
  const { isAcked } = useSeatAcks();

  const data = summary.data;
  const now = Date.now();
  const providers = limits.data?.providers ?? data?.providers ?? [];
  const pausedIds = new Set((limits.data?.paused_providers ?? []).map((p) => p.provider_id));
  const seats = deriveSeats({ providers, now, readAt: limits.data?.read_at ?? data?.read_at, pausedIds });
  const room = countSeats(seats);
  // Only count seats when a report has come in; before that the chip says nothing about fuel.
  const haveReport = providers.length > 0;
  const unacked = seats.some((s) => s.state === "out" && !isAcked(s.outageKey));

  const scramActive = Boolean(data?.scram?.active);
  const scramDrill = Boolean(data?.scram?.drill);
  const activeRuns = data?.active_runs ?? 0;
  const waiting = data?.waiting_on_you ?? 0;

  // Red only when every seat that has a reading is out; amber while some seat can still take work.
  let tone: "ok" | "needs" | "stuck" = "ok";
  if (scramActive) {
    tone = scramDrill ? "needs" : "stuck";
  } else if (haveReport && room.allOut) {
    tone = "stuck";
  } else if (waiting > 0 || (haveReport && (room.out > 0 || room.low > 0))) {
    tone = "needs";
  }

  // Compact measured readout: what is true of the room first (how many seats are out), otherwise active run count.
  let chip: string | null = null;
  const seatChip = haveReport ? chipWords(seats) : null;
  if (scramActive) {
    chip = scramDrill ? "DRILL" : "SCRAM";
  } else if (seatChip) {
    chip = seatChip;
  } else if (activeRuns > 0) {
    chip = `${activeRuns} ${activeRuns === 1 ? "run" : "runs"}`;
  }
  const spoken = !scramActive && seatChip ? chipLabel(seats) : null;
  const pipFlash = !scramActive && unacked;

  const hint = `${active ? "Return from Control room" : "Open Control room"}${keysOn ? "  `" : ""}`;

  return (
    <button
      type="button"
      className={`btn small cr-top-toggle tone-${tone}${active ? " is-active" : ""}${activeRuns > 0 ? " is-running" : ""}`}
      aria-pressed={active}
      aria-keyshortcuts={keysOn ? "`" : undefined}
      title={hint}
      {...(spoken ? { "aria-label": spoken } : {})}
      onClick={onToggle}
    >
      <span className={`cr-top-pip tone-${tone}${activeRuns > 0 ? " is-running" : ""}${pipFlash ? " is-new" : ""}`} aria-hidden="true" />
      <span className="cr-top-label">Control room</span>
      {chip && <span className={`cr-top-chip mono tone-${tone}`}>{chip}</span>}
    </button>
  );
}
