import { ApiError, call, openResponse } from "../../api/client.js";

// Pilot endpoints, kept separate from generated Code contracts.
export type Depth = "auto" | "quick" | "grounded" | "research" | "council";
export interface Source { title: string; text: string }
export interface Citation { authority?: string; date?: string | null; title: string; quote: string; locator: string; revision: string; digest: string }
export interface Capabilities { enabled: boolean; model: string; challenge: boolean; challenger?: string }
export interface Turn {
  turnId: string;
  parentTurnId: string | null;
  question: string;
  answer: string;
  seq: number;
  state: string;
  citations: Citation[];
  model: string;
  depth: Depth;
  reason?: string;
  challengeOf?: string;
}
export interface Question {
  question: string;
  depth: Depth;
  parentTurnId: string | null;
  sources?: Source[];
  challengeOf?: string;
}
export interface ChatEvent {
  turnId?: string;
  seq: number;
  kind: "stage" | "delta" | "source" | "finished";
  text: string;
  citation?: Citation;
  state?: string;
}
export interface Proposal { id: string; title: string; body: string; turnId: string; state: string }
export interface Snapshot { turns: Turn[]; proposals?: Proposal[] }
const enc = encodeURIComponent;
export const chat = {
  capabilities: () => call<Capabilities>("GET", "/chat/capabilities"),
  history: () => call<{ threads: { id: string; title: string }[] }>("GET", "/chat/threads"),
  create: () => call<{ id: string }>("POST", "/chat/threads", {}),
  read: (id: string) => call<Snapshot>("GET", "/chat/threads/" + enc(id)),
  start: (id: string, body: Question & { requestKey: string }) =>
    call<{ turnId: string }>("POST", "/chat/threads/" + enc(id) + "/turns", body),
  attempt: (id: string, key: string) =>
    call<{ turnId: string }>("GET", "/chat/threads/" + enc(id) + "/attempts/" + enc(key)),
  stop: (id: string) => call("POST", "/chat/turns/" + enc(id) + "/cancel", {}),
  hold: (thread: string, turnId: string, title: string, body: string) =>
    call<{ id: string; state: string }>("POST", "/chat/briefs/" + enc(thread) + "/proposals", { turnId, title, body }),
  withdraw: (id: string) => call("POST", "/chat/proposals/" + enc(id) + "/withdraw", {}),
  pair: () => call<{ token: string }>("POST", "/chat/devices", {}),
  revoke: () => call("DELETE", "/chat/devices"),
};

/** A read is replayable. A generation is never retried by the reader. */
export async function stream(id: string, after: number, signal: AbortSignal, emit: (event: ChatEvent) => void) {
  const response = await openResponse("/chat/turns/" + enc(id) + "/events?after=" + after,
    { signal, headers: { accept: "text/event-stream" }, cache: "no-store" });
  if (!response.ok || !response.body) throw new ApiError(response.status, "unavailable", "Cannot read the answer.");
  await readEvents(response.body, after, emit, id);
}

export async function readEvents(body: ReadableStream<Uint8Array>, after: number, emit: (event: ChatEvent) => void, turnId?: string) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let answerLength = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error("Connection closed before the answer finished.");
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > 1_048_576) throw new Error("Oversized event buffer.");
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop()!;
      for (const frame of frames) {
        const data = frame.split(/\r?\n/).filter(x => x.startsWith("data:")).map(x => x.slice(5).trimStart()).join("\n");
        if (!data) continue;
        const event: ChatEvent = JSON.parse(data);
        if (!event || !Number.isSafeInteger(event.seq) || event.seq < 1 ||
          event.turnId !== undefined && event.turnId !== turnId ||
          !["stage", "source", "delta", "finished"].includes(event.kind) ||
          typeof event.text !== "string" || event.text.length > 65536 ||
          event.kind === "finished" && !["completed", "cancelled", "failed", "interrupted"].includes(event.state ?? "") ||
          event.kind === "source" && (!event.citation || !["title", "quote", "locator", "revision", "digest"]
            .every(k => typeof event.citation![k as keyof Citation] === "string"))) {
          throw new Error("Invalid answer event.");
        }
        if (event.seq <= after) continue;
        if (event.kind === "delta" && (answerLength += event.text.length) > 65536) throw new Error("Answer too long.");
        if (event.seq !== after + 1) throw new Error("Missing part of the answer.");
        after = event.seq;
        emit(event);
        if (event.kind === "finished") return;
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}
