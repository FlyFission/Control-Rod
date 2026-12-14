import type { PackageView, PolicyAnswer } from "../../api/types.js";
import type { DecisionSigner } from "../../components/DecisionBar.js";

/** The note a send back carries when the person wants another answer than the one taken for them. */
export function otherAnswerNote(a: PolicyAnswer, choice: number): string {
  return `You asked: "${a.question}". Nobody answered in time, so your suggestion "${a.options[a.choice]?.label ?? ""}" was taken. My answer is "${a.options[choice]?.label ?? ""}" instead. `;
}

/**
 * Said plainly when Control Rod answered an agent's question for the person: the agent recommended an
 * option, nobody answered in time, and the recommendation was taken (services/api/src/question-timeout.ts).
 * Where the card can be sent back, each other option opens Send back with that answer as the note.
 */
export function PolicyAnswerNote({ view, d }: { view: PackageView; d: DecisionSigner }) {
  const a = view.policy_answer;
  if (!a) return null;
  const took = a.options[a.choice]?.label;
  if (!took) return null;
  const canSendBack = d.allowed.includes("return") && d.current && !d.busy && !d.scramLock.locked;
  const others = a.options.map((o, i) => ({ ...o, i })).filter((o) => o.i !== a.choice);
  const change = (i: number) => {
    d.choose("return");
    d.setReason(otherAnswerNote(a, i));
  };
  return (
    <section className="bd-choices" aria-labelledby="bd-policy-answer-title">
      <h3 id="bd-policy-answer-title" className="small">
        Took the agent's suggestion: {took}.{canSendBack ? " You can change it." : ""}
      </h3>
      <p className="small muted">
        The agent asked: {a.question} Nobody answered within {Math.max(1, Math.round(a.waited_seconds / 60))} min, so Control Rod took the option the agent recommended.
      </p>
      {canSendBack && (
        <ul className="bd-drawer-list">
          {others.map((o) => (
            <li key={o.i} className="small bd-choice">
              <button type="button" className="bd-link small" onClick={() => change(o.i)}>
                Send back with "{o.label}" instead
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
