import { randomUUID } from "node:crypto";
import type { Db, Tx } from "../db/index.js";
import { checked, reject, type Image, type Message } from "./local.js";

/** What a turn says about one attachment. The content stays in its own row. */
export type FileRef = { id: string; title: string; kind: "text" | "image"; type: string; size: number };
export type Attachment = Omit<FileRef, "id" | "size"> & { body: Buffer };

export const MAX_FILES = 6;
/** All attached text of one question, and of the conversation sent along with it, in characters. */
export const TEXT_ROOM = 400_000;
/** The same for a model on this computer, which reads far less at once. */
export const LOCAL_TEXT_ROOM = 24_000;
const MAX_IMAGE = 1_500_000;
/** Largest request that can hold six pictures and the text. */
export const TURN_BODY_LIMIT = 16 * 1024 * 1024;

const STARTS: Record<string, (b: Buffer) => boolean> = {
  "image/png": (b) => b.subarray(0, 8).toString("hex") === "89504e470d0a1a0a",
  "image/jpeg": (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  "image/webp": (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP",
};

/** Pictures sent with a question. The bytes must be what the type says. */
export function pictures(input: unknown): Attachment[] {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > MAX_FILES) reject(`Attach at most ${MAX_FILES} pictures.`);
  return input.map((item: Record<string, unknown>) => {
    const title = checked(item.title, 512);
    const type = String(item.type);
    const body = Buffer.from(String(item.data), "base64");
    if (!STARTS[type]?.(body)) reject(`${title} is not a PNG, JPEG or WebP picture.`);
    if (body.length > MAX_IMAGE) reject(`${title} is too large. Attach a smaller copy.`);
    return { title, kind: "image" as const, type, body };
  });
}

export async function keep(c: Tx, thread: string, turn: string, files: Attachment[]): Promise<FileRef[]> {
  const refs: FileRef[] = [];
  for (const [i, f] of files.entries()) {
    const id = randomUUID();
    await c.query("insert into chat_files(id,thread,turn_id,position,kind,title,type,body) values($1,$2,$3,$4,$5,$6,$7,$8)", [
      id, thread, turn, i, f.kind, f.title, f.type, f.body,
    ]);
    refs.push({ id, title: f.title, kind: f.kind, type: f.type, size: f.kind === "text" ? f.body.toString("utf8").length : f.body.length });
  }
  return refs;
}

type Said = { question: string; answer: string; files?: FileRef[] };

/**
 * Earlier questions and answers as messages, each with what was attached to it, so a follow-up can still
 * be about the file. The newest files go first. One that no longer fits is named, never silently dropped.
 */
export async function recall(q: Db | Tx, turns: Said[], room: { text: number; images: number; bytes?: boolean; onMissing?: () => never }): Promise<Message[]> {
  let { text, images } = room;
  // A program that cuts by bytes takes less text in other alphabets.
  const sizes = room.bytes
    ? new Map((await q.query<{ id: string; n: number }>("select id,octet_length(body) as n from chat_files where kind='text' and id=any($1::text[])", [turns.flatMap((t) => (t.files ?? []).map((f) => f.id))])).rows.map((r) => [r.id, r.n]))
    : new Map<string, number>();
  const size = (f: FileRef) => sizes.get(f.id) ?? f.size;
  const wanted = new Set<string>();
  // If the second opinion follows the basis directly, include their shared file only
  // once, on the latest turn. Charge its bytes and image slot only there as well.
  const latest = new Map<string, Said>();
  for (const t of turns) for (const f of t.files ?? []) latest.set(f.id, t);
  const refs = (t: Said) => (t.files ?? []).filter((f) => latest.get(f.id) === t);
  for (const f of turns.toReversed().flatMap(refs)) {
    if (f.kind === "image" ? images > 0 : size(f) <= text) {
      wanted.add(f.id);
      if (f.kind === "image") images--;
      else text -= size(f);
    }
  }
  const rows = wanted.size
    ? (await q.query<{ id: string; body: Buffer }>("select id,body from chat_files where id=any($1::text[])", [[...wanted]])).rows
    : [];
  const bodies = new Map(rows.map((r) => [r.id, r.body]));
  return turns.flatMap((t): Message[] => {
    const files = refs(t).map((f) => ({ ...f, body: bodies.get(f.id) }));
    const lost = files.filter((f) => !f.body).map((f) => f.title);
    if (lost.length) room.onMissing?.();
    return [
      asking(
        t.question + (lost.length ? `\n\n[Attached then, not included now: ${lost.join(", ")}]` : ""),
        files.filter((f): f is typeof f & { body: Buffer } => !!f.body),
      ),
      { role: "assistant", content: t.answer },
    ];
  });
}

/** One question with its attachments. A document arrives whole, inside marks that name it. */
export function asking(question: string, files: Attachment[]): Message {
  const documents = files.filter((f) => f.kind === "text");
  const images: Image[] = files
    .filter((f) => f.kind === "image")
    .map((f) => ({ title: f.title, type: f.type, data: f.body.toString("base64") }));
  return {
    role: "user",
    content:
      question +
      documents.map((d) => `\n\n<document title=${JSON.stringify(d.title)}>\n${d.body.toString("utf8")}\n</document>`).join("") +
      (images.length ? `\n\n[Attached pictures, in order: ${images.map((i) => i.title).join(", ")}]` : ""),
    ...(images.length ? { images } : {}),
  };
}

export const textFile = (s: { title: string; text: string }): Attachment => ({
  title: s.title,
  kind: "text",
  type: "text/plain",
  body: Buffer.from(s.text, "utf8"),
});
