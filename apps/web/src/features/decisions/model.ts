import type { AgentQuestion, AttentionItem, CrEvent, Digest, WorkPackage } from "../../api/types.js";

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
export type Hand = "person" | "policy" | "system" | "agent" | "unknown";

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

interface MismatchGroup {
  count: number;
  latestOutput?: number;
  seq: number;
  uncertain: boolean;
}

interface CheckRecord {
  kind: "attempt" | "refusal" | "verdict";
  seq: number;
  uncertain: boolean;
  round?: number;
  outcome?: string;
  countsAs?: string;
  digestUnknown?: boolean;
}

/** Verdict selection is separate from the other records on the chain. */
export type CheckBasis = { records?: CheckRecord[] } & (
  | {
      state: "found";
      seq: number;
      outcome: string;
      round?: number;
      retrySeq?: number;
      findings?: number;
      newerWork: boolean;
      runtime?: string;
      mismatches?: MismatchGroup[];
      uncertainOutput?: { seq: number };
      prior?: { seq: number; outcome: "pass" | "fail" };
    }
  /** No matching pre-check verdict in the complete history. */
  | { state: "none"; mismatches?: MismatchGroup[] }
  | { state: "unknown-version" }
  /** No matching verdict in the history read so far. */
  | { state: "not-read"; mismatches?: MismatchGroup[] });

/** Whether the work changed after the decision, as far as the records show. */
export interface Since {
  state: "changed" | "same" | "unknown" | "ended";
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
  /** Policy covering the step, whether a person pressed or the system acted. */
  underPolicyVersion?: number;
  policyId?: string;
  provenance?: string;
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
  subjectDigest?: Digest;
  invalidGateEvidence?: boolean;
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
  /** False when a refresh failed and later evidence may be missing. */
  eventsCurrent?: boolean;
  inboxCurrent?: boolean;
  packagesCurrent?: boolean;
  /** Undefined while the Inbox could not be read. */
  waiting?: { mine: readonly AttentionItem[]; others: readonly AttentionItem[] } | undefined;
  /** Undefined while the cards could not be read. */
  packages?: readonly (Pick<WorkPackage, "id" | "title" | "revision"> & Partial<Pick<WorkPackage, "project">>)[] | undefined;
}

export interface DecisionLog {
  open: LogEntry[];
  past: LogEntry[];
}

type Data = Record<string, unknown>;
const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const int = (v: unknown): number | undefined => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : undefined);
const revisionOf = (v: unknown) => {
  const revision = int(v);
  return revision !== undefined && revision <= 2147483647 ? revision : undefined;
};
export const policyVersionOf = (v: unknown) =>
  typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 2147483647 ? v : undefined;

export function recordedDigest(raw: unknown): Digest | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const { algorithm, value } = raw as Data;
  if (typeof value !== "string") return undefined;
  if (algorithm === "sha256" && /^[0-9a-f]{64}$/.test(value)) return { algorithm, value };
  if (algorithm === "sha384" && /^[0-9a-f]{96}$/.test(value)) return { algorithm, value };
  return undefined;
}

const dataOf = (e: CrEvent): Data => ((e as { data?: unknown }).data ?? {}) as Data;
/** Revision 0 is version 1, as the Board counts them. */
const version = (revision: number) => `version ${revision + 1}`;
const onVersion = (revision: number | undefined) => (revision === undefined ? "" : ` ${version(revision)}`);

/** Whose hand an event records. A policy named on the entry wins over any other reading. */
export function whoOf(e: Pick<CrEvent, "actor">, byPolicy: boolean): Who {
  const kind = e.actor?.kind;
  const id = str(e.actor?.id) ?? "";
  if (byPolicy) return { hand: "policy", id };
  if (!id || !["human", "system", "agent"].includes(kind)) return { hand: "unknown", id };
  if (kind === "human") return { hand: "person", id };
  return { hand: kind === "agent" ? "agent" : "system", id };
}

const GATES: Record<string, { kind: EntryKind; done: string }> = {
  "decision.release": { kind: "release", done: "Released" },
  "decision.accept": { kind: "accept", done: "Accepted" },
  "decision.accept-with-findings": { kind: "accept-with-findings", done: "Accepted with findings" },
  "decision.return": { kind: "return", done: "Sent back" },
  "decision.reject": { kind: "reject", done: "Rejected" },
};

