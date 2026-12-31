import type { AgentQuestion, AttentionItem, CrEvent, WorkPackage } from "../../api/types.js";

/**
 * The decision log, read from records that already exist: the event chain (GET /events), what waits
 * now (GET /inbox) and the cards as they stand (GET /packages). Nothing here is stored, and nothing
 * here decides. It keeps four rules:
 *
 * - Whose hand it was comes from the event's own actor. An answer taken by policy is the policy's,
 *   whatever else the entry says, and an agent is never shown as a person.
 * - A later decision never changes an earlier one: both stay, each pointing to the other.
 * - What was never recorded is said to be missing. No text here fills a gap with a guess.
 * - Only what the history read so far proves is claimed. `complete` says whether that is all of it.
 */

/** Whose hand made a decision. */
export type Hand = "person" | "policy" | "system" | "agent";

export interface Who {
  hand: Hand;
  /** The recorded id: a user name, a member id, a policy id or an agent baseline. */
  id: string;
}

export type EntryKind =
  | "question"
  | "release"
  | "accept"
  | "accept-with-findings"
  | "return"
  | "reject"
  | "independence-override"
  | "recheck-override"
  | "reconcile"
  | "confirm"
  | "resolve"
  | "person-verification"
  | "scram-pull"
  | "scram-review"
  | "scram-restart"
  | "signing-policy"
  | "autonomy"
  | "change-request"
  /** Something the Inbox lists as waiting that is not an agent's question. */
  | "waiting";

export interface LogOption {
  label: string;
  consequence?: string;
  recommended: boolean;
  chosen: boolean;
}

export interface LogCard {
  id: string;
  /** Absent when the card list could not be read or does not hold the card. */
  title?: string;
  /** The revision decided on; absent when the entry does not record one. */
  revision?: number;
}

/** The check recorded before a decision on the same version. */
export type CheckBasis =
  | { state: "found"; seq: number; outcome: string; round?: number; findings?: number; newerWork: boolean }
  /** All of the history was read and holds none. */
  | { state: "none" }
  /** None in the history read so far, and there is more. */
  | { state: "not-read" };

/** Whether the work changed after the decision, as far as the records show. */
export interface Since {
  state: "changed" | "same" | "unknown";
  text: string;
}

export interface EntryRef {
  key: string;
  headline: string;
  at: string;
}

export interface LogEntry {
  key: string;
  kind: EntryKind;
  /** open: waits now. decided: someone or something chose. lapsed: asked, never answered, waits no more. */
  state: "open" | "decided" | "lapsed";
  headline: string;
  /** What was chosen, for a question. */
  chose?: string;
  /** Words written with an answer. */
  wrote?: string;
  /** Facts about why it was asked or decided, each as recorded. */
  why: string[];
  /** Things a reader would look for here that the record does not hold. */
  missing: string[];
  options?: LogOption[];
  who?: Who;
  /** Present when a person pressed under a signing policy that asked for no passkey on this step. */
  underPolicyVersion?: number;
  /** When it was decided; for an open or lapsed entry, when it was asked. */
  at: string;
  askedAt?: string;
  card?: LogCard;
  /** Who else it waits on, for an open entry that is not the viewer's. */
  waitingOn?: string;
  /** The chain entries it was read from, oldest first. */
  seqs: number[];
  runId?: string;
  /** The recorded decision's id, to read its reason and signature from the card. */
  decisionId?: string;
  subjectDigest?: string;
  check?: CheckBasis;
  since?: Since;
  setAsideBy?: EntryRef;
  setsAside: EntryRef[];
  /** The Inbox item behind an open entry: where it is settled. */
  item?: AttentionItem;
}

