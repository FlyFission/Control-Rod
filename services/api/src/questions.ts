// An agent asks the person a question mid-run, as "park and resume": the author run ends with a
// question in QUESTION.json instead of finished work, the card waits on the person (Needs you), and
// their answer starts the next author run with the answer in its brief. Nothing is steered live; the
// run that asked has already ended, so the question never holds a process, a lease or a sandbox open.
//
// The question and the answer are events on the package (package.question, package.answer), so they
// are on the record with everything else and need no table or contract change.
import type { Db, Tx } from "./db/index.js";
import { type Actor, appendEvent } from "./events.js";
import { Refusal } from "./refusal.js";

/* eslint-disable @typescript-eslint/no-explicit-any -- records are validated JSON */
type Json = any;

/** The output an author writes to ask instead of finishing. */
export const QUESTION_FILE = "QUESTION.json";

export interface QuestionOption {
  label: string;
  consequence?: string;
}
export interface AgentQuestion {
  question: string;
  options: QuestionOption[];
  /** Index of the option the agent recommends, when it gave one. */
  recommended?: number;
  /** Why it recommends that option, briefly. */
  reason?: string;
}
export interface OpenQuestion extends AgentQuestion {
  package_id: string;
  revision: number;
  round: number;
  run_id: string;
  asked_at: string;
}

const clip = (s: unknown, n: number) => (typeof s === "string" ? s.trim().slice(0, n) : "");

/**
 * The question in an author's QUESTION.json, or null when it is not one this can show (then the run's
 * output is handled as finished work, as before). Two to four options; one may be recommended.
 */
