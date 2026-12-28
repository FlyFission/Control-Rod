import { ApiError, call, openResponse } from "../../api/client.js";

import type { components, operations } from "../../api/schema.js";

type Schema = components["schemas"];
type Success<K extends "Chat_list" | "Chat_create" | "Chat_pair" | "Chat_revoke" | "Chat_cancel"> =
  operations[K]["responses"][200]["content"]["application/json"];

export type Source = Schema["Chat.ChatSource"];
export type Depth = NonNullable<Schema["Chat.ChatStart"]["depth"]>;
export type Citation = Schema["Chat.ChatPassage"] | Schema["Chat.ChatCell"];
export type Proposal = Schema["Chat.ChatProposal"];
type ChatEvent = Schema["Chat.ChatFrame"];
type SavedTurn = Schema["Chat.ChatTurn"];

// Auto and a pending turn exist only during the optimistic local echo.
export type Turn = Omit<SavedTurn, "depth" | "reason" | "state"> & {
  depth: Depth;
  reason?: string;
  state: SavedTurn["state"] | "pending";
};
export type Question = Omit<Schema["Chat.ChatStart"], "requestKey" | "depth" | "parentTurnId"> & {
  depth: Depth;
  parentTurnId: string | null;
};

// Missing or inconsistent subscription configuration must never take the local path.
export function providerPool(caps: Schema["Chat.ChatCapabilities"] | undefined) {
  if (!caps?.enabled || (caps.cost === "local" || !caps.cost) && !caps.providers) return undefined;
  const ids = caps.providers;
  if (caps.cost !== "subscription" || !Array.isArray(ids) || !ids.length || ids.length > 4 ||
      ids[0] !== caps.model || ids[1] !== caps.challenger || (ids.length > 1) !== caps.challenge ||
      !ids.every(id => typeof id === "string" && /^(codex|claude|opencode-go\/[a-z0-9][a-z0-9._-]{0,79})$/.test(id)) ||
      new Set(ids.map(id => id.split("/")[0])).size !== ids.length) return [];
  return ids;
}

// Keep route identifiers on the wire and distinguish them from local model tags.
export const providerName = (id: string) => id === "codex" ? "ChatGPT plan (codex)" : id;
export const providerNames = (ids: string[]) => ids.map(providerName).join(", ");

const enc = encodeURIComponent;
export const chat = {
  capabilities: () => call<Schema["Chat.ChatCapabilities"]>("GET", "/chat/capabilities"),
  history: () => call<Success<"Chat_list">>("GET", "/chat/threads"),
  create: () => call<Success<"Chat_create">>("POST", "/chat/threads", {}),
  read: (id: string) => call<Schema["Chat.ChatThread"]>("GET", "/chat/threads/" + enc(id)),
  start: (id: string, body: Schema["Chat.ChatStart"]) =>
    call<Schema["Chat.ChatAttempt"]>("POST", "/chat/threads/" + enc(id) + "/turns", body),
  attempt: (id: string, key: string) =>
    call<Schema["Chat.ChatAttempt"]>("GET", "/chat/threads/" + enc(id) + "/attempts/" + enc(key)),
  stop: (id: string) => call<Success<"Chat_cancel">>("POST", "/chat/turns/" + enc(id) + "/cancel", {}),
  hold: (thread: string, turnId: string, title: string, body: string) =>
    call<Schema["Chat.ChatHold"]>("POST", "/chat/briefs/" + enc(thread) + "/proposals", { turnId, title, body }),
  withdraw: (id: string) => call<Schema["Chat.ChatHold"]>("POST", "/chat/proposals/" + enc(id) + "/withdraw", {}),
  pair: () => call<Success<"Chat_pair">>("POST", "/chat/devices", {}),
  revoke: () => call<Success<"Chat_revoke">>("DELETE", "/chat/devices"),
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
  const decoder = new TextDecoder("utf-8", { fatal: true });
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
          turnId !== undefined && event.turnId !== turnId ||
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