export interface LogInput {
  /** Events in any order; duplicates are dropped. They must run unbroken from the newest back. */
  events: readonly CrEvent[];
  /** Whether `events` reaches the first entry of the chain. */
  complete: boolean;
  /** Undefined while the Inbox could not be read. */
  waiting?: { mine: readonly AttentionItem[]; others: readonly AttentionItem[] } | undefined;
  /** Undefined while the cards could not be read. */
  packages?: readonly Pick<WorkPackage, "id" | "title" | "revision">[] | undefined;
}

export interface DecisionLog {
  open: LogEntry[];
  past: LogEntry[];
}

type Data = Record<string, unknown>;
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const int = (v: unknown): number | undefined => (typeof v === "number" && Number.isInteger(v) ? v : undefined);
const dataOf = (e: CrEvent): Data => ((e as { data?: unknown }).data ?? {}) as Data;
/** Revision 0 is version 1, as the Board counts them. */
const version = (revision: number) => `version ${revision + 1}`;
const onVersion = (revision: number | undefined) => (revision === undefined ? "" : ` ${version(revision)}`);

/** Whose hand an event records. A policy named on the entry wins over any other reading. */
export function whoOf(e: Pick<CrEvent, "actor">, byPolicy: boolean): Who {
  const { kind, id } = e.actor;
  if (byPolicy) return { hand: "policy", id };
  if (kind === "human") return { hand: "person", id };
  return { hand: kind === "agent" ? "agent" : "system", id };
}

const GATES: Record<string, { kind: EntryKind; done: string }> = {
  "decision.release": { kind: "release", done: "Released" },
  "decision.accept": { kind: "accept", done: "Accepted" },
  "decision.accept-with-findings": { kind: "accept-with-findings", done: "Accepted with findings:" },
  "decision.return": { kind: "return", done: "Sent back" },
  "decision.reject": { kind: "reject", done: "Rejected" },
};

/** Decisions that rest on a check of the work. */
const RESTS_ON_CHECK: ReadonlySet<EntryKind> = new Set(["accept", "accept-with-findings", "return", "reject", "recheck-override"]);
/** Decisions about the work as it was, which later work on the same version overtakes. */
const RESTS_ON_WORK: ReadonlySet<EntryKind> = new Set(["accept", "accept-with-findings", "independence-override", "recheck-override", "confirm"]);
/** Events that mean the work itself moved. */
const WORK_MOVED: ReadonlySet<string> = new Set(["package.output", "package.edited", "preparation.edited", "preparation.resolved", "preparation.basis-refreshed"]);
/** Decisions that end the version they are made on, and with it what was decided on that version. */
const ENDS_VERSION: ReadonlySet<EntryKind> = new Set(["return", "reject"]);

const STEP_WORDS: Record<string, string> = { auto: "Control Rod does it", click: "a press", passkey: "a passkey" };

function stepsText(steps: unknown): string | undefined {
  if (!steps || typeof steps !== "object") return undefined;
  const parts = Object.entries(steps as Data).flatMap(([step, mode]) => {
    const words = typeof mode === "string" ? (STEP_WORDS[mode] ?? mode) : undefined;
    return words ? [`${step.replaceAll("-", " ").replaceAll("_", " ")}: ${words}`] : [];
  });
  return parts.length ? parts.join("; ") : undefined;
}

function optionsOf(raw: unknown, recommended: number | undefined, chosen: number | undefined): LogOption[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((o: unknown, i) => {
    const label = str((o as Data | null)?.["label"]) ?? `Option ${i + 1} (its words were not recorded)`;
    const consequence = str((o as Data | null)?.["consequence"]);
    return { label, ...(consequence ? { consequence } : {}), recommended: i === recommended, chosen: i === chosen };
  });
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);
const minutes = (seconds: number) => {
  const m = Math.max(1, Math.round(seconds / 60));
  return m === 1 ? "1 minute" : `${m} minutes`;
};

