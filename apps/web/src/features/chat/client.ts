import { ApiError, call, openResponse } from "../../api/client.js";

import type { components, operations } from "../../api/schema.js";

type Schema = components["schemas"];
type Success<K extends "Chat_list" | "Chat_create" | "Chat_pair" | "Chat_revoke" | "Chat_cancel"> =
  operations[K]["responses"][200]["content"]["application/json"];

export type Source = Schema["Chat.ChatSource"];
export type Picture = Schema["Chat.ChatPicture"];
/** One attachment of a saved question. While it is being sent, a picture is shown from memory. */
export type TurnFile = Schema["Chat.ChatFile"] & { shown?: string };
export type Depth = NonNullable<Schema["Chat.ChatStart"]["depth"]>;
export type Place = Schema["Chat.ChatPlace"];
export type WorkStatus = Schema["Chat.ChatStatus"];
export type Page = Schema["Chat.ChatPage"];
export type Citation = Schema["Chat.ChatPassage"] | Schema["Chat.ChatCell"];
export type Proposal = Schema["Chat.ChatProposal"];
export type ChatEvent = Schema["Chat.ChatFrame"];
type SavedTurn = Schema["Chat.ChatTurn"];

// Auto and a pending turn exist only during the optimistic local echo.
export type Turn = Omit<SavedTurn, "depth" | "reason" | "state" | "files"> & {
  files?: TurnFile[];
  depth: Depth;
  reason?: string;
  state: SavedTurn["state"] | "pending";
};
export type Question = Omit<Schema["Chat.ChatStart"], "requestKey" | "depth" | "parentTurnId"> & {
  depth: Depth;
  parentTurnId: string | null;
};

const enc = encodeURIComponent;
export const chat = {
  capabilities: () => call<Schema["Chat.ChatCapabilities"]>("GET", "/chat/capabilities"),
  history: () => call<Success<"Chat_list">>("GET", "/chat/threads"),
  create: () => call<Success<"Chat_create">>("POST", "/chat/threads", {}),
  remove: (id: string) => call<{ deleted: true }>("DELETE", "/chat/threads/" + enc(id)),
  read: (id: string) => call<Schema["Chat.ChatThread"]>("GET", "/chat/threads/" + enc(id)),
  start: (id: string, body: Schema["Chat.ChatStart"]) =>
    call<Schema["Chat.ChatAttempt"]>("POST", "/chat/threads/" + enc(id) + "/turns", body),
  attempt: async (id: string, key: string, signal: AbortSignal) => {
    // A miss can precede the original commit. Never reuse a cached miss.
    const response = await openResponse("/chat/threads/" + enc(id) + "/attempts/" + enc(key), { cache: "no-store", signal });
    if (!response.ok) throw new ApiError(response.status, "unavailable", "Cannot confirm this send.");
    const attempt: Schema["Chat.ChatAttempt"] = await response.json();
    if (!attempt || typeof attempt.turnId !== "string" || !attempt.turnId) throw new Error("Invalid acknowledgement.");
    return attempt;
  },
  file: async (id: string) => {
    const response = await openResponse("/chat/files/" + enc(id), { cache: "no-store" });
    if (!response.ok) throw new ApiError(response.status, "unavailable", "Cannot read this attachment.");
    return response.blob();
  },
  places: () => call<{ places: Place[] }>("GET", "/chat/places"),
  status: () => call<WorkStatus>("GET", "/chat/status"),
  page: (turn: string, path: string, line: number) =>
    call<Page>("GET", "/chat/turns/" + enc(turn) + "/page?path=" + enc(path) + "&line=" + line),
  stop: (id: string) => call<Success<"Chat_cancel">>("POST", "/chat/turns/" + enc(id) + "/cancel", {}),
  hold: (thread: string, turnId: string, title: string, body: string) =>
    call<Schema["Chat.ChatHold"]>("POST", "/chat/briefs/" + enc(thread) + "/proposals", { turnId, title, body }),
  withdraw: (id: string) => call<Schema["Chat.ChatHold"]>("POST", "/chat/proposals/" + enc(id) + "/withdraw", {}),
  pair: () => call<Success<"Chat_pair">>("POST", "/chat/devices", {}),
  revoke: () => call<Success<"Chat_revoke">>("DELETE", "/chat/devices"),
};

