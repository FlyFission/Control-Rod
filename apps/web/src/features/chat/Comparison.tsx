import { useWidePanel } from "../../components/SidePanel.js";
import { Passage } from "./Panels.js";
import { providerNames, type Citation, type Turn } from "./client.js";

export const modelTag = (name: string) => name.trim().toLowerCase().replace(/:latest$/, "");

function samePassage(a: Citation, b: Citation) {
  return !("row" in a || "row" in b) && !!a.id && !!a.sourceId && !!a.digest && !!a.excerptDigest &&
    !!a.quote && !!a.revision && /^L[1-9]\d*$/.test(a.locator) &&
    a.id === b.id && a.sourceId === b.sourceId && a.digest === b.digest && a.excerptDigest === b.excerptDigest &&
    a.locator === b.locator && a.quote === b.quote && a.revision === b.revision && a.title === b.title &&
    a.date === b.date && a.authority === b.authority && a.historical === b.historical;
}

export function originalFor(turns: Turn[], second: Turn) {
  const matches = turns.filter(t => t.turnId === second.challengeOf);
  const first = matches[0];
  if (!first || matches.length !== 1 || !second.turnId || !second.challengeOf ||
      turns.filter(t => t.turnId === second.turnId).length !== 1 ||
      !first.model.trim() || !second.model.trim() || !first.question.trim() ||
      new Set(first.citations.map(c => c.id)).size !== first.citations.length ||
      first.challengeOf || first.state !== "completed" || modelTag(first.model) === modelTag(second.model) ||
      !!first.destinations !== !!second.destinations ||
      [first, second].some(t => t.destinations && (t.destinations.length !== 1 || t.destinations[0] !== t.model)) ||
      first.lookup || second.lookup || first.seats || second.seats || first.depth === "council" ||
      first.depth !== second.depth || first.question !== second.question ||
      first.citations.length !== second.citations.length ||
      (!first.citations.length && first.depth !== "quick") ||
      !first.citations.every((c, i) => samePassage(c, second.citations[i]!))) return;
  return first;
}

function markers(turn: Turn) {
  const found = new Set(turn.answer.match(/\[[0-9]+\]/g));
  const valid = turn.citations.map((_, i) => `[${i + 1}]`);
  return { found, invalid: [...found].filter(m => !valid.includes(m)) };
}

function RawAnswer({ label, turn }: { label: string; turn: Turn }) {
  const { found, invalid } = markers(turn);
  return <section>
    <h3>{label} · {turn.destinations ? providerNames(turn.destinations) : turn.model}</h3>
    {turn.state !== "completed" && <p>{turn.state} · {turn.answer.trim() ? "Partial answer" : "No answer"}</p>}
    <div className="chat-plain">{turn.answer.trim() ? turn.answer : turn.state === "completed" && "No answer"}</div>
    {!!turn.answer.trim() && !found.size && <p>No numeric markers</p>}
    {!!invalid.length && <p>Out of range or invalid · {invalid.join(" ")}</p>}
  </section>;
}

export function Comparison({ turns, id }: { turns: Turn[]; id: string }) {
  useWidePanel();
  const second = turns.find(t => t.turnId === id);
  const first = second && originalFor(turns, second);
  if (!first || !second) return <p>Comparison unavailable. Check the saved conversation.</p>;
  const complete = first.state === "completed" && second.state === "completed" && first.answer.trim() && second.answer.trim();
  const left = markers(first).found;
  const right = markers(second).found;
  return <div className="chat-comparison">
    <p className="chat-plain">{first.question}</p>
    <p>{first.destinations ? "Subscription providers" : "Same local runtime"} · No formal verdict. The second request included no chat history.</p>
    <div className="chat-opinions">
      <RawAnswer label="Original" turn={first} />
      <RawAnswer label="Second opinion" turn={second} />
    </div>
    <h3>Passage markers</h3>
    <p>Literal [n] markers only. They do not establish support or agreement.</p>
    {!complete && <p>Marker comparison needs two complete answers.</p>}
    {!first.citations.length && <p>No passages were supplied.</p>}
    {first.citations.map((c, i) => {
      const marker = `[${i + 1}]`;
      const usage = left.has(marker) ? right.has(marker) ? "Both answers" : "Original only" :
        right.has(marker) ? "Second opinion only" : "Uncited";
      return <details key={i}>
        <summary tabIndex={0}>{marker} {c.title} · {c.locator}{complete && <strong>{usage}</strong>}</summary>
        <Passage citation={c} showVersion />
      </details>;
    })}
  </div>;
}