/** One question with its answer. `since` dates a question the Inbox holds whose entry is not read yet. */
function questionEntry(card: string, q: Data | undefined, asked: CrEvent | undefined, answer: CrEvent | undefined, since?: string): LogEntry {
  const a = answer ? dataOf(answer) : undefined;
  const recommended = int(q?.["recommended"]);
  const choice = int(a?.["choice"]);
  const options = optionsOf(q?.["options"], recommended, choice);
  const revision = int(q?.["revision"]) ?? int(a?.["revision"]);
  const runId = str(q?.["run"]) ?? str(a?.["run"]);
  const policy = a?.["by_policy"] as Data | undefined;
  const why: string[] = [];
  const missing: string[] = [];
  const reason = str(q?.["reason"]);
  if (reason) why.push(`The agent's reason: ${reason}`);
  if (policy) {
    const waited = int(policy["waited_seconds"]);
    why.push(`Nobody answered${waited === undefined ? " in time" : ` for ${minutes(waited)}`}, so Control Rod took the option the agent recommended. No person chose it.`);
  }
  if (q === undefined) missing.push("The question is not in the history read so far, only its answer.");
  else if (recommended === undefined) missing.push("The agent recommended no option.");
  const chosen = choice === undefined ? undefined : (options[choice]?.label ?? `Option ${choice + 1}`);
  const wrote = str(a?.["text"]);
  if (answer && chosen === undefined && !wrote) missing.push("What was answered was not recorded.");
  return {
    key: `question:${runId ?? asked?.seq ?? answer?.seq}`,
    kind: "question",
    state: answer ? "decided" : "lapsed",
    headline: str(q?.["question"]) ?? "An agent's question (its words are not in the history read)",
    ...(chosen ? { chose: chosen } : {}),
    ...(wrote ? { wrote } : {}),
    why,
    missing,
    ...(options.length ? { options } : {}),
    ...(answer ? { who: whoOf(answer, policy !== undefined) } : {}),
    at: answer?.at ?? asked?.at ?? since ?? "",
    ...(asked ? { askedAt: asked.at } : {}),
    card: { id: card, ...(revision !== undefined ? { revision } : {}) },
    seqs: [asked, answer].flatMap((e) => (e ? [e.seq] : [])),
    ...(runId ? { runId } : {}),
    setsAside: [],
  };
}

