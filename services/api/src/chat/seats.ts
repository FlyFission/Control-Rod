import type { Message, Provider } from "./local.js";
import { ChatFailure } from "./local.js";

export type Link = { url: string; title: string };
/** What a seat sends back while it works. */
export type Part = { text: string } | { link: Link } | { stage: string } | { moved: string } | { looked: string; links?: Link[] };
export type Ask = { messages: Message[]; web: boolean; signal: AbortSignal };
export type Status = { ready: boolean; model?: string; note?: string };

/** A seat reached for something other than words, and was stopped before it ran. */
export class Reached extends ChatFailure {}

/** One assistant at the table. A cloud seat runs its vendor's own program under the owner's own sign-in. */
export type Seat = {
  id: string;
  name: string;
  by: string;
  place: "cloud" | "local";
  web: boolean;
  /** It searches but cannot open a page, so what it finds still needs checking at the source. */
  searchOnly?: true;
  /** It can see pictures. */
  pictures?: true;
  /** How much attached text it takes in one question, in characters, when that is less than Chat allows. */
  room?: number;
  /** The same assistant without look-ups, for work that must rest on what is already written. */
  alone?: Seat;
  status(): Promise<Status>;
  ask(ask: Ask): AsyncIterable<Part>;
};

/** Ollama treats a bare name and its :latest tag as one model. */
export const modelTag = (name: string) => name.trim().toLowerCase().replace(/:latest$/, "");

/** A model on this computer, as a seat. */
export function localSeat(id: string, model: () => Promise<string>, provider: Provider, called = "On this computer", pictures = false): Seat {
  return {
    id,
    name: called,
    by: "This computer",
    place: "local",
    web: false,
    ...(pictures ? { pictures: true as const } : {}),
    async status() {
      const name = await model().catch(() => "");
      return name ? { ready: true, model: name } : { ready: false, note: "Start a model server on this computer." };
    },
    async *ask({ messages, signal }) {
      const name = await model();
      if (!name) throw new ChatFailure("No model is running on this computer.");
      for await (const text of provider(name, messages, signal)) yield { text };
    },
  };
}

/** Only web pages count as sources. Anything else a program reports is dropped. */
export function webLink(url: unknown, title?: unknown): Link | undefined {
  // An address shortened with dots leads nowhere.
  if (typeof url !== "string" || url.length > 2048 || /\.\.\.|…/.test(url)) return undefined;
  try {
    const at = new URL(url);
    if (at.protocol !== "https:" && at.protocol !== "http:") return undefined;
    if (at.username || at.password) return undefined;
    at.searchParams.delete("utm_source");
    const name = typeof title === "string" && title.trim() ? title.trim().replace(/\s+/g, " ").slice(0, 300) : at.hostname;
    return { url: at.href, title: name };
  } catch {
    return undefined;
  }
}

/** One page under several spellings: a section of it, another letter case, with or without www. */
export function samePage(url: string): string {
  const at = new URL(url);
  return (at.host.replace(/^www\./, "") + at.pathname.replace(/\/$/, "") + at.search).toLowerCase();
}

/** Services whose whole purpose is to pass a reader on to the page itself. */
const RESOLVERS = /^(dx\.)?doi\.org$|^hdl\.handle\.net$|^purl\.org$/;
/** Whether an address now leads to a different site, as an abandoned or sold name does. */
export function leadsAway(from: string, to: string): boolean {
  const [a, b] = [new URL(from).hostname, new URL(to).hostname];
  const site = (host: string) => host.split(".").slice(-2).join(".");
  return !RESOLVERS.test(a) && site(a) !== site(b);
}

/** Takes the links to given pages out of a text and keeps the words. */
export function unlink(text: string, pages: Set<string>): string {
  if (!pages.size) return text;
  return text.replace(LINK, (all, label: string | undefined, angled: string | undefined, plain: string | undefined, bare: string | undefined) => {
    const link = webLink(angled ?? plain ?? bare!.replace(/[.,;:!?]+$/, ""));
    return link && pages.has(samePage(link.url)) ? `${label ?? "a page"} (this address now leads to another site)` : all;
  });
}

/** Whether an address is a public name, not a machine on this computer's own network. */
export function publicPage(url: string): boolean {
  const host = new URL(url).hostname.toLowerCase().replace(/\.$/, "");
  return (
    host.includes(".") &&
    !host.startsWith("[") &&
    !/^[\d.]+$/.test(host) &&
    !/\.(localhost|local|lan|internal|intranet|corp|home\.arpa|ts\.net)$/.test(host)
  );
}

// A Markdown link, plain or in angle brackets, or a bare address. Addresses may hold (bracketed) parts.
const LINK =
  /\[([^\]\n]{1,300})\]\((?:<(https?:\/\/[^\s>]+)>|(https?:\/\/(?:[^\s()]|\([^\s()]*\))+))\)|(https?:\/\/(?:[^\s<>()\]"'`]|\([^\s<>()]*\))+)/g;

/** The links written in an answer, in order, once each. */
export function linksIn(text: string): Link[] {
  const found = new Map<string, Link>();
  for (const m of text.matchAll(LINK)) {
    const link = webLink(m[2] ?? m[3] ?? m[4]!.replace(/[.,;:!?]+$/, ""), m[1]);
    if (link && !found.has(link.url)) found.set(link.url, link);
  }
  return [...found.values()];
}

/** The first JSON object in a model's reply, which may be wrapped in words or a code fence. */
export function firstObject(text: string): Record<string, unknown> | undefined {
  for (let from = text.indexOf("{"); from !== -1; from = text.indexOf("{", from + 1)) {
    let depth = 0;
    let quoted = false;
    for (let i = from; i < text.length; i++) {
      const c = text[i];
      if (quoted) {
        if (c === "\\") i++;
        else if (c === '"') quoted = false;
      } else if (c === '"') quoted = true;
      else if (c === "{") depth++;
      else if (c === "}" && --depth === 0) {
        try {
          return JSON.parse(text.slice(from, i + 1)) as Record<string, unknown>;
        } catch {
          break;
        }
      }
    }
  }
  return undefined;
}