/** An acknowledgement has only an ID. For an existing conversation refresh its
 * saved turn, bypassing both the query cache and the browser cache. */
export async function resumeTurn(thread: string, current: Turn, signal: AbortSignal): Promise<SavedTurn | undefined> {
  const byId = current.seq === 0;
  const path = byId ? "/chat/turns/" + enc(current.turnId) : "/chat/threads/" + enc(thread);
  const response = await openResponse(path, {
    cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(QUIET_MS)]),
  });
  if (!response.ok) throw new ApiError(response.status, "unavailable", "Cannot read the answer.");
  let turn: SavedTurn | undefined;
  if (byId) turn = await response.json();
  else {
    const saved: Schema["Chat.ChatThread"] = await response.json();
    if (saved.id !== thread) throw new Error("Invalid conversation.");
    turn = saved.turns.find(t => t.turnId === current.turnId);
    // An older thread view cannot establish which frames are new.
    if (!turn || turn.seq < current.seq) return undefined;
  }
  if (!turn || turn.turnId !== current.turnId || !Number.isSafeInteger(turn.seq) || turn.seq < 0 ||
      !["running", "completed", "failed", "cancelled", "interrupted"].includes(turn.state) ||
      typeof turn.answer !== "string" || !Array.isArray(turn.citations)) throw new Error("Invalid answer snapshot.");
  return turn;
}

/** A read is replayable. A generation is never retried by the reader. */
export async function stream(id: string, after: number, signal: AbortSignal, emit: (event: ChatEvent) => void) {
  // The server writes at least every 15 seconds. A quiet connection is a dead one, common on a phone
  // that changed networks, and nothing else reports it.
  const quiet = new AbortController();
  let timer = window.setTimeout(() => quiet.abort(), QUIET_MS);
  const heard = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(() => quiet.abort(), QUIET_MS);
  };
  try {
    const response = await openResponse("/chat/turns/" + enc(id) + "/events?after=" + after,
      { signal: AbortSignal.any([signal, quiet.signal]), headers: { accept: "text/event-stream" }, cache: "no-store" });
    if (!response.ok || !response.body) throw new ApiError(response.status, "unavailable", "Cannot read the answer.");
    await readEvents(response.body, after, emit, id, heard);
  } finally { window.clearTimeout(timer); }
}
const QUIET_MS = 45_000;

export async function readEvents(body: ReadableStream<Uint8Array>, after: number, emit: (event: ChatEvent) => void, turnId?: string, heard?: () => void) {
  const reader = body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  // Each seat's own answer has the same limit as the main one.
  const lengths = new Map<string, number>();
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error("Connection closed before the answer finished.");
      heard?.();
      buffer += decoder.decode(value, { stream: true });
      if (buffer.length > 1_048_576) throw new Error("Oversized event buffer.");
      const frames = buffer.split(/\r?\n\r?\n/);
      buffer = frames.pop()!;
      for (const frame of frames) {
        const data = frame.split(/\r?\n/).filter(x => x.startsWith("data:")).map(x => x.slice(5).trimStart()).join("\n");
        if (!data) continue;
        const event: ChatEvent = JSON.parse(data);
        if (!event || !Number.isSafeInteger(event.seq) || event.seq < 1 ||
          turnId !== undefined && event.turnId !== turnId ||
          !["stage", "source", "delta", "finished", "reply", "challenge", "link", "look"].includes(event.kind) ||
          typeof event.text !== "string" || event.text.length > 65536 ||
          (event.kind === "reply" || event.kind === "challenge") && typeof event.seat !== "string" ||
          event.kind === "link" && (typeof event.link?.title !== "string" || !/^https?:\/\//.test(event.link.url)) ||
          event.kind === "finished" && !["completed", "cancelled", "failed", "interrupted"].includes(event.state ?? "") ||
          event.kind === "source" && (!event.citation || !["title", "quote", "locator", "revision", "digest"]
            .every(k => typeof event.citation![k as keyof Citation] === "string"))) {
          throw new Error("Invalid answer event.");
        }
        if (event.seq <= after) continue;
        if (event.kind === "delta") {
          const total = (lengths.get(event.seat ?? "") ?? 0) + event.text.length;
          if (total > 65536 + 4096) throw new Error("Answer too long.");
          lengths.set(event.seat ?? "", total);
        }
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