/** One recorded act as an entry, or null for an event that is not a decision. */
function actEntry(e: CrEvent): LogEntry | null {
  const d = dataOf(e);
  const revision = int(d["revision"]);
  const reason = str(d["reason"]);
  const base = { key: `entry:${e.seq}`, state: "decided" as const, why: [] as string[], missing: [] as string[], at: e.at, seqs: [e.seq], setsAside: [] };
  const digest = str(d["subject_digest"]);
  const bound = digest ? { subjectDigest: digest } : {};
  const card = (id: string | undefined): { card?: LogCard } => (id ? { card: { id, ...(revision !== undefined ? { revision } : {}) } } : {});

  const gate = GATES[e.type];
  if (gate) {
    const policy = str(d["signing_policy"]);
    const policyVersion = int(d["policy_version"]);
    const who = whoOf(e, policy !== undefined && e.actor.kind === "system");
    const decisionId = str(d["decision"]);
    return {
      ...base,
      kind: gate.kind,
      headline: `${gate.done}${onVersion(revision)}`,
      why: who.hand === "policy" ? [`Your signing policy${policyVersion === undefined ? "" : ` (version ${policyVersion})`} lets Control Rod take this step. No person pressed or signed it.`] : [],
      missing: who.hand === "system" ? ["The entry names no policy that let Control Rod do this."] : [],
      who,
      ...(who.hand === "person" && policyVersion !== undefined ? { underPolicyVersion: policyVersion } : {}),
      ...card(e.subject),
      ...(decisionId ? { decisionId } : {}),
      ...bound,
    };
  }

  // Every other act counts only as a person's: a daemon settling a run, for one, is not a decision.
  if (e.actor.kind !== "human") return null;
  const who = whoOf(e, false);
  const because = reason ? [reason] : [];
  const noReason = reason ? [] : ["No reason was recorded."];
  switch (e.type) {
    case "run.independence-override":
      return { ...base, kind: "independence-override", headline: "Let the check run on the author's own agent", why: because, missing: noReason, who, ...card(str(d["package"])), runId: e.subject, ...bound };
    case "package.recheck-override":
      return { ...base, kind: "recheck-override", headline: "Allowed one more check after a failed one", why: because, missing: noReason, who, ...card(e.subject), ...bound };
    case "run.reconciled": {
      const how = str(d["disposition"])?.replaceAll("-", " ");
      return { ...base, kind: "reconcile", headline: "Settled a run whose outcome was unknown", ...(how ? { chose: how } : {}), missing: ["The entry does not hold the evidence given; the run does."], who, ...card(str(d["package"])), runId: e.subject };
    }
    case "preparation.confirmed": {
      const requirements = str((d["requirements_digest"] as Data | undefined)?.["value"]);
      return { ...base, kind: "confirm", headline: "Confirmed the requirements", missing: revision === undefined ? ["The entry does not say which version."] : [], who, ...card(e.subject), ...(requirements ? { subjectDigest: requirements } : {}) };
    }
    case "preparation.resolved":
      return { ...base, kind: "resolve", headline: "Settled an open question in the requirements", missing: ["The entry does not hold the question or the answer; the card does."], who, ...card(e.subject) };
    case "person-verification.recorded":
      return { ...base, kind: "person-verification", headline: "Recorded a person's own check", missing: ["The entry does not name the card or the result; the card's page lists them."], who };
    case "scram.pulled":
      return { ...base, kind: "scram-pull", headline: d["drill"] === true ? "Pulled SCRAM as a drill" : "Pulled SCRAM", why: because, missing: noReason, who };
    case "quarantine-review.recorded":
      return { ...base, kind: "scram-review", headline: "Reviewed a run SCRAM stopped", missing: ["The entry does not name the run or the outcome."], who };
    case "scram-restart.recorded":
      return { ...base, kind: "scram-restart", headline: "Restarted work after a SCRAM", missing: ["The entry does not name the SCRAM it lifts."], who };
    case "project.signing-policy-set":
    case "settings.default-signing-policy-set": {
      const v = int(d["version"]);
      const steps = stepsText(d["steps"]);
      const where = e.type === "project.signing-policy-set" ? `project ${e.subject}` : "every project without its own";
      return { ...base, kind: "signing-policy", headline: `Chose what needs a passkey, for ${where}`, chose: `${capital(str(d["preset"]) ?? "own")} settings${v === undefined ? "" : `, version ${v}`}`, why: steps ? [steps] : [], who, ...bound };
    }
    case "project.autonomy-set": {
      const to = int(d["to"]);
      const from = int(d["from"]);
      return { ...base, kind: "autonomy", headline: `Set how far agents may go alone, for project ${e.subject}`, ...(to === undefined ? {} : { chose: `Level ${to}` }), why: from === undefined ? [] : [`It was level ${from} before.`], who };
    }
    case "change-request.status-changed": {
      const to = str(d["to"]);
      if (to !== "approved" && to !== "rejected" && to !== "withdrawn") return null;
      return { ...base, kind: "change-request", headline: `Change request ${e.subject}`, chose: capital(to), why: because, missing: noReason, who };
    }
    default:
      return null;
  }
}

const WAITING_HEADLINE: Record<AttentionItem["kind"], string> = {
  release: "Start work on this card?",
  accept: "Accept this work?",
  confirm: "Confirm these requirements?",
  dispute: "The check did not pass. What next?",
  unfinished: "The work did not finish. What next?",
  permission: "An agent is held. Let it go on?",
  lost: "A run was lost. What next?",
  scram: "Work is stopped. Restart it?",
  question: "An agent asks",
};

