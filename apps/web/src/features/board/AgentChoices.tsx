import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client.js";
import type { PackageView } from "../../api/types.js";
import type { DecisionSigner } from "../../components/DecisionBar.js";
import { type AgentChoice, choicesOutput, parseChoices, wrongChoiceNote } from "../../lib/choices.js";

/**
 * The choices the agent made that the card did not settle, at most three, so the person reviews a
 * few decisions instead of a whole diff. "This is wrong" on one opens Send back with it as the note.
 * Nothing shows when the run listed none, or the list could not be read.
 */
export function AgentChoices({ view, d }: { view: PackageView; d: DecisionSigner }) {
  const out = choicesOutput(view.outputs);
  const href = out ? api.outputUrl(view.package.id, out.path) : undefined;
  const q = useQuery({
    queryKey: ["output", href],
    enabled: href !== undefined,
    queryFn: async () => {
      const res = await fetch(href!, { credentials: "same-origin" });
      if (!res.ok) throw new Error(`Could not load (${res.status})`);
      return res.text();
    },
  });
  const choices = q.data ? parseChoices(q.data) : [];
  if (choices.length === 0) return null;
  const canSendBack = d.allowed.includes("return") && d.current && !d.busy && !d.scramLock.locked;
  const wrong = (c: AgentChoice) => {
    d.choose("return");
    d.setReason(wrongChoiceNote(c));
  };
  return (
    <section className="bd-choices" aria-labelledby="bd-choices-title">
      <h3 id="bd-choices-title" className="small">
        Choices the agent made ({choices.length})
      </h3>
      <ol className="bd-drawer-list">
        {choices.map((c, i) => (
          <li key={i} className="small bd-choice">
            <span>{c.choice}</span>
            {c.ifWrong && <span className="muted"> If wrong: {c.ifWrong}</span>}
            {canSendBack && (
              <button type="button" className="bd-link small" onClick={() => wrong(c)}>
                This is wrong
              </button>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
