import { cardView, CHAIN } from "../../test/decisionRecords.js";

// Supply the decision fields omitted by the compact shared examples.
export function decisionTestView(id: string) {
  const view = cardView(id);
  const decisions = view.decisions.map(d => {
    const event = CHAIN.find(e => e.data?.decision === d.id)!;
    return { ...d, kind: event.type.slice("decision.".length), actor: event.actor,
      subject_digest: { algorithm: "sha256", value: event.data?.subject_digest } };
  });
  return { ...view, decisions };
}