const OFFERED: Record<string, string> = {
  release: "Release", accept: "Accept", "accept-with-findings": "Accept with findings", return: "Send back", reject: "Reject", confirm: "Confirm",
};

function waitingEntry(item: AttentionItem, asked: CrEvent | undefined, theirs: boolean): LogEntry {
  const q = item.question as AgentQuestion | undefined;
  const common = {
    state: "open" as const,
    at: item.since,
    askedAt: item.since,
    item,
    ...(theirs ? { waitingOn: item.waiting_on ?? "someone else" } : {}),
    setsAside: [],
  };
  if (item.kind === "question" && q) {
    const e = questionEntry(q.package_id, q as unknown as Data, asked, undefined, item.since);
    return { ...e, ...common, key: `question:${q.run_id}`, runId: q.run_id, card: { id: q.package_id, title: item.title, revision: q.revision }, why: [...e.why, ...(theirs && item.reason ? [item.reason] : [])] };
  }
  const offered = (item.decisions ?? []).flatMap((c) => (OFFERED[c] ? [{ label: OFFERED[c], recommended: false, chosen: false }] : []));
  return {
    ...common,
    key: `waiting:${item.kind}:${item.package_id ?? item.scram_id ?? item.capture_id ?? item.title}`,
    kind: "waiting",
    headline: WAITING_HEADLINE[item.kind],
    why: [item.detail, ...(theirs && item.reason ? [item.reason] : [])].filter(Boolean),
    missing: [],
    ...(offered.length ? { options: offered } : {}),
    ...(item.package_id ? { card: { id: item.package_id, title: item.title, ...(item.package_revision !== undefined ? { revision: item.package_revision } : {}) } } : {}),
    seqs: [],
    ...(item.subject_digest ? { subjectDigest: item.subject_digest.value } : {}),
  };
}

const refTo = (e: LogEntry): EntryRef => ({ key: e.key, headline: e.headline, at: e.at });
const lastSeq = (e: LogEntry) => e.seqs.at(-1) ?? 0;

/** Points each decision and the later one that set it aside at each other. */
function linkSetAside(entries: LogEntry[]): void {
  const oldestFirst = [...entries].sort((a, b) => lastSeq(a) - lastSeq(b));
  const link = (older: LogEntry, newer: LogEntry) => {
    older.setAsideBy = refTo(newer);
    newer.setsAside.push(refTo(older));
  };
  // Sending back or rejecting ends the version, and with it what was approved on it. An answer to an
  // agent's question is not an approval, and no record says the return took it back.
  oldestFirst.forEach((later, i) => {
    if (!ENDS_VERSION.has(later.kind) || later.card?.revision === undefined) return;
    for (const earlier of oldestFirst.slice(0, i))
      if (!earlier.setAsideBy && earlier.kind !== "question" && earlier.card?.id === later.card.id && earlier.card.revision === later.card.revision) link(earlier, later);
  });
  // A standing choice holds until the next one for the same thing; a question until the next on its card.
  const latest = new Map<string, LogEntry>();
  for (const e of oldestFirst) {
    const slot = e.kind === "signing-policy" || e.kind === "autonomy" ? e.headline : e.kind === "question" && e.card ? `question:${e.card.id}` : undefined;
    if (slot === undefined) continue;
    const before = latest.get(slot);
    if (before && !before.setAsideBy && (e.kind !== "question" || before.state === "lapsed")) link(before, e);
    latest.set(slot, e);
  }
}

function checkBefore(e: LogEntry, onCard: readonly CrEvent[], complete: boolean): CheckBasis {
  const at = lastSeq(e);
  const same = onCard.filter((x) => x.seq < at && int(dataOf(x)["revision"]) === e.card?.revision);
  const check = same.filter((x) => x.type === "package.pre-checked").at(-1);
  if (!check) return { state: complete ? "none" : "not-read" };
  const d = dataOf(check);
  const round = int(d["round"]);
  const findings = int(d["findings"]);
  return {
    state: "found",
    seq: check.seq,
    outcome: str(d["outcome"]) ?? "outcome not recorded",
    ...(round !== undefined ? { round } : {}),
    ...(findings !== undefined ? { findings } : {}),
    newerWork: same.some((x) => x.type === "package.output" && x.seq > check.seq),
  };
}

