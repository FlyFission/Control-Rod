import { memo } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Turn, Citation } from "./client.js";

// Follow parent pointers instead of rendering siblings as conversational context.
export function branch(turns: Turn[], leaf?: string) {
  const index = new Map(turns.map(t => [t.turnId, t]));
  const seen = new Set<string>();
  const path: Turn[] = [];
  let t = (leaf !== undefined ? index.get(leaf) : undefined) ?? turns.at(-1);
  while (t && !seen.has(t.turnId)) {
    path.push(t);
    seen.add(t.turnId);
    t = t.parentTurnId ? index.get(t.parentTurnId) : undefined;
  }
  return path.reverse();
}

// Render text until complete. No images, embeds, executable diagrams or external navigation.
// Model-provided reference numbers never become arbitrary links.
export const Answer = memo(function Answer({ text, complete }: { text: string; complete: boolean }) {
  if (!complete) return <div className="chat-plain">{text}</div>;
  return <div className="chat-answer">
    <Markdown skipHtml remarkPlugins={[remarkGfm]} disallowedElements={["a", "img", "input"]} unwrapDisallowed>{text}</Markdown>
  </div>;
});

export function References({ citations, open }: { citations: Citation[]; open: (c: Citation) => void }) {
  if (!citations.length) return null;
  return <div className="chat-references">
    {citations.map((c, i) => <button key={i} className="link" onClick={() => open(c)}>[{i + 1}] {c.title} · {c.locator}</button>)}
  </div>;
}
