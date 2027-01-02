import type { components } from "../../api/schema.js";
import { readString, writeString } from "../../lib/storage.js";

export type Seat = components["schemas"]["Chat.ChatSeat"];
export type Mode = "chat" | "council" | "deep";
export type Caps = components["schemas"]["Chat.ChatCapabilities"];
/** Who a person last asked, kept on this device. Never what they asked. */
export type Choice = { chat?: string; council?: string[]; deep?: string[]; web: boolean; challenge: boolean };

export const MODES: Record<Mode, { name: string; hint: string }> = {
  chat: { name: "Chat", hint: "One assistant answers." },
  council: { name: "Council", hint: "Several assistants answer on their own, side by side. One then sets out where they agree and differ." },
  deep: { name: "Deep research", hint: "Assistants read the web in parallel, check the main claims and write a cited report. Takes several minutes." },
};

export function seatsOf(caps: Caps | undefined): Seat[] {
  if (!caps?.enabled) return [];
  if (caps.seats) return caps.seats;
  const model = caps.model.trim();
  return model ? [{ id: "local", name: model, by: "This computer", place: "local", ready: true, web: false }] : [];
}

const KEY = "cr.chat-choice";
const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string").slice(0, 4) : undefined);
// An explicitly empty or unreadable roster must never select the default cloud assistants.
function councilIds(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((id): id is string => typeof id === "string" && !!id.trim()))].slice(0, 4);
}
export function loadChoice(): Choice {
  try {
    const v = JSON.parse(readString(KEY) ?? "{}") as Record<string, unknown>;
    const council = councilIds(v.council);
    const deep = list(v.deep);
    return {
      ...(typeof v.chat === "string" ? { chat: v.chat } : {}),
      ...(council ? { council } : {}),
      ...(deep ? { deep } : {}),
      web: v.web !== false,
      challenge: v.challenge === true,
    };
  } catch {
    return { web: true, challenge: false };
  }
}
export const saveChoice = (c: Choice) => writeString(KEY, JSON.stringify(c));

/** Who will be asked: a saved solo choice must never silently fall back to another provider. */
export function chosen(mode: Mode, choice: Choice, seats: Seat[]): Seat[] {
  const ready = seats.filter(s => s.ready);
  if (mode === "chat") return choice.chat === undefined ? ready.slice(0, 1) : ready.filter(s => s.id === choice.chat);
  // Research starts with Claude writing and ChatGPT checking, because ChatGPT opens the PDF files that standards and filings come in.
  const usual = ready.filter(s => s.place === "cloud").sort((a, b) => mode === "deep" ? Number(b.id === "claude") - Number(a.id === "claude") : 0);
  const wanted = mode === "council" ? councilIds(choice.council) : choice.deep;
  const picked = wanted ? wanted.flatMap(id => ready.filter(s => s.id === id)) : usual.length > 1 ? usual : ready;
  return (mode === "deep" ? picked.filter(s => s.web) : picked).slice(0, 4);
}

/** A maker's model ID in readable words: gemini-4-neon-medium is Gemini 4 Neon Medium. */
export function modelName(id: string) {
  return id.replace(/-\d{8}$/, "").replace(/(\d)-(?=\d)/g, "$1.").replace(/-/g, " ").replace(/(^| )[a-z]/g, c => c.toUpperCase());
}

export function names(seats: Seat[], key: "name" | "by" = "name") {
  return new Intl.ListFormat("en-US", { type: "conjunction" }).format([...new Set(seats.map(s => s[key]))]);
}

/** Whether an answer never left this computer. The server keeps these out of what a cloud assistant is told. */
export function isPrivate(turn: { model: string; lookup?: boolean }, seats: Seat[]) {
  const asked = turn.model.split(", ");
  return !!turn.lookup || !seats.some(s => s.place === "cloud" && asked.includes(s.name));
}

/** Text longer than this goes whole to assistants with room for it. A model on this computer gets the parts that match. */
const LONG = 32_768;

const utf8 = new TextEncoder();
/** How long a text is for Chat, and for an assistant whose program counts bytes. */
export type Size = { text: number; bytes: number };
export const sizeOf = (texts: string[]): Size => ({ text: texts.reduce((n, t) => n + t.length, 0), bytes: texts.reduce((n, t) => n + utf8.encode(t).length, 0) });

/** Why the chosen assistants cannot take what is attached, if so, and who can. */
export function cannotTake(mode: Mode, asked: Seat[], seats: Seat[], pictures: number, { text, bytes }: Size): { why: string; instead: Seat[] } | undefined {
  if (pictures && mode === "deep") return { why: "Deep research reads text only. Ask about a picture in Chat or Council.", instead: [] };
  const whole = text > LONG && asked.every(s => s.place === "cloud");
  const sees = (s: Seat) => !pictures || !!s.pictures;
  const holds = (s: Seat) => !whole || bytes <= (s.room ?? Infinity);
  const blind = asked.filter(s => !sees(s));
  const small = asked.filter(s => !holds(s));
  if (!blind.length && !small.length) return undefined;
  const able = (s: Seat) => s.ready && sees(s) && holds(s) && (mode !== "deep" || s.web);
  const kept = asked.filter(able);
  const least = mode === "council" ? 2 : 1;
  const others = seats.filter(s => able(s) && s.place === "cloud" && !kept.includes(s));
  const instead = [...kept, ...others.slice(0, Math.max(0, least - kept.length))];
  return {
    why: blind.length ? names(blind) + " cannot see pictures here." :
      `${names(small)} ${small.length > 1 ? "read" : "reads"} about ${Math.round(Math.min(...small.map(s => s.room!)) / 2000)} pages at a time. This is about ${Math.round(bytes / 2000)}.`,
    instead: instead.length >= least ? instead : [],
  };
}

// The current Chat contract exposes web access. Gemini can search but cannot open pages.
function researchPreview(seats: Seat[]) {
  const lead = seats[0]!;
  const web = seats.filter(s => s.web);
  const openers = web.filter(s => s.id !== "gemini");
  const readers = openers.length ? openers : web;
  const checker = readers.find(s => s.by !== lead.by) ?? readers[0];
  if (!checker) return "No reviewer available";
  const role = checker.id === lead.id ? "self-check" : checker.by === lead.by ? "same provider" : "different provider";
  return `Planned reviewer for ${lead.name}’s report: ${checker.name} (${role}${openers.length ? "" : ", search results only"})`;
}

/** Where a question goes, in one line beside Send. */
export function destination(mode: Mode, seats: Seat[], web: boolean, keepsPrivate = false, about = "", text = 0) {
  if (!seats.length) return "";
  const cloud = seats.filter(s => s.place === "cloud");
  const search = mode === "deep" ? " · searches the web · " + researchPreview(seats) : web && seats.some(s => s.web) ? " · can search the web" : "";
  const held = cloud.length && keepsPrivate ? ", without the private answers above" : "";
  return (cloud.length ? "Goes to " + names(cloud, "by") + " on your plan" + (cloud.length > 1 ? "s" : "") + held : "Stays on this computer") + search + (about ? " · can look into " + about : "") +
    (text > LONG && seats.some(s => s.place === "local") ? " · reads the parts that match your question" : "");
}
