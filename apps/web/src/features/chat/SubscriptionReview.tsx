import { useState } from "react";
import { Passage } from "./Panels.js";
import { providerName, providerNames, type Question, type Turn } from "./client.js";

// Show the same bounded context the server derives from the pinned parent.
// A local turn can have the same model name as a registered provider.
function quickHistory(question: Question, turns: Turn[], provider: string) {
  const history: Turn[] = [];
  if (question.challengeOf || question.sources?.length || !["quick", "auto"].includes(question.depth)) return history;
  let parent = question.parentTurnId;
  while (parent && history.length < 6) {
    const t = turns.find(turn => turn.turnId === parent);
    if (!t || t.state !== "completed" || t.depth !== "quick" || t.challengeOf ||
        t.model !== provider || t.destinations?.length !== 1 || t.destinations[0] !== provider) break;
    history.unshift(t);
    parent = t.parentTurnId;
  }
  return history;
}

export function SubscriptionReview({ question, providers, turns, original, confirm, cancel, disabled }: {
  question: Question;
  providers: string[];
  turns: Turn[];
  original?: Turn;
  confirm: (request: Question) => void;
  cancel: () => void;
  disabled: boolean;
}) {
  const [choice, choose] = useState(question.destinations?.[0] ?? providers[0]!);
  const destinations = original ? [choice] : question.destinations!;
  const history = quickHistory(question, turns, destinations[0]!);
  const council = question.depth === "council";
  return <div className="chat-review">
    {original ? <>
      <label>Provider for the second opinion
        <select value={choice} onChange={e => choose(e.target.value)}>
          {providers.map(id => <option key={id} value={id}>{providerName(id)}</option>)}
        </select>
      </label>
      <p>Only the original question and saved passages will be shared. No prior answers, chat history or formal decision.</p>
    </> : <>
      <h3>{council ? "Council providers in order" : "Subscription provider"}</h3>
      <p>{providerNames(destinations)}</p>
      {council && <p>Each provider answers separately. No chat history, synthesis or formal decision.</p>}
    </>}
    <h3>{original ? "Original question" : "Question"}</h3>
    <p className="chat-plain">{question.question}</p>
    {original?.citations.map(c => <Passage key={c.id} citation={c} />)}
    {question.sources?.length && <>
      <p>The server receives the attached text. Each selected provider may receive up to six matching passages.</p>
      {question.sources.map((s, i) => <details key={i}>
        <summary tabIndex={0}>{s.title}</summary><p className="chat-plain">{s.text}</p>
      </details>)}
    </>}
    {!council && !original && (history.length ?
      <details><summary tabIndex={0}>Quick history shared with {providerName(choice)} · {history.length} previous {history.length === 1 ? "exchange" : "exchanges"}</summary>
        <p>Up to six consecutive Quick exchanges with this provider on this branch.</p>
        {history.map(t => <div key={t.turnId}>
          <h3>You</h3><p className="chat-plain">{t.question}</p>
          <h3>{providerName(choice)}</h3><p className="chat-plain">{t.answer.slice(0, 4096)}</p>
        </div>)}
      </details> : <p>No chat history will be shared.</p>)}
    <p>Each external provider uses subscription quota and may incur charges. No automatic fallback.</p>
    <p>By confirming, you agree to share only public or sample data.</p>
    <div className="chat-review-actions">
      <button type="button" className="btn" onClick={cancel}>Cancel</button>
      <button type="button" className="btn primary" disabled={disabled}
        onClick={() => confirm({ ...question, destinations })}>Confirm and send to {providerNames(destinations)}</button>
    </div>
  </div>;
}
