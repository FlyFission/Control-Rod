import { Link } from "@tanstack/react-router";
import type { ControlRoomSummary, ScramSummary, UsageLimitsView } from "../../api/types.js";
import { RodGauge } from "../../design/instruments/RodGauge.js";
import { rodState } from "../../features/office/plant-instruments.js";
import {
  allReservesDepleted,
  councilReadiness,
} from "../../lib/usage-limits.js";
import { useLiveStatus } from "../../lib/live.js";
import { type Condition, NO_READING, severityOf, toneOf } from "../../lib/severity.js";
import { countSeats, deriveSeats, fuelTileWords, seatsVital, shiftWords } from "../../lib/seats.js";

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
 * 3 shift vitals (Active runs, Waiting on you -> /inbox, Seats available / Next back),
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

  const depleted = allReservesDepleted(reporting, now);
  const seats = deriveSeats({ providers, now, readAt: limits?.read_at ?? summary?.read_at, pausedIds });
  const room = countSeats(seats);
  const seatWords = shiftWords(seats);
  const readiness = councilReadiness(reporting, now, { pausedIds, localInference: localInf });

  // With the live stream or the API down, counts are what was last read, never the present.
  const down = useLiveStatus().status === "unknown" || summaryError;
  const waiting = summary?.waiting_on_you;
  const activeRuns = summary?.active_runs;
  const heldCards = summary?.held_cards ?? 0;
  const scramActive = summary?.scram.active || rods.position === "inserted" || rods.position === "bank";

  // The headline's loudness comes from the one rule (lib/severity.ts): red for a SCRAM or work that
  // cannot run, amber only when a person must act, grey for a reading not in, quiet otherwise.
  let headline: string;
  let condition: Condition = "normal";
  if (scramActive) {
    headline = summary?.scram.drill ? "SCRAM drill in force — runs held" : "SCRAM in force — plant stopped";
    condition = summary?.scram.drill ? "person-must-act" : "scram";
  } else if (down) {
    headline = "Not live. These are the last numbers read.";
    // The words say the numbers are old; the loudness still comes from what they last said, so a
    // dropped connection never greys out depleted reserves or items waiting on the person.
    condition =
      depleted || (seatWords && room.allOut)
        ? "stuck"
        : (waiting !== undefined && waiting > 0) || seatWords
          ? "person-must-act"
          : "unknown";
  } else if (depleted) {
    headline = "All reserves depleted";
    condition = "stuck";
  } else if (waiting !== undefined && waiting > 0) {
    headline = `${waiting} ${waiting === 1 ? "item waits" : "items wait"} on you`;
    condition = "person-must-act";
  } else if (seatWords) {
    headline = seatWords;
    condition = room.allOut ? "stuck" : "person-must-act";
  } else if (activeRuns !== undefined && activeRuns > 0) {
    headline = `Plant steady — ${activeRuns} ${activeRuns === 1 ? "run" : "runs"} active`;
  } else if (summaryError && !limits) {
    headline = "Telemetry unavailable";
    condition = "unknown";
  } else if (reporting.length === 0) {
    // No usage reading has come in: never say the reserves are healthy on no evidence.
    headline = `Plant steady — ${NO_READING.toLowerCase()} on usage limits`;
    condition = "unknown";
  } else {
    headline = "Plant steady — all reserves healthy";
  }
  const tone = toneOf(severityOf(condition));

  const vital = seatsVital(seats);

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
      detail: fuelWords ?? NO_READING,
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
      state: down ? "off" : heldCards > 0 ? "needs" : "off",
      detail: down ? "Unknown" : heldCards > 0 ? `${heldCards} held` : "Clear",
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
      state: !down && activeRuns !== undefined && activeRuns > 0 ? "live" : "off",
      detail: down ? "Unknown" : activeRuns !== undefined && activeRuns > 0 ? `${activeRuns} active` : "Idle",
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
              <span className={reporting.length === 0 ? "cr-readiness-none" : readiness.independentReady || readiness.localOnline ? "cr-readiness-ok" : "cr-readiness-warn"}>
                {readiness.summary}
              </span>
            </p>
          </div>
        </div>

        <dl className="cr-vitals">
          <div className="cr-vital">
            <dt>Active runs</dt>
            <dd className="mono">{activeRuns === undefined || down ? "—" : activeRuns}</dd>
            <dd className="cr-vital-sub muted small">
              {down
                ? activeRuns === undefined ? "Not live" : `Not live. Last known: ${activeRuns}`
                : heldCards > 0 ? `${heldCards} held on queue` : "Queue clear"}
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

          <div className={`cr-vital tone-${vital.tone}`}>
            <dt>Seats</dt>
            <dd className="mono">{vital.value}</dd>
            <dd className="cr-vital-sub muted small">{vital.sub}</dd>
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
                  {i < all.length - 1 && <span className="cr-alarm-sep"> · </span>}
                </span>
              ))}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}
