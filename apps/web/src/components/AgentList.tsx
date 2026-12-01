import { type CSSProperties, useEffect, useRef, useState } from "react";
import type { AgentRow } from "../lib/agents.js";
import { agentIdForProvider, seatable } from "../lib/agents.js";
import { useInstrumentMotion } from "../design/instruments/useInstrumentMotion.js";
import { AgentBadge } from "./AgentBadge.js";
import { StateMark } from "./StateMark.js";
import "./agents.css";

/** Runs recorded so far for one runtime (cumulative, not reset with the budget period) (GET /usage telemetry), joined to the seat by provider name. */
export type SeatUsage = Record<string, { runs: number; reported: number }>;

/**
 * The council as seats at a table. Each agent has a seat: its icon on a lamp (lit when it is ready),
 * its name, a one-line status in plain words, and one switch for whether it sits at the table. The
 * switch is the person's choice; the status is what this computer reports. With `usage`, a seat also
 * reads the runs recorded so far for its runtime. Agents that are not found or not supported yet sit
 * under "Add an agent" so the main table stays short. In setup (`lightUp`), a seat lights up as it
 * is found, once, unless motion is off.
 */
export function AgentList({
  rows,
  onToggle,
  busy = false,
  usage,
  lightUp = false,
}: {
  rows: AgentRow[];
  onToggle: (id: AgentRow["info"]["id"], seated: boolean) => void;
  busy?: boolean;
  /** Per runtime runs recorded so far; "unavailable" when the read failed; left out where usage is not shown. */
  usage?: SeatUsage | "unavailable" | undefined;
  lightUp?: boolean;
}) {
  const motion = useInstrumentMotion();
  // Agents Control Rod can run stay in the list, found or not, so a missing one shows its install
  // command where the person looks. The ones it cannot run yet are one line, not a row each.
  const main = rows.filter((r) => r.state !== "not-yet" && r.state !== "not-here");
  const later = rows.filter((r) => r.state === "not-yet");
  // Agents Control Rod starts on another platform only (Antigravity and Grok, macOS): one line, with why.
  const elsewhere = rows.filter((r) => r.state === "not-here");
  const seatProps = { onToggle, busy, usage, lightUp: lightUp && motion === "full" };
  return (
    <>
      {main.length === 0 ? (
        <p className="muted">No agent Control Rod can run was found on this computer yet.</p>
      ) : (
        <ul className="agent-list seat-table">
          {main.map((r, i) => (
            <AgentItem key={r.info.id} row={r} index={i} {...seatProps} />
          ))}
        </ul>
      )}
      {elsewhere.length > 0 && (
        <p className="agent-later small muted" data-state="not-here">
          Not available on {elsewhere[0]!.unavailableOn ?? "this computer"}: {elsewhere.map((r) => `${r.info.name}${r.installed ? " (installed)" : ""}`).join(", ")}. Control Rod runs{" "}
          {elsewhere.length === 1 ? "it" : "them"} on macOS only, because {elsewhere.length === 1 ? "its sandbox has" : "their sandboxes have"} been checked there alone.
        </p>
      )}
      {later.length > 0 && (
        <p className="agent-later small muted">
          Not available yet: {later.map((r) => r.info.name).join(", ")}. Control Rod can run them once it can hold them in a sandbox.
        </p>
      )}
    </>
  );
}

function mark(state: AgentRow["state"]) {
  if (state === "ready") return "done" as const;
  if (state === "not-yet" || state === "not-here" || state === "not-checked" || state === "not-found") return "idle" as const;
  return "needs" as const;
}

const LAMP_WORD: Record<AgentRow["state"], string> = {
  ready: "Ready",
  "not-checked": "Not checked",
  "not-found": "Not installed",
  "signed-out": "Signed out",
  held: "Held",
  "not-here": "macOS only",
  "not-yet": "Not available yet",
};

function usageWords(usage: SeatUsage | "unavailable" | undefined, id: string): { text: string; known: boolean } | null {
  if (usage === undefined) return null;
  if (usage === "unavailable") return { text: "Runs not available", known: false };
  const mine = Object.entries(usage).filter(([provider]) => agentIdForProvider(provider) === id);
  const runs = mine.reduce((n, [, u]) => n + u.runs, 0);
  return { text: runs === 0 ? "No runs recorded yet" : `${runs} ${runs === 1 ? "run" : "runs"} recorded`, known: true };
}

