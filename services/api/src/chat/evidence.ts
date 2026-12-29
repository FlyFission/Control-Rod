import { createHash } from "node:crypto";

/** A server-resolved snapshot. Supply only explicitly selected, currently readable
 * sources. Permission to read is never permission to transmit or execute. */
export interface TextSource {
  id: string;
  revision: string;
  title: string;
  text: string;
  authority?: string;
  date?: string;
  historical?: boolean;
  /** Original opaque handle for copies made by a trusted adapter. */
  lineage?: string;
}

export interface Citation {
  id: string;
  sourceId: string;
  revision: string;
  title: string;
  authority: string;
  date: string | null;
  historical: boolean;
  digest: string;
  excerptDigest: string;
  locator: string;
  quote: string;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

// Bound the in-memory scan independently of upstream upload and response limits.
// Refuse malformed Unicode before hashing (UTF-8 encoding replaces lone surrogates).
function validScope(sources: readonly TextSource[]): boolean {
  if (sources.length > 64) return false;
  let bytes = 0;
  const ids = new Set<string>();
  for (const s of sources) {
    if (ids.has(s.id) || !s.id || !s.revision || !s.title) return false;
    ids.add(s.id);
    for (const value of [s.id, s.revision, s.title, s.authority, s.date, s.lineage]) {
      if (value !== undefined && (typeof value !== "string" || value.length > 512 || /[\p{Cc}\p{Cs}]/u.test(value))) return false;
    }
    if (typeof s.text !== "string" || (s.historical !== undefined && typeof s.historical !== "boolean")) return false;
    bytes += Buffer.byteLength(s.text);
    if (bytes > 2_000_000 || /[\p{Cs}\0]/u.test(s.text)) return false;
  }
  return true;
}

function citation(source: TextSource, digest: string, line: number, quote: string): Citation {
  const ref = {
    sourceId: source.id, revision: source.revision, title: source.title,
    authority: source.authority ?? "Attached text", date: source.date ?? null,
    historical: source.historical ?? false, digest, excerptDigest: sha256(quote), locator: "L" + line,
  };
  return { ...ref, quote, id: "passage_" + sha256(JSON.stringify([ref, source.lineage ?? source.id])) };
}

function tokens(text: string): string[] {
  return text.match(/[\p{L}\p{N}_]+(?:[./:-][\p{L}\p{N}_]+)*/gu) ?? [];
}

const filler = new Set("a an and are as at be did do does for from how i in is it of on or the this to was what when where which who why with".split(" "));
const lines = /\r\n?|\n/;
const maxLine = 2048;

interface Match {
  source: TextSource;
  quote: string;
  line: number;
  identifiers: number;
  exact: number;
  overlap: number;
  qualification?: string;
}

function rank(a: Match, b: Match): number {
  return b.identifiers - a.identifiers ||
    Number(!!a.source.historical) - Number(!!b.source.historical) ||
    b.overlap - a.overlap || b.exact - a.exact ||
    Number(!!a.source.lineage && a.source.lineage !== a.source.id) -
    Number(!!b.source.lineage && b.source.lineage !== b.source.id) ||
    (a.source.id < b.source.id ? -1 : a.source.id > b.source.id ? 1 : a.line - b.line);
}

/** Line locators are one-based, including blank lines. Skip oversize lines
 * instead of presenting a truncated exception or a fabricated span. */
export function retrieveEvidence(question: string, sources: readonly TextSource[], limit = 5, diverse = false): Citation[] {
  if (!Number.isSafeInteger(limit) || limit < 1 || question.length > 32_768 || !validScope(sources)) return [];
  const words = new Set(tokens(question).filter(t => !filler.has(t.toLowerCase())).slice(0, 128));
  if (!words.size) return [];
  const folded = new Set([...words].map(t => t.toLowerCase()));
  const matches: Match[] = [];
  let scanned = 0;
  for (const source of sources) {
    const passages = source.text.split(lines, 50_001);
    for (const [index, quote] of passages.entries()) {
      if (++scanned > 50_000) return [];
      if (!quote.trim() || quote.length > maxLine) continue;
      let identifiers = 0;
      let exact = 0;
      const overlap = new Set<string>();
      for (const word of new Set(tokens(quote))) {
        if (words.has(word)) {
          exact++;
          if (/[\d_./:-]|[a-z][A-Z]|[A-Z]{2}/.test(word)) identifiers++;
        }
        const lower = word.toLowerCase();
        if (folded.has(lower)) overlap.add(lower);
      }
      if (!overlap.size) continue;
      const match: Match = { source, quote, line: index + 1, identifiers, exact, overlap: overlap.size };
      const next = passages[index + 1];
      if (next && /^\s*(?:except(?:ion|ions)?\b|unless\b|only if\b|provided that\b|\*\s)/i.test(next)) {
        if (next.length > maxLine) continue;
        match.qualification = next;
      }
      matches.push(match);
    }
  }
  const result: Citation[] = [];
  const seen = new Set<string>();
  const origins = new Map<string, string>();
  const digests = new Map<string, string>();
  const cap = Math.min(20, limit);
  // Prefer one relevant passage per selected document before filling remaining slots.
  // Keep qualifications attached and retain the duplicate-origin checks below.
  const order = matches.sort(rank);
  const first = new Map<string, Match>();
  if (diverse) for (const m of order) if (!first.has(m.source.id)) first.set(m.source.id,m);
  for (const { source, quote, line, qualification } of [...first.values(),...order]) {
    // Collapse reflowed copies without folding case, punctuation or negation.
    const key = JSON.stringify([quote.trim().replace(/\s+/gu, " "), qualification]);
    const origin = JSON.stringify([source.lineage ?? source.id, source.revision]);
    if (seen.has(key) || (origins.has(origin) && origins.get(origin) !== source.id)) continue;
    origins.set(origin, source.id);
    if (qualification && result.length + 2 > cap) continue;
    seen.add(key);
    const digest = digests.get(source.id) ?? sha256(source.text);
    digests.set(source.id, digest);
    result.push(citation(source, digest, line, quote));
    if (qualification) {
      seen.add(JSON.stringify([qualification.trim().replace(/\s+/gu, " "), undefined]));
      result.push(citation(source, digest, line + 1, qualification));
    }
    if (result.length >= cap) break;
  }
  return result;
}

/** The complete selected text, in order, as at most `limit` consecutive passages. Empty when the
 * text is too long to send whole, so a caller never presents part of a text as all of it. */
export function wholeText(sources: readonly TextSource[], limit: number, maxLength = 32_768): Citation[] {
  const total = sources.reduce((n, s) => n + s.text.length, 0);
  if (!sources.length || sources.length > limit || total > maxLength || !validScope(sources)) return [];
  // One passage per source, then the spare ones to whichever source has the longest passages.
  const parts = sources.map(() => 1);
  for (let spare = limit - sources.length; spare > 0; spare--) {
    const sizes = sources.map((s, i) => s.text.length / parts[i]!);
    const longest = sizes.indexOf(Math.max(...sizes));
    if (sizes[longest]! <= maxLine) break;
    parts[longest]!++;
  }
  return sources.flatMap((source, i) => {
    const digest = sha256(source.text);
    const rows = source.text.split(lines);
    const size = source.text.length / parts[i]!;
    const passages: { line: number; rows: string[] }[] = [];
    let length = 0;
    for (const [index, row] of rows.entries()) {
      const wanted = Math.min(parts[i]! - 1, Math.floor(length / size));
      if (passages.length <= wanted && (row.trim() || !passages.length)) passages.push({ line: index + 1, rows: [] });
      passages.at(-1)!.rows.push(row);
      length += row.length + 1;
    }
    return passages.filter((p) => p.rows.some((r) => r.trim())).map((p) => citation(source, digest, p.line, p.rows.join("\n")));
  });
}

export type ClaimStatus = "unavailable" | "stale" | "unconfirmed" | "disputed" | "quoted";

/** “Quoted” means a verbatim current passage only. Never infer review, factual
 * correctness or engineering support from text. Unknown paraphrases abstain. */
export function assessClaim(claim: string, hit: Citation, authorizedSources: readonly TextSource[]): ClaimStatus {
  if (!validScope(authorizedSources)) return "unavailable";
  const source = authorizedSources.find(s => s.id === hit.sourceId);
  if (!source) return "unavailable";
  if (source.historical || !/^L[1-9]\d{0,4}$/.test(hit.locator)) return "stale";
  const line = Number(hit.locator.slice(1));
  const quote = source.text.split(lines, 50_000)[line - 1];
  if (!quote?.trim() || quote.length > maxLine) return "stale";
  const expected = citation(source, sha256(source.text), line, quote);
  for (const field of Object.keys(expected) as (keyof Citation)[]) {
    if (expected[field] !== hit[field]) return "stale";
  }
  // Quantities require a separate authenticated tool record, even if copied.
  if (claim.length > maxLine || /\p{N}/u.test(claim)) return "unconfirmed";
  if (claim === quote) return "quoted";
  const frequency = /\b(?:daily|weekly|monthly|quarterly|annually|yearly)\b/g;
  const original = quote.match(frequency);
  const proposed = claim.match(frequency);
  if (original?.length === 1 && proposed?.length === 1 &&
      quote.replace(frequency, proposed[0]!) === claim &&
      !/\b(?:never|not|except|unless|may|possibly|or)\b/i.test(quote) &&
      ![original[0], proposed[0]].every(word => word === "annually" || word === "yearly")) {
    return "disputed";
  }
  return "unconfirmed";
}

type ReadGrant = (project: string, id: string, revision: string) => boolean;

function hasKeys(value: unknown, keys: readonly string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}

/** Local, read-only export adapter. The project, approved byte digest and live
 * grant lookup must come from the host, never from the submitted document.
 * No public route or authentication mechanism is supplied by this adapter. */
export function openTextExport(raw: string, project: string, pinnedDigest: string, mayRead: ReadGrant) {
  if (Buffer.byteLength(raw) > 2_500_000 || /\p{Cs}/u.test(raw) || sha256(raw) !== pinnedDigest) return null;
  let packet: unknown;
  try {
    packet = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!hasKeys(packet, ["version", "project", "sources"]) || packet.version !== "text-export/v1" ||
      !project || packet.project !== project || !Array.isArray(packet.sources) ||
      !packet.sources.length || packet.sources.length > 64) return null;

  const index = new Map<string, TextSource>();
  const fields = ["id", "revision", "title", "text", "authority", "date", "digest"] as const;
  for (const row of packet.sources as unknown[]) {
    if (!hasKeys(row, fields) || !fields.every(key => typeof row[key] === "string")) return null;
    const { id, revision, title, text, authority, date, digest } = row as Record<typeof fields[number], string>;
    if (!id || !revision || !title || !text || !authority || !date || index.has(id) ||
        !/^[a-zA-Z0-9_-]{1,128}$/.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date ||
        sha256(text) !== digest) return null;
    index.set(id, Object.freeze({ id, revision, title, text, authority, date }));
  }
  if (!validScope([...index.values()])) return null;

  function resolve(id: string): TextSource | undefined {
    const source = index.get(id);
    return source && mayRead(project, id, source.revision) === true ? source : undefined;
  }

  return {
    list(): string[] {
      return [...index.keys()].filter(id => resolve(id) !== undefined);
    },
    resolve,
    search(question: string, selected: readonly string[]): Citation[] {
      if (selected.length > index.size) return [];
      const allowed: TextSource[] = [];
      for (const id of selected) {
        const source = resolve(id);
        if (!source) return [];
        allowed.push(source);
      }
      return retrieveEvidence(question, allowed);
    },
    fetchPassage(id: string, revision: string, locator: string): Citation | undefined {
      const source = resolve(id);
      if (!source || source.revision !== revision || !/^L[1-9]\d{0,4}$/.test(locator)) return undefined;
      const line = Number(locator.slice(1));
      const quote = source.text.split(lines, 50_000)[line - 1];
      if (!quote?.trim() || quote.length > maxLine) return undefined;
      return citation(source, sha256(source.text), line, quote);
    },
    check(hit: Citation): "unavailable" | "stale" | "current" {
      const source = resolve(hit.sourceId);
      if (!source) return "unavailable";
      const status = assessClaim(hit.quote, hit, [source]);
      return status === "stale" || status === "unavailable" ? status : "current";
    },
    forget(id: string): void {
      index.delete(id);
    },
  };
}