export function parseQuestion(bytes: Buffer): AgentQuestion | null {
  let v: Json;
  try {
    v = JSON.parse(bytes.toString("utf8"));
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const question = clip(v.question, 500);
  if (!question || !Array.isArray(v.options)) return null;
  const options: QuestionOption[] = [];
  for (const o of v.options.slice(0, 4)) {
    const label = clip(typeof o === "string" ? o : o?.label, 80);
    if (!label) continue;
    const consequence = clip(o?.consequence, 240);
    options.push(consequence ? { label, consequence } : { label });
  }
  if (options.length < 2) return null;
  const r = v.recommended;
  const recommended = Number.isInteger(r) && r >= 0 && r < options.length ? (r as number) : undefined;
  const reason = clip(v.reason, 240);
  return { question, options, ...(recommended !== undefined ? { recommended } : {}), ...(reason ? { reason } : {}) };
}

/** The author's question among its outputs, if it asked one. */
export function questionIn(outputs: { name: string; bytes: Buffer }[]): AgentQuestion | null {
  const f = outputs.find((o) => o.name === QUESTION_FILE);
  return f ? parseQuestion(f.bytes) : null;
}

/** Records the question; the card then waits on the person. */
export async function recordQuestion(c: Tx, row: Json, q: AgentQuestion, agent: Actor): Promise<void> {
  await appendEvent(c, "package.question", row.package_id, agent, {
    revision: row.package_revision,
    round: row.round,
    run: row.id,
    ...q,
  });
}

interface Asked {
  run: string;
  revision: number;
  round: number;
  data: Json;
  at: string;
  answer?: { choice?: number; text?: string; by: Actor; at: string; by_policy?: PolicyRecord };
}

/** What a package.answer event records when Control Rod answered by policy (question-timeout.ts). */
export interface PolicyRecord {
  rule: "recommended-after-timeout";
  /** How long the question had waited, in seconds, and the wait the rule allows. */
  waited_seconds: number;
  timeout_seconds: number;
  /** The signing policy that let cards on this project run on their own, as policyRef records it. */
  policy?: Json;
}

/** Every question asked on these packages, with its answer when there is one, oldest first. */
async function asked(q: Db | Tx, packageIds: string[]): Promise<Map<string, Asked[]>> {
  const out = new Map<string, Asked[]>();
  if (packageIds.length === 0) return out;
  const { rows } = await q.query<{ body: Json }>(
    `select body from events where body->>'type' in ('package.question', 'package.answer') and body->>'subject' = any($1::text[]) order by seq`,
    [packageIds],
  );
  for (const { body } of rows) {
    const list = out.get(body.subject) ?? [];
    const d = body.data ?? {};
    if (body.type === "package.question") {
      list.push({ run: String(d.run), revision: Number(d.revision), round: Number(d.round), data: d, at: String(body.at) });
    } else {
      const it = list.find((x) => x.run === d.run);
      if (it) it.answer = { ...(d.choice !== undefined ? { choice: d.choice } : {}), ...(d.text ? { text: d.text } : {}), by: body.actor, at: String(body.at), ...(d.by_policy ? { by_policy: d.by_policy } : {}) };
    }
    out.set(body.subject, list);
  }
  return out;
}

function shape(pkg: string, a: Asked): OpenQuestion {
  const d = a.data;
  return {
    package_id: pkg,
    revision: a.revision,
    round: a.round,
    run_id: a.run,
    asked_at: a.at,
    question: String(d.question),
    options: Array.isArray(d.options) ? d.options : [],
    ...(d.recommended !== undefined ? { recommended: d.recommended } : {}),
    ...(d.reason ? { reason: d.reason } : {}),
  };
}

/**
 * The question each package waits on: asked by its latest author run at the current revision, and
 * not yet answered. A later run (a requeue, a return) means the question no longer stands.
 */
export async function openQuestions(q: Db | Tx, current: { id: string; revision: number; latestRunId?: string | undefined }[]): Promise<Map<string, OpenQuestion>> {
  const all = await asked(q, current.map((p) => p.id));
  const open = new Map<string, OpenQuestion>();
  for (const p of current) {
    const last = (all.get(p.id) ?? []).at(-1);
    if (!last || last.answer || last.revision !== p.revision) continue;
    if (p.latestRunId !== undefined && p.latestRunId !== last.run) continue;
    open.set(p.id, shape(p.id, last));
  }
  return open;
}

type Answered = OpenQuestion & { answer: { choice?: number; text?: string; by_policy?: PolicyRecord } };

/**
 * What the owner has answered at this revision, for the next author run: `latest` is the question
 * the last run at this round stopped on (that run's work is picked up), and `earlier` holds every other
 * answer at this revision, oldest first. Each author run starts fresh, so the owner's earlier
 * direction must travel in every brief, not only the one right after it was given.
 */
export async function answeredFor(q: Db | Tx, packageId: string, revision: number, round: number): Promise<{ latest: Answered | null; earlier: Answered[] } | null> {
  const list = ((await asked(q, [packageId])).get(packageId) ?? []).filter((a) => a.revision === revision && a.answer);
  if (list.length === 0) return null;
  const all = list.map((a) => ({ ...shape(packageId, a), answer: a.answer! }));
  const last = all.at(-1)!;
  const latest = last.round === round ? last : null;
  return { latest, earlier: latest ? all.slice(0, -1) : all };
}

function chosen(a: Answered): string[] {
  const chose = a.answer.choice !== undefined ? a.options[a.answer.choice]?.label : undefined;
  // An answer by policy says so: nobody chose it, the author's own recommendation stood.
  if (a.answer.by_policy) {
    return chose ? [`Nobody answered within ${minutes(a.answer.by_policy.timeout_seconds)}, so Control Rod took your own recommendation: **${chose}**. The owner can still change it.`] : [];
  }
  return [...(chose ? [`They chose: **${chose}**.`] : []), ...(a.answer.text ? [`They added: ${a.answer.text}`] : [])];
}

const minutes = (s: number) => (s >= 120 ? `${Math.round(s / 60)} minutes` : s >= 60 ? "a minute" : `${s} seconds`);

/** The answer Control Rod took by policy, as the card shows it: "Took the agent's suggestion". */
export interface PolicyAnswer {
  run_id: string;
  question: string;
  options: QuestionOption[];
  choice: number;
  answered_at: string;
  waited_seconds: number;
}

/**
 * The latest answer at this revision, when Control Rod gave it by policy and no person has answered
 * since, so the card can say which suggestion it took and offer to change it.
 */
export async function policyAnswerOf(q: Db | Tx, packageId: string, revision: number): Promise<{ policy_answer?: PolicyAnswer }> {
  const last = ((await asked(q, [packageId])).get(packageId) ?? []).filter((a) => a.revision === revision && a.answer).at(-1);
  const p = last?.answer?.by_policy;
  if (!last || !p || last.answer!.choice === undefined) return {};
  const s = shape(packageId, last);
  return { policy_answer: { run_id: s.run_id, question: s.question, options: s.options, choice: last.answer!.choice, answered_at: last.answer!.at, waited_seconds: Math.round(Number(p.waited_seconds)) } };
}

/**
 * Whether any question at this revision still stands on an answer Control Rod gave by policy. A later
 * question a person answered does not replace it, so automatic acceptance checks every answer, not
 * only the latest one that the card shows.
 */
export async function hasPolicyAnswer(q: Db | Tx, packageId: string, revision: number): Promise<boolean> {
  return ((await asked(q, [packageId])).get(packageId) ?? []).some((a) => a.revision === revision && Boolean(a.answer?.by_policy));
}

/** The brief section that carries the person's answers to the next author run. */
export function answerSection(a: { latest: Answered | null; earlier: Answered[] }): string {
  const lines: string[] = [];
  if (a.latest) {
    lines.push(
      // Said plainly when nobody answered: the author's own recommendation stood (question-timeout.ts).
      a.latest.answer.by_policy ? "## Your question was answered with your recommendation" : "## The owner answered your question",
      "",
      `Your last run stopped to ask: ${a.latest.question}`,
      "",
      ...chosen(a.latest),
      "",
      "Carry on from where that run stopped (its work is in previous/ and in the checkout) and finish the task with this answer. Do not ask the same question again.",
      "",
    );
  }
  if (a.earlier.length > 0) {
    lines.push(a.latest ? "## The owner's earlier answers, which still stand" : "## The owner's answers, which still stand", "");
    for (const e of a.earlier) lines.push(`- Asked: ${e.question} ${chosen(e).join(" ")}`.trimEnd());
    lines.push("", "Follow these answers too. Do not ask any of these questions again.", "");
  }
  return lines.join("\n");
}

/**
 * The notes the owner sent while an earlier run worked on this card (issue #383), oldest first. Null
 * when there are none. The owner's words, so they lead; where two notes differ, the newest stands.
 */
export function followUpSection(notes: string[]): string | null {
  if (notes.length === 0) return null;
  const quote = (t: string) => t.split(/\r?\n/).map((l) => `> ${l}`).join("\n");
  const body = notes.length === 1
    ? quote(notes[0]!)
    : notes.map((t, i) => `${i + 1}.\n${quote(t)}`).join("\n\n");
  return [
    notes.length === 1 ? "## The owner's note" : "## The owner's notes",
    "",
    `The owner sent ${notes.length === 1 ? "this" : "these, oldest first"} while an earlier run worked on this card. It is the owner's direction: follow it where it differs from the plan above${notes.length === 1 ? "" : ", and where two notes differ, the newest stands"}.`,
    "",
    body,
    "",
    "The earlier run's edits are still in your checkout. Carry on from them with this direction; do not start over unless the note asks you to.",
    "",
  ].join("\n");
}

/** What tells an author it may ask, and when not to. */
export const QUESTION_GUIDE = [
  "## If you need the owner to decide",
  "",
  "Make every routine call yourself, choosing the safe, conventional option, and say what you chose in your summary. Stop to ask only when a choice would change what the owner asked for, or cannot be undone, and no reasonable default exists.",
  "",
  `To ask, write ${QUESTION_FILE} in your outputs and end the run without finishing the work: {"question": "...", "options": [{"label": "...", "consequence": "..."}], "recommended": 0, "reason": "..."}. Give two to four options, one sentence each on what happens, and recommend one. Keep the work you have done; the next run continues from it with the owner's answer.`,
  "",
].join("\n");

/**
 * Said to the author when a person released the card by hand: they read the plan back and confirmed
 * it, its criteria and its assumptions (three-way communication), so asking about them again would only
 * stop the card for nothing.
 */
export const CONFIRMED_PLAN_SECTION = [
  "## The owner confirmed this plan",
  "",
  "The owner read this card back before it started and confirmed its objective, criteria and assumptions. Treat them as settled and do not ask about them. Ask only about something new that the plan does not cover and that meets the bar below.",
  "",
].join("\n");

/** The output where the author says in one sentence what changed. */
export const SUMMARY_FILE = "SUMMARY.txt";

/** Asks a card that ends in a pull request for the sentence its summary opens with (work-contracts.ts writerSentence). */
export const SUMMARY_GUIDE = [
  "## Say what changed in one sentence",
  "",
  `Write ${SUMMARY_FILE} in your outputs: one plain sentence, at most 120 characters, on what works differently now for someone using it. Name no files and claim no test results; Control Rod adds both. The owner reads it first, before merging.`,
  "",
].join("\n");

/** The output where an author lists the choices it made that the card did not settle. */
export const CHOICES_FILE = "CHOICES.json";

/** The output where an author says how it dealt with each finding of the last check. */
export const RESPONSE_FILE = "RESPONSE.md";

/** What the author wrote for the person about its own work. The checker judges the work itself, so these never reach it. */
export const AUTHOR_NOTES: ReadonlySet<string> = new Set([SUMMARY_FILE, CHOICES_FILE, RESPONSE_FILE]);

/**
 * Asks the author to name the choices a reviewer should check, so the person reviews a few decisions
 * instead of a whole diff. Shown on the card; "This is wrong" on one sends the card back with it.
 */
export const CHOICES_GUIDE = [
  "## Choices you made",
  "",
  `If you made a choice the card did not settle, and a reviewer would want to know it, list it in ${CHOICES_FILE} in your outputs: {"choices": [{"choice": "...", "if_wrong": "..."}]}. At most three, most important first. "choice" is one sentence on what you decided; "if_wrong" is one sentence on what changes if the person disagrees. Leave out routine calls. No file, or an empty list, is fine when nothing needs a second look.`,
  "",
].join("\n");

/** Checks an answer against the open question: one of its options, a note, or both. */
export function readAnswer(q: OpenQuestion, body: Json): { choice?: number; text?: string } {
  const choice = body?.choice;
  const text = clip(body?.text, 2000);
  if (choice !== undefined && !(Number.isInteger(choice) && choice >= 0 && choice < q.options.length)) {
    throw new Refusal(400, "invalid", "Choose one of the question's options");
  }
  if (choice === undefined && !text) throw new Refusal(400, "invalid", "Choose an option or write an answer");
  return { ...(choice !== undefined ? { choice } : {}), ...(text ? { text } : {}) };
}