/** Seats that have already lit up this session: the animation plays once per seat, not on every return to Setup. */
const litSeats = new Set<string>();
/** For tests: forget which seats have lit, as a new session would. */
export function resetLitSeats() {
  litSeats.clear();
}

function AgentItem({
  row,
  index,
  onToggle,
  busy,
  usage,
  lightUp,
}: {
  row: AgentRow;
  index: number;
  onToggle: (id: AgentRow["info"]["id"], seated: boolean) => void;
  busy: boolean;
  usage: SeatUsage | "unavailable" | undefined;
  lightUp: boolean;
}) {
  const id = `agent-${row.info.id}`;
  const canSeat = seatable(row);
  const runs = usageWords(usage, row.info.id);
  // This mount plays the seat-on animation only if the seat has not lit before; once it started it keeps its attribute.
  const playing = useRef(false);
  if (lightUp && !playing.current && !litSeats.has(row.info.id)) playing.current = true;
  useEffect(() => {
    if (playing.current) litSeats.add(row.info.id);
  }, [row.info.id, lightUp]);
  const light = lightUp && playing.current;
  return (
    <li
      className="agent-row seat"
      data-state={row.state}
      data-seated={canSeat ? row.seated : undefined}
      data-light={light ? "" : undefined}
      style={{ "--seat-i": index } as CSSProperties}
    >
      <div className="seat-head">
        <span className="seat-lamp" aria-hidden="true">
          <AgentBadge runtime={row.info.id} size={32} />
        </span>
        <div className="agent-name seat-name">
          <strong id={`${id}-name`}>{row.info.name}</strong>
          <span className="muted small">{row.info.vendor}</span>
        </div>
        <span className="seat-state small" data-state={row.state}>
          <StateMark kind={mark(row.state)} />
          {LAMP_WORD[row.state]}
        </span>
      </div>
      <div className="agent-main">
        {row.version && <p className="small muted mono seat-version">{row.version}</p>}
        <p className="agent-status small" id={`${id}-status`}>
          {row.status}
        </p>
        {row.fix && <FixCommand command={row.fix} install={row.state !== "signed-out"} label={row.fixLabel} />}
      </div>
      <div className="seat-foot">
        {runs !== null && (
          <p className="seat-runs small mono" data-known={runs.known}>
            {runs.text}
          </p>
        )}
        {canSeat ? (
          <button
            type="button"
            role="switch"
            className="seat-switch"
            aria-checked={row.seated}
            aria-labelledby={`${id}-name`}
            aria-describedby={`${id}-status`}
            disabled={busy}
            onClick={() => onToggle(row.info.id, !row.seated)}
          >
            <span className="seat-track" aria-hidden="true">
              <span className="seat-knob" />
            </span>
            <span className="seat-word">{row.seated ? "At the table" : "Benched"}</span>
          </button>
        ) : (
          <span className="tag">{row.state === "not-found" ? "Not installed" : LAMP_WORD[row.state]}</span>
        )}
      </div>
    </li>
  );
}

function FixCommand({ command, install, label: given }: { command: string; install: boolean; label?: string | undefined }) {
  const label = given ?? (install ? "To install, run" : "To sign in, run");
  // The daemon looks for agents when it starts and checks the ones it found every few minutes, so a
  // sign-in shows up on its own while a new install needs a restart (as the Board's notice says).
  const after = install ? " in a terminal, then restart Control Rod with pnpm cr start so it finds the new agent." : " in a terminal. Control Rod checks again within a few minutes.";
  const [result, setResult] = useState<"" | "copied" | "failed">("");
  const copy = () => {
    const done = navigator.clipboard?.writeText(command);
    if (!done) return setResult("failed");
    done.then(
      () => setResult("copied"),
      () => setResult("failed"),
    );
  };
  return (
    <p className="agent-fix small">
      <span className="muted">{label} </span>
      <code className="mono">{command}</code>{" "}
      <button type="button" className="btn small" aria-label={`Copy ${command}`} onClick={copy}>
        Copy
      </button>
      <span className="muted">{after}</span>{" "}
      <span role="status" className={result === "failed" ? "error" : "muted"}>
        {result === "copied" ? "Copied." : result === "failed" ? "Couldn't copy here. Select the command and copy it by hand." : ""}
      </span>
    </p>
  );
}
