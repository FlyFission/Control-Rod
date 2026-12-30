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
export function loadChoice(): Choice {
  try {
    const v = JSON.parse(readString(KEY) ?? "{}") as Record<string, unknown>;
    const council = list(v.council);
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
  const wanted = choice[mode];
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

/** Why the chosen assistants cannot take the attached pictures, if so. */
export function cannotSee(mode: Mode, asked: Seat[], pictures: number): string {
  if (!pictures) return "";
  if (mode === "deep") return "Deep research reads text only. Ask about a picture in Chat or Council.";
  const blind = asked.filter(s => !s.pictures);
  return blind.length ? names(blind) + " cannot see pictures here. Choose another assistant or remove the picture." : "";
}

/** Where a question goes, in one line beside Send. */
export function destination(mode: Mode, seats: Seat[], web: boolean, keepsPrivate = false, about = "") {
  if (!seats.length) return "";
  const cloud = seats.filter(s => s.place === "cloud");
  const search = mode === "deep" ? " · searches the web" : web && seats.some(s => s.web) ? " · can search the web" : "";
  const held = cloud.length && keepsPrivate ? ", without the private answers above" : "";
  return (cloud.length ? "Goes to " + names(cloud, "by") + " on your plan" + (cloud.length > 1 ? "s" : "") + held : "Stays on this computer") + search + (about ? " · can look into " + about : "");
}
