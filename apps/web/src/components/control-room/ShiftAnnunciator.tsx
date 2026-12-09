import { Link } from "@tanstack/react-router";
import type { ControlRoomSummary, ScramSummary, UsageLimitsView } from "../../api/types.js";
import { RodGauge } from "../../design/instruments/RodGauge.js";
import { rodState } from "../../features/office/plant-instruments.js";
import {
  allReservesDepleted,
  councilReadiness,
  lowestReserve,
  providerName,
  shortDuration,
} from "../../lib/usage-limits.js";
import { countSeats, deriveSeats, fuelTileWords, shiftWords } from "../../lib/seats.js";

export interface ShiftAnnunciatorProps {
  summary: ControlRoomSummary | undefined;
  summaryError: boolean;
  limits: UsageLimitsView | undefined;
  scrams: { scrams: readonly ScramSummary[] } | undefined;
  scramsError: boolean;
  now: number;
}

/**
 * Shift Annunciator Strip: Flighty-style single plain-English plant headline, RodGauge,
 * 3 shift vitals (Active runs, Waiting on you -> /inbox, Lowest fuel reserve / Next refueling),
 * and Council Readiness readout (independent vendor-family margin + local generator status).
 */
export function ShiftAnnunciator({
  summary,
  summaryError,
  limits,
  scrams,
  scramsError,
  now,
}: ShiftAnnunciatorProps) {
  const rods = rodState({ data: scrams, failed: scramsError, at: now });
  const providers = limits?.providers ?? summary?.providers ?? [];
  const reporting = providers.filter((p) => p.source !== "none" && p.windows.length > 0);
  const pausedIds = new Set((limits?.paused_providers ?? []).map((p) => p.provider_id));
  const localInf = limits?.local_inference ?? summary?.local_inference ?? null;

  const lowest = reporting.length > 0 ? lowestReserve(reporting, now) : null;
  const depleted = allReservesDepleted(reporting, now);
  const seats = deriveSeats({ providers, now, readAt: limits?.read_at ?? summary?.read_at, pausedIds });
  const room = countSeats(seats);
  const seatWords = shiftWords(seats);
  const readiness = councilReadiness(reporting, now, { pausedIds, localInference: localInf });

  const waiting = summary?.waiting_on_you;
  const activeRuns = summary?.active_runs;
  const heldCards = summary?.held_cards ?? 0;
  const scramActive = summary?.scram.active || rods.position === "inserted" || rods.position === "bank";

  let headline: string;
  let tone: "ok" | "needs" | "stuck" = "ok";
  if (scramActive) {
    headline = summary?.scram.drill ? "SCRAM drill in force — runs held" : "SCRAM in force — plant stopped";
    tone = summary?.scram.drill ? "needs" : "stuck";
  } else if (depleted) {
    headline = "All reserves depleted";
    tone = "stuck";
  } else if (waiting !== undefined && waiting > 0) {
    headline = `${waiting} ${waiting === 1 ? "item waits" : "items wait"} on you`;
    tone = "needs";
  } else if (seatWords) {
    headline = seatWords;
    tone = room.allOut ? "stuck" : "needs";
  } else if (activeRuns !== undefined && activeRuns > 0) {
    headline = `Plant steady — ${activeRuns} ${activeRuns === 1 ? "run" : "runs"} active`;
  } else if (summaryError && !limits) {
    headline = "Telemetry unavailable";
  } else {
    headline = "Plant steady — all reserves healthy";
  }

  const lowestDisplay = (() => {
    if (lowest) {
      const pct = lowest.reading.state === "rejected" ? "0%" : `${lowest.reading.left}%`;
      const refuel = lowest.reading.resetsInMs !== null ? `Refueling in ${shortDuration(lowest.reading.resetsInMs)}` : "Refueling time unknown";
      return {
        value: `${providerName(lowest.provider.id)} ${pct}`,
        sub: refuel,
        tone: lowest.reading.tone,
      };
    }
    if (summary?.lowest_reserve) {
      const lr = summary.lowest_reserve;
      const refuelMs = lr.resets_at ? Math.max(0, Date.parse(lr.resets_at) - now) : null;
      return {
        value: `${providerName(lr.provider_id)} ${Math.round(lr.remaining_percent)}%`,
        sub: refuelMs !== null ? `Refueling in ${shortDuration(refuelMs)}` : "Refueling time unknown",
        tone: lr.remaining_percent <= 5 ? ("stuck" as const) : lr.remaining_percent <= 20 ? ("needs" as const) : ("ok" as const),
      };
    }
    return { value: "—", sub: "No live window", tone: "ok" as const };
  })();

  const localNodes = localInf?.nodes ?? [];
  const localDegraded = localNodes.some((n) => n.status === "degraded");
  const localOnline = localNodes.some((n) => n.status === "online");
  const fuelTileState: "off" | "needs" | "stuck" =
    depleted || room.allOut ? "stuck" : room.out > 0 || room.low > 0 ? "needs" : "off";
  const fuelWords = fuelTileWords(seats);
  const annunciatorTiles: { id: string; label: string; state: "off" | "live" | "needs" | "stuck"; detail: string }[] = [
    {
      id: "scram",
      label: "SCRAM",
      state: scramActive ? (summary?.scram.drill ? "needs" : "stuck") : "off",
      detail: scramActive ? (summary?.scram.drill ? "Drill active" : "Trip active") : "Clear",
    },
    {
      id: "fuel",
      label: "FUEL",
      state: fuelTileState,
      detail: fuelWords ?? (lowestDisplay.value !== "—" ? lowestDisplay.value : "Nominal"),
    },
    {
      id: "inbox",
      label: "INBOX",
      state: waiting !== undefined && waiting > 0 ? "needs" : "off",
      detail: waiting !== undefined && waiting > 0 ? `${waiting} waiting` : "Clear",
    },
    {
      id: "hold",
      label: "HOLD",
      state: heldCards > 0 ? "needs" : "off",
      detail: heldCards > 0 ? `${heldCards} held` : "Clear",
    },
    {
      id: "gen",
      label: "GEN",
      state: localDegraded ? "needs" : localOnline ? "live" : "off",
      detail: localDegraded ? "Degraded" : localOnline ? "Online" : "Off",
    },
    {
      id: "runs",
      label: "RUNS",
      state: activeRuns !== undefined && activeRuns > 0 ? "live" : "off",
      detail: activeRuns !== undefined && activeRuns > 0 ? `${activeRuns} active` : "Idle",
    },
  ];

  return (
    <div className={`cr-annunciator tone-${tone}`} data-depleted={depleted ? "true" : undefined}>
      <div className="cr-annun-top">
        <div className="cr-annun-primary">
          <RodGauge position={rods.position} {...(rods.caption ? { caption: rods.caption } : {})} />
          <div className="cr-annun-headline-wrap">
            <p className="cr-annun-eyebrow mono">SHIFT STATUS</p>
            <p className={`cr-annun-headline tone-${tone}`}>{headline}</p>
            <p className="cr-annun-readiness">
              <span className="cr-readiness-label mono">Council readiness:</span>{" "}
              <span className={readiness.independentReady || readiness.localOnline ? "cr-readiness-ok" : "cr-readiness-warn"}>
                {readiness.summary}
              </span>
            </p>
          </div>
        </div>

        <dl className="cr-vitals">
          <div className="cr-vital">
            <dt>Active runs</dt>
            <dd className="mono">{activeRuns === undefined ? "—" : activeRuns}</dd>
            <dd className="cr-vital-sub muted small">
              {heldCards > 0 ? `${heldCards} held on queue` : "Queue clear"}
            </dd>
          </div>

          <div className={`cr-vital${waiting && waiting > 0 ? " is-waiting" : ""}`}>
            <dt>Waiting on you</dt>
            <dd className="mono">
              <Link to="/inbox" className="cr-vital-link">
                {waiting === undefined ? "—" : waiting}
              </Link>
            </dd>
            <dd className="cr-vital-sub small">
              <Link to="/inbox" className="cr-vital-action">
                {waiting && waiting > 0 ? "Open Inbox" : "Inbox clear"}
              </Link>
            </dd>
          </div>

          <div className={`cr-vital tone-${lowestDisplay.tone}`}>
            <dt>Lowest fuel reserve</dt>
            <dd className="mono">{lowestDisplay.value}</dd>
            <dd className="cr-vital-sub muted small">{lowestDisplay.sub}</dd>
          </div>
        </dl>
      </div>

      <div className="cr-alarm-bank" role="group" aria-label="Plant annunciator windows">
        {annunciatorTiles.map((tile) => (
          <div key={tile.id} className={`cr-alarm-tile is-${tile.state}`} title={`${tile.label}: ${tile.detail}`}>
            <span className="cr-alarm-lamp" aria-hidden="true" />
            <span className="cr-alarm-code mono">{tile.label}</span>
            <span className="cr-alarm-detail mono">
              {tile.detail.split(" · ").map((part, i, all) => (
                <span key={part} className="cr-alarm-part">
                  {part}
                  {i < all.length - 1 ? " · " : ""}
                </span>
              ))}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