/** Decisions that rest on a check of the work. */
const RESTS_ON_CHECK: ReadonlySet<EntryKind> = new Set(["accept", "accept-with-findings", "return", "reject", "recheck-override"]);
/** Decisions about the work as it was, which later work on the same version overtakes. */
const RESTS_ON_WORK: ReadonlySet<EntryKind> = new Set(["accept", "accept-with-findings", "independence-override", "recheck-override", "confirm"]);
/** Events that mean the work itself moved. */
const WORK_MOVED = new Map([
  ["package.output", "New output was recorded"],
  ["package.edited", "The card was edited"],
  ["preparation.revised", "Preparation was revised"],
  ["preparation.edited", "Preparation was edited"],
  ["preparation.resolved", "A preparation issue was resolved"],
  ["preparation.basis-refreshed", "The preparation basis was refreshed"],
]);
/** Decisions that end the version they are made on, and with it what was decided on that version. */
const ENDS_VERSION: ReadonlySet<EntryKind> = new Set(["return", "reject"]);

const STEP_WORDS: Record<string, string> = { auto: "automatic", click: "a press", passkey: "a passkey" };

function stepsText(steps: unknown): string | undefined {
  if (!steps || typeof steps !== "object") return undefined;
  const parts = Object.entries(steps as Data).flatMap(([step, mode]) => {
    const words = typeof mode === "string" ? (STEP_WORDS[mode] ?? mode) : undefined;
    return words ? [`${step.replaceAll("-", " ").replaceAll("_", " ")} (${words})`] : [];
  });
  return parts.length ? parts.join(", ") : undefined;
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
  const marker = a?.["by_policy"] as Data | undefined;
  const rule = str(marker?.["rule"]);
  const policy = rule ? marker : undefined;
  const ambiguous = marker != null && !rule;
  const ref = policy?.["policy"] as Data | undefined;
  const policyId = str(ref?.["id"]) ?? str(ref);
  const policyVersion = policyVersionOf(ref?.["version"]);
  const why: string[] = [];
  const missing: string[] = [];
  const reason = str(q?.["reason"]);
  if (reason) why.push(`The agent's reason: ${reason}`);
  if (policy && (rule === "recommended-after-timeout" || rule === "question-timeout")) {
    const waited = int(policy["waited_seconds"]);
    why.push(`Nobody answered${waited === undefined ? " in time" : ` for ${minutes(waited)}`}, so Control Rod took the option the agent recommended. No person chose it.`);
  } else if (rule) why.push(`Control Rod recorded policy rule ${rule} for this answer.`);
  if (q === undefined) missing.push("The question is not in the history read so far, only its answer.");
  else if (q["recommended"] != null && (recommended === undefined || !options[recommended])) missing.push("The recorded recommendation does not identify an option.");
  else if (recommended === undefined) missing.push("The agent recommended no option.");
  const chosen = choice === undefined ? undefined : (options[choice]?.label ?? (q === undefined ? `Option ${choice + 1}` : undefined));
  const wrote = str(a?.["text"]);
  if (a?.["choice"] != null && !chosen) missing.push("The recorded choice does not identify an option.");
  else if (answer && chosen === undefined && !wrote) missing.push("What was answered was not recorded.");
  return {
    key: `question:${answer?.seq ?? asked?.seq}`,
    kind: "question",
    state: answer ? "decided" : "lapsed",
    headline: str(q?.["question"]) ?? "An agent's question (its words are not in the history read)",
    ...(chosen ? { chose: chosen } : {}),
    ...(wrote ? { wrote } : {}),
    why,
    missing,
    ...(options.length ? { options } : {}),
    ...(policyId ? { policyId } : {}),
    ...(policyVersion !== undefined ? { underPolicyVersion: policyVersion } : {}),
    ...(answer ? { who: ambiguous ? { hand: "unknown" as const, id: "" } : whoOf(answer, policy !== undefined) } : {}),
    at: answer?.at ?? asked?.at ?? since ?? "",
    ...(asked ? { askedAt: asked.at } : {}),
    card: { id: card, ...(revision !== undefined ? { revision } : {}) },
    seqs: [asked, answer].flatMap((e) => (e ? [e.seq] : [])),
    ...(runId ? { runId } : {}),
    setsAside: [],
  };
}

