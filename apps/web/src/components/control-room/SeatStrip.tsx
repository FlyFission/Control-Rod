import type { Seat } from "../../lib/seats.js";
import { bindingWords, comesBackWords, countSeats, STATE_WORD } from "../../lib/seats.js";
import { useReducedMotion, useSeatAcks } from "../../lib/seatAck.js";

/** The element id of a seat's card in the Usage limits panel. */
export const seatCardId = (seatId: string) => `seat-${seatId}`;

/** Scroll to a seat's card in the Usage limits panel and move focus there. Does nothing when the panel is hidden. */
export function jumpToSeat(seatId: string): void {
  const el = document.getElementById(seatCardId(seatId));
  if (!el) return;
  const calm = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el.scrollIntoView?.({ block: "center", behavior: calm ? "auto" : "smooth" });
  el.focus({ preventScroll: true });
}

const TONE: Record<Seat["state"], "stuck" | "needs" | "live" | "off"> = {
  out: "stuck",
  low: "needs",
  paused: "needs",
  "no-reading": "off",
  ok: "live",
};

/**
 * One compact window per seat, like an annunciator on a plant panel. Out seats flash until
 * acknowledged, then burn steady; with reduced motion they do not flash, they carry the word NEW.
 */
export function SeatStrip({ seats, onShow = jumpToSeat }: { seats: readonly Seat[]; onShow?: (seatId: string) => void }) {
  const { isAcked, ack } = useSeatAcks();
  const calm = useReducedMotion();
  if (seats.length === 0) return null;
  const c = countSeats(seats);
  const summary =
    c.out > 0 ? `${c.out} of ${c.total} out` : c.low > 0 ? `${c.low} of ${c.total} low` : `${c.available} of ${c.total} available`;

  return (
    <section className="cr-seat-strip" aria-label="Seats">
      <p className="cr-seat-strip-title mono">
        SEATS <span className="cr-seat-strip-count">{summary}</span>
      </p>
      <ul className="cr-seat-list">
        {seats.map((s) => {
          const fresh = s.state === "out" && !isAcked(s.outageKey);
          const b = s.binding;
          const showBack = b && (s.health === "out" || s.health === "low");
          return (
            <li
              key={s.id}
              className={`cr-seat is-${TONE[s.state]} state-${s.state}${fresh ? (calm ? " is-new is-calm" : " is-new") : ""}${s.oldReading ? " is-old" : ""}`}
              data-seat={s.id}
              data-state={s.state}
            >
              <button type="button" className="cr-seat-main" onClick={() => onShow(s.id)} title={`Show ${s.name} in Usage limits`}>
                <span className="cr-seat-head">
                  <span className="cr-seat-lamp" aria-hidden="true" />
                  <span className="cr-seat-name">{s.name}</span>
                  <span className="cr-seat-state mono">{STATE_WORD[s.state]}</span>
                  {fresh && calm && <span className="cr-seat-newtag mono">NEW</span>}
                </span>
                {b ? (
                  <span className="cr-seat-line mono">{bindingWords(b)}</span>
                ) : (
                  <span className="cr-seat-line mono">{s.resetSinceReading ? "reset since last reading" : "no reading yet"}</span>
                )}
                {showBack && b && <span className="cr-seat-line mono">{comesBackWords(b)}</span>}
                {s.paused && <span className="cr-seat-line mono">new runs paused</span>}
                {s.oldReading && (
                  <span className="cr-seat-old mono">old reading{s.readingAgo ? `, as of ${s.readingAgo}` : ""}</span>
                )}
              </button>
              {fresh && (
                <button
                  type="button"
                  className="cr-seat-ack"
                  aria-label={`Acknowledge ${s.name} out`}
                  onClick={() => s.outageKey && ack(s.outageKey)}
                >
                  Acknowledge
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
