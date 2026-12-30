import { useQueryClient } from "@tanstack/react-query";
import { running, useChat } from "./session.js";
import type { Turn } from "./client.js";

/** A fresh, independent answer. Never silently rebuild a Council from mixed attempts. */
export function RetryAnswer({ turn, thread, onStart }: { turn: Turn; thread: string; onStart: () => void }) {
  const { run, caps } = useChat()!;
  const qc = useQueryClient();
  if (turn.depth !== "council" || turn.parentTurnId !== null || turn.web || turn.citations.length ||
    !turn.turnId || !thread || !turn.question.trim() || !["completed", "failed"].includes(turn.state)) return null;
  const failed = turn.replies?.filter(r => r.state === "failed" && turn.seats?.includes(r.seat)) ?? [];
  const seats = caps?.seats?.filter(s => s.ready && failed.some(r => r.seat === s.id && r.name === s.name));
  if (!seats?.length) return null;
  return <details className="chat-recovery">
    <summary>Ask a missing assistant separately</summary>
    <p>Send just the original question as a new version. No files, web search or other answers. The original Council stays unchanged.</p>
    {seats.map(s => <button key={s.id} type="button" className="btn small" onClick={() => {
      if ((run.view && running(run.view.turn)) || qc.getQueryData(["chat", "capabilities"]) !== caps) return;
      onStart();
      void run.submit(thread, { question: turn.question, parentTurnId: null, depth: "auto", seats: [s.id] }, s.name);
    }}>Ask {s.name} only · {s.place === "cloud" ? s.by : "This computer"}</button>)}
  </details>;
}