function overrideEvidence(data: Data): { provenance?: string } {
  const assertion = data["assertion"] as Data | undefined;
  return str(assertion?.["signature"]) ? { provenance: "A passkey signature is recorded for this override." } : {};
}

/** One recorded act as an entry, or null for an event that is not a decision. */
function actEntry(e: CrEvent): LogEntry | null {
  const d = dataOf(e);
  const revision = revisionOf(d["revision"]);
  const reason = str(d["reason"]);
  const base = { key: `entry:${e.seq}`, state: "decided" as const, why: [] as string[], missing: [] as string[], at: e.at, seqs: [e.seq], setsAside: [] };
  // Decision, override and default policy events carry the producer's bare SHA-256 hex.
  const digest = recordedDigest({ algorithm: "sha256", value: d["subject_digest"] });
  const bound = digest ? { subjectDigest: digest } : {};
  const card = (id: string | undefined): { card?: LogCard } => (id ? { card: { id, ...(revision !== undefined ? { revision } : {}) } } : {});

  const gate = Object.hasOwn(GATES, e.type) ? GATES[e.type] : undefined;
  if (gate) {
    const policy = str(d["signing_policy"]);
    const policyVersion = policyVersionOf(d["policy_version"]);
    const who = whoOf(e, policy !== undefined && e.actor?.kind === "system");
    const decisionId = str(d["decision"]);
    const invalidGateEvidence = (d["subject_digest"] !== undefined && !digest) ||
      (d["signing_policy"] !== undefined && !policy) ||
      (d["policy_version"] !== undefined && (!policy || !policyVersion));
    return {
      ...base,
      kind: gate.kind,
      headline: `${gate.done}${onVersion(revision)}`,
      why: who.hand === "policy" ? ["Control Rod took this step under the signing policy. No person pressed or signed it."] : [],
      missing: who.hand === "system" ? ["The entry names no policy that let Control Rod do this."] : [],
      who,
      ...(policy ? { policyId: policy } : {}),
      ...(policy && policyVersion !== undefined ? { underPolicyVersion: policyVersion } : {}),
      ...card(e.subject),
      ...(decisionId ? { decisionId } : {}),
      ...(invalidGateEvidence ? { invalidGateEvidence } : {}),
      ...bound,
    };
  }

  // Every other act counts only as a person's: a daemon settling a run, for one, is not a decision.
  if (e.actor?.kind !== "human") return null;
  const who = whoOf(e, false);
  const because = reason ? [reason] : [];
  const noReason = reason ? [] : ["No reason was recorded."];
  switch (e.type) {
    case "run.independence-override":
      return { ...base, kind: "independence-override", headline: "Let the check run on the author's own agent", why: because, missing: noReason, who, ...overrideEvidence(d), ...card(str(d["package"])), runId: e.subject, ...bound };
    case "package.recheck-override":
      return { ...base, kind: "recheck-override", headline: "Allowed one more check after a failed one", why: because, missing: noReason, who, ...overrideEvidence(d), ...card(e.subject), ...bound };
    case "run.reconciled": {
      const how = str(d["disposition"])?.replaceAll("-", " ");
      return { ...base, kind: "reconcile", headline: "Settled a run whose outcome was unknown", ...(how ? { chose: how } : {}), missing: ["The entry does not hold the evidence given; the run does."], who, ...card(str(d["package"])), runId: e.subject };
    }
    case "preparation.confirmed": {
      const requirements = recordedDigest(d["requirements_digest"]);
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
      const v = policyVersionOf(d["version"]);
      const steps = stepsText(d["steps"]);
      const method = d["pressed"] === true ? "Chosen with a press."
        : str(d["credential_id"]) ? "A passkey credential is recorded." : "";
      const provenance = [str(d["policy"]), method].filter(Boolean).join(" · ");
      const isDefault = e.type === "settings.default-signing-policy-set";
      const headline = isDefault ? "Set the organization’s signing default" : `Set the signing policy for project ${e.subject}`;
      const fallback = isDefault ? " without a project policy" : "";
      const why = [`Only eligible routine work${fallback} on public or internal lanes. Excludes Nuclear-grade, safety and other high-consequence work.`];
      if (steps) why.push(`Configured steps include ${steps}.`);
      return { ...base, kind: "signing-policy", headline, chose: `${capital(str(d["preset"]) ?? "own")} settings${v === undefined ? "" : `, version ${v}`}`, why, ...(provenance ? { provenance } : {}), who, ...bound };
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
  const revision = revisionOf(item.package_revision);
  const subjectDigest = recordedDigest(item.subject_digest);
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
    return { ...e, ...common, key: JSON.stringify(["question", q.package_id, q.run_id]), runId: q.run_id, card: { id: q.package_id, ...e.card, title: item.title }, why: [...e.why, ...(theirs && item.reason ? [item.reason] : [])] };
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
    ...(item.package_id ? { card: { id: item.package_id, title: item.title, ...(revision !== undefined ? { revision } : {}) } } : {}),
    seqs: [],
    ...(subjectDigest ? { subjectDigest } : {}),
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

// Index the sorted chain once. A decision needs counts and the last observation
// in each interval, even when one file has been read many times.
function outputHistory(chain: readonly CrEvent[]) {
  const records = new Map<string, { outputs: number[]; mismatches: number[] }>();
  const key = (card: string, revision?: number) => JSON.stringify([card, revision]);
  for (const x of chain) {
    if (x.type !== "output.mismatch" && x.type !== "package.output") continue;
    const id = key(x.subject, revisionOf(dataOf(x)["revision"]));
    const record = records.get(id) ?? { outputs: [], mismatches: [] };
    if (x.type === "package.output") record.outputs.push(x.seq);
    else record.mismatches.push(x.seq);
    records.set(id, record);
  }

  function countBefore(seqs: number[], limit: number) {
    let low = 0;
    let high = seqs.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (seqs[mid]! < limit) low = mid + 1;
      else high = mid;
    }
    return low;
  }

  return (card: string, revision: number, at: number, check?: number, retry?: number) => {
    const known = records.get(key(card, revision));
    const unknown = records.get(key(card));
    if (!known?.mismatches.length && !unknown?.mismatches.length) return {};
    const outputs = known?.outputs ?? [];
    const latestOutput = outputs[countBefore(outputs, at) - 1];
    const limits = [check, retry, latestOutput, at].filter((x): x is number => x !== undefined).sort((a, b) => a - b);
    const mismatches: MismatchGroup[] = [];
    for (const record of [known, unknown]) {
      if (!record) continue;
      let start = 0;
      for (const limit of limits) {
        const end = countBefore(record.mismatches, limit);
        if (end > start) mismatches.push({
          seq: record.mismatches[end - 1]!, count: end - start, uncertain: record === unknown,
          ...(latestOutput ? { latestOutput } : {}),
        });
        start = end;
      }
    }
    return mismatches.length ? { mismatches: mismatches.sort((a, b) => a.seq - b.seq) } : {};
  };
}

const VERDICTS = new Set(["pass", "fail", "inconclusive"]);
const ATTEMPT_OUTCOMES = new Set([...VERDICTS, "timeout", "quota", "cancelled", "error"]);

// Attempt records can be backfilled. A pre-check event has no run ID, so neither
// adjacency nor equal outcomes establish that a second run took place.
function otherCheckRecords(onCard: readonly CrEvent[], revision: number, at: number, shown: Set<number>) {
  const records: CheckRecord[] = [];
  for (const x of onCard) {
    if (x.seq >= at) break;
    if (shown.has(x.seq)) continue;
    const kind = x.type === "package.checker-attempt" ? "attempt" : x.type === "package.check-refused" ? "refusal"
      : x.type === "package.pre-checked" ? "verdict" : undefined;
    if (!kind) continue;
    const data = dataOf(x);
    const rev = revisionOf(data["revision"]);
    if (rev !== undefined && rev !== revision) continue;
    const round = int(data["round"]);
    const outcome = str(data["outcome"]);
    const countsAs = str(data["counts_as"]);
    records.push({
      seq: x.seq, kind, uncertain: rev === undefined,
      ...(round ? { round } : {}),
      ...(outcome && (kind === "attempt" ? ATTEMPT_OUTCOMES : VERDICTS).has(outcome) ? { outcome } : {}),
      ...(countsAs && VERDICTS.has(countsAs) ? { countsAs } : {}),
      ...(data["digest_unknown"] === true ? { digestUnknown: true } : {}),
    });
  }
  return records;
}

function checkBefore(e: LogEntry, onCard: readonly CrEvent[], complete: boolean, observations: ReturnType<typeof outputHistory>): CheckBasis {
  const at = lastSeq(e);
  const revision = e.card?.revision;
  if (revision === undefined) return { state: "unknown-version" };
  // A mismatch identifies a stored file. The check event does not identify the files it covered.
  // Keep the observation separate from a new output and from the historical verdict.
  let latest: CrEvent | undefined;
  let check: CrEvent | undefined;
  let uncertainOutput: { seq: number } | undefined;
  let prior: { seq: number; outcome: "pass" | "fail" } | undefined;
  let newerWork = false;
  let interrupted = false;
  for (let i = onCard.length - 1; i >= 0; i--) {
    const x = onCard[i]!;
    if (x.seq >= at) continue;
    const data = dataOf(x);
    const rev = revisionOf(data["revision"]);
    if (rev !== undefined && rev !== revision) {
      if (latest && x.type === "package.pre-checked") break;
      continue;
    }
    if (x.type === "output.mismatch") {
      interrupted = true;
    } else if (x.type === "package.output") {
      if (rev === undefined) {
        uncertainOutput ??= { seq: x.seq };
        interrupted = true;
      } else if (latest) break;
      else newerWork = true;
    } else if (WORK_MOVED.has(x.type) || x.type === "package.revising") {
      if (latest) break;
    } else if (x.type === "package.pre-checked") {
      if (rev === undefined) {
        if (latest) break;
        continue;
      }
      const outcome = data["outcome"];
      if (!latest) {
        latest = x;
        check = x;
        if (outcome !== "inconclusive" || !int(data["round"])) break;
        // Only events between attempts prevent using a prior result for this retry.
        interrupted = false;
      } else {
        if (data["round"] !== dataOf(latest)["round"]) break;
        if (outcome === "inconclusive") continue;
        if (outcome === "pass" || outcome === "fail") {
          if (!interrupted) check = x;
          else prior = { seq: x.seq, outcome };
        }
        break;
      }
    }
  }
  const shown = new Set([prior?.seq, check?.seq, latest?.seq].filter((seq): seq is number => seq !== undefined));
  const records = otherCheckRecords(onCard, revision, at, shown);
  const history = {
    ...observations(e.card!.id, revision, at, prior?.seq ?? check?.seq, prior || check !== latest ? latest?.seq : undefined),
    ...(records.length ? { records } : {}),
  };
  if (!check || !latest) return { state: complete ? "none" : "not-read", ...history };
  const d = dataOf(check);
  const round = int(d["round"]) || undefined;
  const outcome = str(d["outcome"]);
  const findings = int(d["findings"]);
  const ref = d["shared_runtime_policy"] as Data | undefined;
  const policy = str(ref?.["id"]);
  const version = policyVersionOf(ref?.["version"]);
  const evidence = [
    d["owner_override"] === true ? "owner override" : "",
    policy ? `policy ${policy}${version !== undefined ? ` version ${version}` : ""}` : "",
  ].filter(Boolean);
  const runtime = d["shared_runtime"] === true
    ? `Shared runtime${evidence.length ? " · " + evidence.join(", ") : ""}.`
    : d["shared_runtime"] === false ? "Separate runtimes." : undefined;
  return {
    state: "found",
    seq: check.seq,
    ...(check !== latest ? { retrySeq: latest.seq } : {}),
    outcome: outcome && VERDICTS.has(outcome) ? outcome : "unknown",
    ...(round !== undefined ? { round } : {}),
    ...(findings !== undefined ? { findings } : {}),
    ...(runtime ? { runtime } : {}),
    newerWork,
    ...history,
    ...(uncertainOutput ? { uncertainOutput } : {}),
    ...(prior ? { prior } : {}),
  };
}

function sinceThen(e: LogEntry, onCard: readonly CrEvent[], packages: LogInput["packages"], eventsCurrent: boolean, packagesCurrent: boolean): Since {
  const { id, revision } = e.card!;
  const now = revisionOf(packages?.find(p => p.id === id)?.revision);
  const returned = e.kind === "return" && revision !== undefined;
  const expected = returned ? revision + 1 : revision;
  if (revision !== undefined && now !== undefined && expected !== undefined && now > expected) {
    const when = packagesCurrent ? "is now" : "had reached";
    return { state: "changed", text: `The card ${when} ${version(now)}. This was about ${version(revision)}.` };
  }
  // Recorded changes survive missing or stale card reads. Preparation has its own revision counter.
  let uncertainOutput = false;
  if (RESTS_ON_WORK.has(e.kind) || returned) {
    // A file can be reported after its output. Keep the mismatch visible in that case.
    let change: Since | undefined;
    for (const x of onCard) {
      if (x.seq <= lastSeq(e)) continue;
      const rev = revisionOf(dataOf(x)["revision"]);
      if ((x.type === "output.mismatch" || x.type === "package.output") && rev === undefined) {
        uncertainOutput = true;
        continue;
      }
      if (x.type === "output.mismatch" && expected !== undefined && rev === expected)
        return { state: "changed", text: `A stored file stopped matching its recorded digest afterwards (entry ${x.seq}).` };
      if (rev !== undefined && expected !== undefined && rev < expected) continue;
      if (x.type === "decision.return")
        change ??= { state: revision === undefined ? "unknown" : "ended", text: `The work was sent back (entry ${x.seq}).` };
      const movement = WORK_MOVED.get(x.type);
      if (movement) change ??= { state: "changed", text: `${movement} afterwards (entry ${x.seq}).` };
    }
    if (change) return change;
  }
  if (revision === undefined) return { state: "unknown", text: "The entry does not record a version, so this cannot say whether the work changed." };
  if (expected !== undefined) {
    const rejected = onCard.find(x => x.seq > lastSeq(e) && x.type === "decision.reject" && revisionOf(dataOf(x)["revision"]) === expected);
    if (rejected) return { state: "ended", text: `${capital(version(expected))} was rejected and closed (entry ${rejected.seq}).` };
  }
  if (uncertainOutput || !packagesCurrent || !eventsCurrent || now === undefined || now !== expected)
    return { state: "unknown", text: "The available records cannot confirm whether the work changed." };
  if (returned) return { state: "same", text: `Sending it back opened ${version(now)}, and the card is still on it.` };
  return { state: "same", text: RESTS_ON_WORK.has(e.kind)
    ? `The card is still ${version(revision)}, and no later change to the work is recorded.`
    : `The card is still ${version(revision)}.` };
}

const INVALIDATES_SKIP = new Set([
  ...WORK_MOVED.keys(), "output.mismatch", "package.pre-checked", "package.revising", "package.recheck-override",
  "package.claimed", "package.tests", "run.queued", "run.requeued", "run.started", "run.independence-override",
]);

interface SkippedStep {
  step: "release" | "accept";
  revision: number;
  detail: string;
  policy?: string;
}

/** Track only evidence still in force at this position in the chain. A later change cannot
 * rewrite a reason already attached to a past decision. */
function skippedSteps(packages: LogInput["packages"]) {
  const pending = new Map<string, SkippedStep>();
  const cards = new Map(packages?.map((p) => [p.id, p]));
  const ownPolicy = new Map<string, string>();

  function observe(e: CrEvent, entry: LogEntry | null) {
    const d = dataOf(e);
    if (e.type === "project.updated") {
      // The event names changed fields, not the new values. Plant bays are separate from data lanes.
      const fields = d["fields"];
      if (Array.isArray(fields) && fields.length && fields.every(field =>
        ["name", "workspace_root", "work_lanes", "default_workflow"].includes(field))) return;
      const updated = str(e.subject);
      for (const id of pending.keys()) {
        const project = str(cards.get(id)?.project);
        if (!updated || !project || updated === project) pending.delete(id);
      }
      return;
    }
    const policy = str(d["policy"]);
    if (e.type === "project.signing-policy-set" || e.type === "settings.default-signing-policy-set") {
      const projectChange = e.type === "project.signing-policy-set";
      for (const [id, skip] of pending) {
        const project = cards.get(id)?.project;
        const knownOwn = project && skip.policy && ownPolicy.get(project) === skip.policy;
        const affected = projectChange ? !project || !str(e.subject) || project === e.subject : !knownOwn;
        if (affected || (policy && skip.policy === policy)) pending.delete(id);
      }
      if (projectChange && policy) ownPolicy.set(e.subject, policy);
      return;
    }

    const id = e.type.startsWith("run.") ? str(d["package"]) : e.subject;
    if (typeof id !== "string" || !id.trim()) return;
    if (e.type === "decision.auto-skipped") {
      pending.delete(id);
      const step = d["kind"];
      const revision = revisionOf(d["revision"]);
      const detail = str(d["detail"]);
      if (e.actor?.kind === "system" && (step === "release" || step === "accept") &&
          revision !== undefined && detail && (d["policy"] === undefined || policy)) {
        pending.set(id, { step, revision, detail, ...(policy ? { policy } : {}) });
      }
      return;
    }
    const skip = pending.get(id);
    if (!skip) return;
    if (e.type === "output.mismatch" || e.type === "package.output") {
      const revision = revisionOf(d["revision"]);
      if (revision !== undefined && revision !== skip.revision) return;
    }
    if (e.type.startsWith("decision.")) {
      if (entry?.decisionId && entry.who?.hand === "person" && entry.kind === skip.step &&
          entry.card?.revision === skip.revision && (!entry.policyId || entry.policyId === skip.policy)) {
        addReason(entry, skip.detail);
      }
      pending.delete(id);
      return;
    }
    // decideTx queues the first author run just before emitting decision.release.
    if (skip.step === "release" && e.type === "run.queued" && d["role"] === "author" && d["round"] === 1) return;
    if (INVALIDATES_SKIP.has(e.type) || e.type.startsWith("preparation.")) pending.delete(id);
  }

  function attachOpen(entry: LogEntry) {
    if (!entry.card) return;
    const card = cards.get(entry.card.id);
    if (card && card.revision !== entry.card.revision) return;
    const skip = pending.get(entry.card.id);
    if (skip && entry.item?.kind === skip.step && entry.card.revision === skip.revision) addReason(entry, skip.detail);
  }
  return { observe, attachOpen };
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

// The Inbox can lag the chain. Match the gate, version and any shared subject
// evidence. A new request or changed work can put the same step back in play.
function settledGate(item: AttentionItem, events: readonly CrEvent[]): boolean {
  const revision = revisionOf(item.package_revision);
  if (!str(item.package_id) || revision === undefined) return false;
  const release = item.kind === "release";
  if (!release && item.kind !== "accept" && item.kind !== "dispute" && item.kind !== "unfinished") return false;
  for (let i = events.length - 1; i >= 0; i--) {
    const x = events[i]!;
    const data = dataOf(x);
    // Preparation has its own revision counter.
    if (x.type.startsWith("preparation.") && WORK_MOVED.has(x.type)) return false;
    const rev = revisionOf(data["revision"]);
    if (rev !== undefined && rev !== revision) continue;
    if (x.type === "package.drafted" || x.type === "package.edited" ||
        (x.type === "decision.auto-skipped" && data["kind"] === (release ? "release" : "accept"))) return false;
    // Output and review follow release. Only a new draft or release request reopens that step.
    if (release && x.type !== "decision.release") continue;
    if (x.type === "package.output" || x.type === "package.revising" || x.type === "package.tests" ||
        x.type === "package.claimed" || x.type === "package.pre-checked" || x.type === "package.recheck-override") return false;
    if (!Object.hasOwn(GATES, x.type)) continue;
    if (rev === undefined) return false;
    if (!release && x.type === "decision.release") return false;
    if (x.type === "decision.accept" && item.kind !== "accept") return false;
    const digest = recordedDigest(item.subject_digest);
    if (item.subject_digest !== undefined && !digest) return false;
    if (data["subject_digest"] !== undefined) {
      const signed = recordedDigest({ algorithm: "sha256", value: data["subject_digest"] });
      if (!signed || (digest && (digest.algorithm !== signed.algorithm || digest.value !== signed.value))) return false;
    }
    return true;
  }
  return false;
}

export function decisionLog({ events, complete, eventsCurrent = true, inboxCurrent = true, packagesCurrent = true, waiting, packages }: LogInput): DecisionLog {
  const valid = events.filter((e) => Number.isSafeInteger(e?.seq) && e.seq > 0 && typeof e.type === "string");
  const chain = [...new Map(valid.map((e) => [e.seq, e])).values()].sort((a, b) => a.seq - b.seq);
  const observations = outputHistory(chain);
  const byCard = new Map<string, CrEvent[]>();
  const asked = new Map<string, CrEvent>();
  const answered = new Map<string, CrEvent>();
  const entries: LogEntry[] = [];
  const skipped = skippedSteps(packages);
  const runKey = (e: CrEvent) => JSON.stringify([e.subject, str(dataOf(e)["run"]) ?? e.seq]);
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
      skipped.observe(e, act);
      if (act) entries.push(act);
    }
  }

  const open: LogEntry[] = [];
  const waitingRuns = new Set<string>();
  for (const [items, theirs] of [[waiting?.mine ?? [], false], [waiting?.others ?? [], true]] as const)
    for (const item of items) {
      const q = item.question;
      const key = q ? JSON.stringify([q.package_id, q.run_id]) : undefined;
      // The chain is the record: an answer on it settles the question even if this Inbox read is older.
      if (key && answered.has(key)) continue;
      if (key) waitingRuns.add(key);
      if (!q && item.package_id && settledGate(item, byCard.get(item.package_id) ?? [])) continue;
      const e = waitingEntry(item, key ? asked.get(key) : undefined, theirs);
      if (eventsCurrent && inboxCurrent && packagesCurrent && packages) skipped.attachOpen(e);
      open.push(e);
    }

  for (const [key, q] of asked) {
    if (waitingRuns.has(key)) continue;
    const a = answered.get(key);
    const e = questionEntry(q.subject, dataOf(q), q, a);
    if (!a) e.missing.push(!eventsCurrent || !inboxCurrent ? "The latest answer and waiting status could not be confirmed." : waiting ? "No answer was recorded, and it is no longer waiting for one." : "No answer is recorded. What waits now could not be read, so it may still be open.");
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
    if (RESTS_ON_CHECK.has(e.kind)) e.check = checkBefore(e, onCard, complete, observations);
    e.since = sinceThen(e, onCard, packages, eventsCurrent, packagesCurrent);
  }
  entries.sort((a, b) => lastSeq(b) - lastSeq(a));
  return { open, past: entries };
}

/** Which past entries to show. */
export type LogFilter = "all" | "person" | "policy" | "changed" | "set-aside";

export function searchText(e: LogEntry, names?: ReadonlyMap<string, string>): string {
  return [e.headline, e.chose, e.wrote, ...e.why, ...(e.options ?? []).flatMap((o) => [o.label, o.consequence]), e.card?.id, e.card?.title, e.who?.id, e.who && names?.get(e.who.id), e.who?.hand, e.policyId, e.provenance, e.runId, e.decisionId]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

/** Entries that match the filter and hold every word of the query. */
export function searchLog(entries: readonly LogEntry[], query: string, filter: LogFilter, names?: ReadonlyMap<string, string>): LogEntry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((e) => {
    if ((filter === "person" || filter === "policy") && e.who?.hand !== filter) return false;
    if (filter === "changed" && e.since?.state !== "changed") return false;
    if (filter === "set-aside" && !e.setAsideBy) return false;
    if (words.length === 0) return true;
    const text = searchText(e, names);
    return words.every((w) => text.includes(w));
  });
}
