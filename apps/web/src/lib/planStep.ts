/**
 * "Step 2 of 5: Writing tests": where an agent is in its own plan, read from the plan it last wrote
 * in its run log (Claude Code's TodoWrite, Codex's todo list, opencode's todowrite). The counts come
 * from the agent's own list, never from a guess; a run that wrote no plan shows no step.
 */

export interface PlanStep {
  /** 1-based place of the step being worked on; equals `total` + 1 when every step is done. */
  step: number;
  total: number;
  /** The step's own words, as the agent wrote them; empty when every step is done. */
  text: string;
}

type Item = { text: string; state: "done" | "doing" | "todo"; doing?: string };

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** A Claude or opencode todo list: `{ todos: [{ content, status, activeForm? }] }`. */
function todosOf(v: unknown): Item[] | undefined {
  if (!Array.isArray(v) || v.length === 0) return undefined;
  const out: Item[] = [];
  for (const t of v) {
    if (!isRec(t) || typeof t["status"] !== "string") return undefined;
    const status = t["status"];
    const state = status === "completed" || status === "cancelled" ? "done" : status === "in_progress" ? "doing" : "todo";
    out.push({ text: str(t["content"]) || str(t["text"]), state, ...(str(t["activeForm"]) ? { doing: str(t["activeForm"]) } : {}) });
  }
  return out;
}

/** A Codex todo list item: `{ type: "todo_list", items: [{ text, completed }] }`. */
function codexItems(v: unknown): Item[] | undefined {
  if (!Array.isArray(v) || v.length === 0) return undefined;
  const out: Item[] = [];
  for (const t of v) {
    if (!isRec(t)) return undefined;
    out.push({ text: str(t["text"]), state: t["completed"] === true ? "done" : "todo" });
  }
  return out;
}

/** The plan written in one log line, if it carries one. Looks a few levels deep, nowhere else. */
export function planInLine(line: string): Item[] | undefined {
  if (!line.includes("todo") && !line.includes("Todo")) return undefined;
  const start = line.indexOf("{");
  if (start < 0) return undefined;
  let ev: unknown;
  try {
    ev = JSON.parse(line.slice(start));
  } catch {
    return undefined; // A cut line (the server clips very long lines) carries no readable plan.
  }
  const seek = (v: unknown, depth: number): Item[] | undefined => {
    if (depth > 6) return undefined;
    if (Array.isArray(v)) {
      for (const x of v) {
        const found = seek(x, depth + 1);
        if (found) return found;
      }
      return undefined;
    }
    if (!isRec(v)) return undefined;
    if (v["type"] === "todo_list") return codexItems(v["items"]);
    if ("todos" in v) {
      const found = todosOf(v["todos"]);
      if (found) return found;
    }
    for (const k of Object.keys(v)) {
      const found = seek(v[k], depth + 1);
      if (found) return found;
    }
    return undefined;
  };
  return seek(ev, 0);
}

/** Where the agent is in the newest plan in its log, or undefined when it wrote none. */
export function planStep(lines: readonly string[]): PlanStep | undefined {
  for (let i = lines.length - 1; i >= 0; i--) {
    const items = planInLine(lines[i]!);
    if (!items) continue;
    // Codex marks only done or not: its first open item is the one being worked on.
    const at = items.findIndex((t) => t.state === "doing");
    const current = at >= 0 ? at : items.findIndex((t) => t.state === "todo");
    if (current < 0) return { step: items.length + 1, total: items.length, text: "" };
    const item = items[current]!;
    return { step: current + 1, total: items.length, text: (item.state === "doing" && item.doing ? item.doing : item.text).trim() };
  }
  return undefined;
}

/** The step as one line for a card: "Step 2 of 5: Writing tests", "All 5 steps done". */
export function planStepText(p: PlanStep, max = 80): string {
  if (p.step > p.total) return p.total === 1 ? "Its one step is done" : `All ${p.total} steps done`;
  const words = p.text.replace(/\s+/g, " ");
  const clipped = words.length > max ? `${words.slice(0, max - 1).trimEnd()}…` : words;
  return clipped ? `Step ${p.step} of ${p.total}: ${clipped}` : `Step ${p.step} of ${p.total}`;
}
