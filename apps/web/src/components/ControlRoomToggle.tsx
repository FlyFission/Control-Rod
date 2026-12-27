import { useQuery } from "@tanstack/react-query";
import { api } from "../api/client.js";
import { liveFallback, usageInterval } from "../lib/live.js";
import { useSeatAcks } from "../lib/seatAck.js";
import { chipLabel, chipWords, countSeats, deriveSeats } from "../lib/seats.js";

export interface ControlRoomToggleProps {
  active: boolean;
  keysOn: boolean;
  onToggle: () => void;
  /** How many Inbox items wait on the viewer, from the Shell's own Inbox read (undefined until it arrives). */
  waiting?: number | undefined;
  /** The active SCRAMs, from the Shell's own SCRAM read. */
  scrams?: readonly { scram: { drill?: boolean } }[] | undefined;
}

/**
 * Top-bar Control Room toggle with a live telemetry pip and compact status readout.
 * Clicking flips between the Control Room console and the previous workspace view.
 *
 * It reads nothing of its own that the Shell already reads: the Inbox count and the SCRAMs come from
 * the Shell, the seats from the shared usage-limits read, the run count from the shared active-runs
 * read. The stream refreshes each of those when it changes (lib/live.ts), so the chip needs no timer
 * and never asks for the whole control-room summary, which reads the Inbox again on the server.
 */
export function ControlRoomToggle({ active, keysOn, onToggle, waiting: waitingOnYou, scrams }: ControlRoomToggleProps) {
  const runs = useQuery({
    queryKey: ["active-runs"],
    queryFn: api.activeRuns,
    refetchInterval: () => liveFallback(30_000),
    refetchIntervalInBackground: false,
  });

  // Paused seats come only with the full limits report, which the Control room page shares.
  const limits = useQuery({
    queryKey: ["usage-limits"],
    queryFn: api.usageLimits,
    refetchInterval: usageInterval(60_000),
    refetchIntervalInBackground: false,
  });
  const { isAcked } = useSeatAcks();

  const now = Date.now();
  const providers = limits.data?.providers ?? [];
  const pausedIds = new Set((limits.data?.paused_providers ?? []).map((p) => p.provider_id));
  const seats = deriveSeats({ providers, now, readAt: limits.data?.read_at, pausedIds });
  const room = countSeats(seats);
  // Only count seats when a report has come in; before that the chip says nothing about fuel.
  const haveReport = providers.length > 0;
  const unacked = seats.some((s) => s.state === "out" && !isAcked(s.outageKey));

  // As the summary had it: any active SCRAM, and a drill when the first one is.
  const scramActive = (scrams?.length ?? 0) > 0;
  const scramDrill = Boolean(scrams?.[0]?.scram.drill);
  const activeRuns = runs.data?.length ?? 0;
  const waiting = waitingOnYou ?? 0;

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