function sinceThen(e: LogEntry, onCard: readonly CrEvent[], packages: LogInput["packages"]): Since {
  const { id, revision } = e.card!;
  if (!packages) return { state: "unknown", text: "The cards could not be read, so this cannot say whether the work changed." };
  const now = packages.find((p) => p.id === id);
  if (!now) return { state: "unknown", text: "The card is not in the list of cards, so this cannot say whether the work changed." };
  if (revision === undefined && !RESTS_ON_WORK.has(e.kind)) return { state: "unknown", text: "The entry does not record a version, so this cannot say whether the work changed." };
  // Sending work back is what opens the next version, so that alone is not a later change.
  if (e.kind === "return" && revision !== undefined && now.revision === revision + 1) return { state: "same", text: `Sending it back opened ${version(now.revision)}, and the card is still on it.` };
  if (revision !== undefined && now.revision > revision) return { state: "changed", text: `The card is now ${version(now.revision)}. This was about ${version(revision)}.` };
  if (RESTS_ON_WORK.has(e.kind)) {
    const later = onCard.filter((x) => x.seq > lastSeq(e));
    const mismatch = later.find((x) => x.type === "output.mismatch");
    if (mismatch) return { state: "changed", text: `A stored file stopped matching its recorded digest afterwards (entry ${mismatch.seq}).` };
    const moved = later.find((x) => WORK_MOVED.has(x.type));
    if (moved) return { state: "changed", text: `The work changed afterwards (entry ${moved.seq}, ${moved.type === "package.output" ? "new output" : "an edit"}).` };
    return { state: "same", text: revision === undefined ? "No later change to the work is recorded." : `The card is still ${version(revision)}, and no later change to the work is recorded.` };
  }
  return { state: "same", text: `The card is still ${version(revision!)}.` };
}

/** Why Control Rod left a step to a person that the signing policy might have taken. */
function leftToPerson(card: LogCard, step: "release" | "accept", before: number, onCard: readonly CrEvent[]): string | undefined {
  const skip = onCard.filter((x) => x.type === "decision.auto-skipped" && x.seq < before && int(dataOf(x)["revision"]) === card.revision && str(dataOf(x)["kind"]) === step).at(-1);
  return skip ? str(dataOf(skip)["detail"]) : undefined;
}

/** Compare only the check summary. Keep the original wording, counts and any additional context. */
function checkSummary(text: string): string {
  return text.toLowerCase().replace(/\.$/, "").replace(/^the check /, "pre-check ").replace(/ with a finding$/, " with one finding");
}

function addReason(entry: LogEntry, detail: string): void {
  const summary = checkSummary(detail.replace(/, so a person decides\.$/, ""));
  const reasons = entry.why.filter((line) => {
    if (line === detail) return false;
    if (entry.item?.kind !== "accept" || line !== entry.item.detail) return true;
    if (line === "Pre-check passed. Review and accept.") return !/^pre-check passed( with |$)/.test(summary);
    return checkSummary(line) !== summary;
  });
  // Keep the decision owner explicit even when the event gives only a reason.
  const explicit = /\ba person (?:decides|accepts)\b|\bwaits for a person\b/i.test(detail);
  reasons.push(explicit ? detail : `Control Rod left this to a person: ${detail}`);
  entry.why = reasons;
}

