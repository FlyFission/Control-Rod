import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { api, explain } from "../api/client.js";
import type { AgentQuestion } from "../api/types.js";

/**
 * An agent's question, answered in one press: its options as buttons (the one it recommends first and
 * marked), each with what happens; a note can go with a choice, or instead of one.
 */
export function AnswerQuestion({ packageId, question, onDone }: { packageId: string; question: AgentQuestion; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [writing, setWriting] = useState(false);
  const answer = useMutation({
    mutationFn: (choice: number | undefined) => api.answerQuestion(packageId, question.run_id, { ...(choice !== undefined ? { choice } : {}), ...(note.trim() ? { text: note.trim() } : {}) }),
    onSuccess: onDone,
  });
  const order = question.options.map((o, i) => ({ ...o, i })).sort((a, b) => (a.i === question.recommended ? -1 : b.i === question.recommended ? 1 : a.i - b.i));
  if (answer.isSuccess)
    return (
      <p role="status" className="ok small">
        Answered. The agent picks the work up again with your answer.
      </p>
    );
  return (
    <div className="bd-answer" role="group" aria-label="Answer the agent">
      <ul className="bd-answer-options">
        {order.map((o) => (
          <li key={o.i}>
            <button type="button" className={o.i === question.recommended ? "btn primary" : "btn ghost"} disabled={answer.isPending} onClick={() => answer.mutate(o.i)}>
              {o.label}
              {o.i === question.recommended && <span className="bd-answer-rec small"> Recommended</span>}
            </button>
            {o.consequence && <span className="muted small">{o.consequence}</span>}
          </li>
        ))}
      </ul>
      {question.reason && <p className="muted small">Why the agent recommends it: {question.reason}</p>}
      {writing ? (
        <div className="bd-answer-note">
          <label className="small" htmlFor="bd-answer-note">
            Your note (sent with the option you press, or alone)
          </label>
          <textarea id="bd-answer-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />
          <button type="button" className="btn ghost small" disabled={answer.isPending || !note.trim()} onClick={() => answer.mutate(undefined)}>
            Send the note only
          </button>
        </div>
      ) : (
        <button type="button" className="bd-link small" onClick={() => setWriting(true)}>
          Add a note
        </button>
      )}
      {answer.error && (
        <p role="alert" className="error small">
          {explain(answer.error, "The answer did not go through.")}
        </p>
      )}
    </div>
  );
}
