import type { PackageView } from "../../api/types.js";
import type { EngineeringMode } from "../../lib/mode.js";
import { stageItems, stageSentence, type StageState } from "../../lib/cardOutcome.js";
import "./card-outcome.css";

const MARK: Record<StageState, string> = { done: "✓", current: "●", skipped: "–", upcoming: "○" };
const SAID: Record<StageState, string> = { done: "done", current: "you are here", skipped: "skipped", upcoming: "not yet" };

/** The named stages in a row with the current one marked, and one sentence on what is happening. */
export function WhereThisStands({ view, mode }: { view: PackageView; mode: EngineeringMode }) {
  const closed = view.package.status === "closed";
  const items = closed ? [] : stageItems(view, mode);
  return (
    <section className="co-section" aria-labelledby="co-where-h">
      <h3 id="co-where-h" className="co-h muted">
        Where this stands
      </h3>
      {items.length > 0 && (
        <ol className="co-stages">
          {items.map((s) => (
            <li key={s.id} className={`co-stage co-${s.state}`} {...(s.state === "current" ? { "aria-current": "step" as const } : {})}>
              <span className="co-mark" aria-hidden="true">
                {MARK[s.state]}
              </span>
              <span>{s.label}</span>
              <span className="sr-only"> ({SAID[s.state]})</span>
            </li>
          ))}
        </ol>
      )}
      <p className="co-sentence">{stageSentence(view)}</p>
    </section>
  );
}
