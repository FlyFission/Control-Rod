import type { Annunciation } from "./terminal-alarms.js";

/**
 * The annunciator under the terminal's control strip: one tile per raised condition, alarms first.
 * Shown only when something is raised, so a normal terminal has none of it. Each tile carries its
 * level three ways (shape, word and colour), the one action that answers it, and Acknowledge (an
 * alarm: stops the flash) or Shelve 1 h (an alert: hides it for an hour; never a
 * blocking question). Only the top tile's action
 * is filled, so one thing on the screen reads as the next step. See terminal-alarms.ts.
 */
export function TerminalAnnunciator({
  items,
  onAction,
  onAcknowledge,
  onShelve,
  busy,
}: {
  items: readonly Annunciation[];
  onAction: (a: Annunciation) => void;
  onAcknowledge: (a: Annunciation) => void;
  onShelve: (a: Annunciation) => void;
  /** An action already open for this tile (the answer form): its button reads as pressed. */
  busy?: string | null;
}) {
  if (items.length === 0) return null;
  return (
    <div className="ct-annunciator" role="region" aria-label="Alarms and alerts">
      {items.map((a, i) => (
        <div
          key={a.id}
          className="ct-tile"
          data-level={a.level}
          data-acked={a.acknowledged || a.level === "alert" ? "" : undefined}
          role={a.level === "alarm" && !a.acknowledged ? "alert" : "status"}>
          <span className="ct-tile-level mono">
            <span className="ct-tile-shape" aria-hidden="true">
              {a.level === "alarm" ? "▲" : "◆"}
            </span>
            {a.level === "alarm" ? "ALARM" : "ALERT"}
          </span>
          <span className="ct-tile-msg">
            {a.firstOut && (
              <span className="ct-tile-first mono" title="The first alarm of these: the others may follow from it">
                1ST
              </span>
            )}
            {a.text}
            {a.detail && <span className="ct-tile-detail muted"> {a.detail}</span>}
          </span>
          <span className="ct-tile-actions">
            <button type="button" className={`btn small ${a.level === "alarm" ? "ct-act-alarm" : i === 0 ? "primary" : ""}`} aria-pressed={busy === a.id ? true : undefined} onClick={() => onAction(a)}>
              {a.action.label}
            </button>
            {a.level === "alarm" ? (
              !a.acknowledged && (
                <button type="button" className="btn ghost small" onClick={() => onAcknowledge(a)}>
                  Acknowledge
                </button>
              )
            ) : (
              // A blocking question is never shelved: the run waits on it (terminal-alarms.ts shelvable).
              a.shelvable !== false && (
                <button type="button" className="btn ghost small" title="Hide this alert for an hour" onClick={() => onShelve(a)}>
                  Shelve 1 h
                </button>
              )
            )}
          </span>
        </div>
      ))}
    </div>
  );
}