export function decisionLog({ events, complete, waiting, packages }: LogInput): DecisionLog {
  const chain = [...new Map(events.map((e) => [e.seq, e])).values()].sort((a, b) => a.seq - b.seq);
  const byCard = new Map<string, CrEvent[]>();
  const asked = new Map<string, CrEvent>();
  const answered = new Map<string, CrEvent>();
  const entries: LogEntry[] = [];
  const runKey = (e: CrEvent) => `${e.subject} ${str(dataOf(e)["run"]) ?? `entry ${e.seq}`}`;
  for (const e of chain) {
    if (/^(package|decision|preparation)\.|^output\.mismatch$/.test(e.type)) {
      const list = byCard.get(e.subject);
      if (list) list.push(e);
      else byCard.set(e.subject, [e]);
    }
    if (e.type === "package.question") asked.set(runKey(e), e);
    else if (e.type === "package.answer") answered.set(runKey(e), e);
    else {
      const act = actEntry(e);
      if (act) entries.push(act);
    }
  }

  const open: LogEntry[] = [];
  const waitingRuns = new Set<string>();
  for (const [items, theirs] of [[waiting?.mine ?? [], false], [waiting?.others ?? [], true]] as const)
    for (const item of items) {
      const q = item.question;
      const key = q ? `${q.package_id} ${q.run_id}` : undefined;
      // The chain is the record: an answer on it settles the question even if this Inbox read is older.
      if (key && answered.has(key)) continue;
      if (key) waitingRuns.add(key);
      const e = waitingEntry(item, key ? asked.get(key) : undefined, theirs);
      const step = item.kind === "release" ? "release" : item.kind === "accept" ? "accept" : undefined;
      const left = step && e.card ? leftToPerson(e.card, step, Number.POSITIVE_INFINITY, byCard.get(e.card.id) ?? []) : undefined;
      if (left) addReason(e, left);
      open.push(e);
    }

  for (const [key, q] of asked) {
    if (waitingRuns.has(key)) continue;
    const a = answered.get(key);
    const e = questionEntry(q.subject, dataOf(q), q, a);
    if (!a) e.missing.push(waiting ? "No answer was recorded, and it is no longer waiting for one." : "No answer is recorded. What waits now could not be read, so it may still be open.");
    entries.push(e);
  }
  for (const [key, a] of answered) if (!asked.has(key)) entries.push(questionEntry(a.subject, undefined, undefined, a));

  linkSetAside(entries);
  const titles = new Map((packages ?? []).map((p) => [p.id, p.title]));
  for (const e of entries) {
    if (!e.card) continue;
    const onCard = byCard.get(e.card.id) ?? [];
    const title = titles.get(e.card.id);
    if (title) e.card.title = title;
    if (RESTS_ON_CHECK.has(e.kind)) e.check = checkBefore(e, onCard, complete);
    e.since = sinceThen(e, onCard, packages);
    if (e.decisionId && e.who?.hand === "person") {
      const left = leftToPerson(e.card, e.kind === "release" ? "release" : "accept", lastSeq(e), onCard);
      if (left) addReason(e, left);
    }
  }
  entries.sort((a, b) => lastSeq(b) - lastSeq(a));
  return { open, past: entries };
}

/** Which past entries to show. */
export type LogFilter = "all" | "person" | "policy" | "changed" | "set-aside";

export function searchText(e: LogEntry): string {
  return [e.headline, e.chose, e.wrote, ...e.why, ...(e.options ?? []).flatMap((o) => [o.label, o.consequence]), e.card?.id, e.card?.title, e.who?.id, e.who?.hand, e.runId, e.decisionId]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

/** Entries that match the filter and hold every word of the query. */
export function searchLog(entries: readonly LogEntry[], query: string, filter: LogFilter): LogEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((e) => {
    if ((filter === "person" || filter === "policy") && e.who?.hand !== filter) return false;
    if (filter === "changed" && e.since?.state !== "changed") return false;
    if (filter === "set-aside" && !e.setAsideBy) return false;
    if (words.length === 0) return true;
    const text = searchText(e);
    return words.every((w) => text.includes(w));
  });
}
