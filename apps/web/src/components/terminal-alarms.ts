import { ApiError } from "../api/client.js";
import type { PackageView } from "../api/types.js";
import { stalledRun } from "../lib/next.js";
import { type Condition, severityOf } from "../lib/severity.js";

/**
 * What the terminal raises, and when: a short, fixed list, the way a plant's alarm list is kept.
 * Normal is quiet. Each entry exists because the person has something to do, names that one thing,
 * and takes its level from the one severity rule (lib/severity.ts):
 * - an alarm: the work is stuck (red, a triangle, flashes until acknowledged);
 * - an alert: a person must act (amber, a diamond, can be shelved).
 * Anything that is only information (a card with no folder to open a shell in, say) stays in the
 * status bar, greyed, and is never raised here.
 * terminal-alarms.test.ts holds this list to that: every kind has a level, an action and a reason,
 * and the list stays short.
 */
export type Level = "alarm" | "alert";

/** What a tile's one action does. The terminal carries it out (CardTerminal.tsx). */
export type AlarmAction =
  | { kind: "answer"; label: string }
  | { kind: "show-run"; label: string }
  | { kind: "back-to-card"; label: string }
  | { kind: "open-usage"; label: string }
  | { kind: "restart-shell"; label: string };

/** The terminal's two levels, from the severity rule: stuck work is an alarm, a person's action an alert. */
function levelOf(condition: Condition & ("stuck" | "person-must-act")): Level {
  return severityOf(condition) === "alarm" ? "alarm" : "alert";
}

export interface AlarmKind {
  level: Level;
  /** Why this deserves the person's attention now: kept beside the code, read by the test. */
  reason: string;
  action: AlarmAction;
  /**
   * False for an alert that must never be hidden: a blocking question stops the run until it is
   * answered, so an hour's shelving would hide stopped work. Left out, an alert can be shelved.
   */
  shelvable?: false;
}

export const ALARM_KINDS = {
  question: {
    level: levelOf("person-must-act"),
    reason: "The card's agent stopped to ask a question and does no more work until it is answered.",
    action: { kind: "answer", label: "Answer" },
    shelvable: false,
  },
  "run-stalled": {
    level: levelOf("stuck"),
    reason: "The card's run ended without a result; nothing moves until someone looks at it.",
    action: { kind: "show-run", label: "Show the run" },
  },
  "shell-lost": {
    level: levelOf("person-must-act"),
    reason: "This terminal lost its connection to the shell; typing goes nowhere.",
    action: { kind: "restart-shell", label: "Start again" },
  },
  "check-failed": {
    level: levelOf("person-must-act"),
    reason: "The check found problems; the card waits for the person's decision before it can merge.",
    action: { kind: "back-to-card", label: "Review findings" },
  },
  usage: {
    level: levelOf("person-must-act"),
    reason: "The agent's usage window is nearly used up; work stops when it runs out.",
    action: { kind: "open-usage", label: "See usage" },
  },
} satisfies Record<string, AlarmKind>;

export type AlarmId = keyof typeof ALARM_KINDS;

export interface Annunciation {
  id: AlarmId;
  level: Level;
  text: string;
  /** A few muted words after the text: what follows if nothing is done. */
  detail?: string;
  /** When the condition began (ms since epoch). An alarm's first-out is the earliest. */
  since: number;
  action: AlarmAction;
  /** False when the alert may not be shelved (ALARM_KINDS shelvable); no Shelve is offered. */
  shelvable?: false;
  /** Shown as the first of several alarms (the one that started the chain). */
  firstOut: boolean;
  acknowledged: boolean;
}

export interface AlarmFacts {
  view?: PackageView | undefined;
  /**
   * The terminal's own connection. "failed" is a shell that was live and lost its connection;
   * "refused" is one that never opened (a card with no folder, say), which is information, not an alarm.
   */
  shell: "opening" | "live" | "ended" | "failed" | "refused";
  /** When the shell lost its connection (ms), if it did. Kept by the caller so it stays the same. */
  shellLostAt?: number | undefined;
  /** The agent's usage window, when known. */
  usage?: { text: string; level: "ok" | "warn" | "full"; resets: string | null } | null | undefined;
  usageSince?: number | undefined;
  agentName: string;
}

const at = (iso: string | undefined, fallback: number) => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : fallback;
};

/** The conditions that hold now, before acknowledgement, shelving and first-out. */
export function activeAlarms(f: AlarmFacts): Omit<Annunciation, "firstOut" | "acknowledged">[] {
  const out: Omit<Annunciation, "firstOut" | "acknowledged">[] = [];
  const raise = (id: AlarmId, text: string, since: number, detail?: string) => {
    const kind: AlarmKind = ALARM_KINDS[id];
    out.push({ id, level: kind.level, text, since, action: kind.action, ...(kind.shelvable === false ? { shelvable: false as const } : {}), ...(detail ? { detail } : {}) });
  };
  const view = f.view;
  const runs = view?.runs ?? [];
  const active = runs.some((r) => r.status === "running" || r.status === "queued");
  if (view?.question && !active) {
    raise("question", `${f.agentName} is asking: ${view.question.question}`, at(view.question.asked_at, 0), "the run waits for your answer");
  }
  const stalled = stalledRun(runs, view?.package.revision);
  if (stalled && !active) {
    const who = stalled.role === "pre-check" ? "The check" : f.agentName;
    const what = stalled.status === "lost" ? "stopped answering" : stalled.status === "stopped" ? "was stopped" : "could not finish";
    raise("run-stalled", `${who} ${what}`, at(stalled.finished_at ?? stalled.started_at ?? stalled.queued_at, 0), "nothing moves until you look");
  }
  if (f.shell === "failed") raise("shell-lost", "This terminal lost its shell", f.shellLostAt ?? 0, "typing goes nowhere");
  const pkg = view?.package;
  if (view?.pre_check?.outcome === "fail" && !active && pkg && pkg.status !== "accepted" && pkg.status !== "closed") {
    const n = view.pre_check.findings.length;
    // The newest finished check run dates it, so the same failure keeps its acknowledgement.
    const check = runs.filter((r) => r.role === "pre-check" && r.finished_at).sort((a, b) => at(b.finished_at, 0) - at(a.finished_at, 0))[0];
    raise("check-failed", n > 0 ? `The check found ${n} ${n === 1 ? "problem" : "problems"}` : "The check failed", at(check?.finished_at, 0), "the card waits for you before merge");
  }
  if (f.usage && f.usage.level !== "ok") {
    raise("usage", f.usage.level === "full" ? `Usage used up: ${f.usage.text}` : `Usage nearly used up: ${f.usage.text}`, f.usageSince ?? 0, f.usage.resets ? `resets ${f.usage.resets}` : undefined);
  }
  return out;
}

/**
 * What the annunciator shows: alarms first, then alerts, each oldest first; shelved alerts left out;
 * acknowledged ones kept, steady. An alert that may not be shelved (a question) is always shown. With more than one alarm, the earliest is marked first-out.
 */
export function annunciate(
  raised: readonly Omit<Annunciation, "firstOut" | "acknowledged">[],
  acked: ReadonlySet<string>,
  shelvedUntil: Readonly<Record<string, number>>,
  now = Date.now(),
): Annunciation[] {
  const shown = raised.filter((a) => a.level === "alarm" || a.shelvable === false || !((shelvedUntil[a.id] ?? 0) > now));
  const alarms = shown.filter((a) => a.level === "alarm").sort((a, b) => a.since - b.since);
  const alerts = shown.filter((a) => a.level === "alert").sort((a, b) => a.since - b.since);
  const first = alarms.length > 1 ? alarms[0] : undefined;
  return [...alarms, ...alerts].map((a) => ({ ...a, firstOut: a === first, acknowledged: acked.has(ackKey(a)) }));
}

/** An acknowledgement belongs to one occurrence: the same condition coming back later flashes again. */
export function ackKey(a: Pick<Annunciation, "id" | "since">): string {
  return `${a.id}@${a.since}`;
}

export const SHELVE_MS = 60 * 60 * 1000;
const SHELVE_KEY = "controlrod.terminal.shelved";

export function readShelved(now = Date.now()): Record<string, number> {
  try {
    const raw = JSON.parse(localStorage.getItem(SHELVE_KEY) ?? "{}") as Record<string, unknown>;
    const out: Record<string, number> = {};
    for (const [k, v] of Object.entries(raw)) if (typeof v === "number" && v > now) out[k] = v;
    return out;
  } catch {
    return {};
  }
}

export function writeShelved(s: Record<string, number>): void {
  try {
    localStorage.setItem(SHELVE_KEY, JSON.stringify(s));
  } catch {
    /* storage off: shelving lasts until the view closes */
  }
}

/**
 * The card's state in one or two words for the control strip's lamp, and when the current state
 * began if it is timed (a run at work). Plain words; the annunciator carries what needs the person.
 */
export function cardLamp(view: PackageView | undefined): { word: string; since?: number } | null {
  if (!view) return null;
  const pkg = view.package;
  if (pkg.status === "accepted") return { word: "Done" };
  if (pkg.status === "closed") return { word: "Closed" };
  const runs = view.runs ?? [];
  const running = runs.find((r) => r.status === "running");
  if (running) {
    const since = Date.parse(running.started_at ?? running.queued_at);
    return { word: running.role === "pre-check" ? "Checking" : "Working", ...(Number.isFinite(since) ? { since } : {}) };
  }
  if (runs.some((r) => r.status === "queued")) return { word: "Queued" };
  if (view.question) return { word: "Paused for you" };
  if (stalledRun(runs, view.package.revision)) return { word: "Stopped" };
  if (view.pre_check) return { word: view.pre_check.outcome === "pass" ? "Checked" : "Checked: problems" };
  return { word: runs.length === 0 ? "Not started" : "Ready" };
}

/** Time since, in whole minutes (no ticking seconds to pull the eye): 7m, else 2h 05m. */
export function clock(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/**
 * The refusals that mean the terminal cannot open here as things stand (services/api card-terminals.ts
 * and app.ts): a card with no folder, a folder gone or moved, hidden agent settings, another person's
 * machine. They are information, greyed in the status bar. Any other error (the network, a server
 * error, a session that ended, the daemon's program missing) is a lost shell, raised with Start again.
 */
const NOT_OPENABLE = new Set([
  "no-card-folder",
  "card-folder-gone",
  "card-folder-moved",
  "card-git-changed",
  "card-hidden-agent-config",
  "card-terminal-owner-only",
  "not-a-listed-repo",
  "repo-folder-gone",
  "repo-folder-moved",
  "terminal-unsupported",
  "too-many-terminals",
]);
/** Of those, the ones a press of Try again can never change: nothing the person does elsewhere helps a retry. */
const NEVER_RETRY = new Set(["no-card-folder", "card-terminal-owner-only", "terminal-unsupported", "card-hidden-agent-config"]);

/** How a failed open is shown: "refused" for a not-openable refusal, "failed" (a lost shell) otherwise. */
export function openFailure(e: unknown): { state: "refused" | "failed"; retry: boolean } {
  if (e instanceof ApiError && e.code !== undefined && NOT_OPENABLE.has(e.code)) return { state: "refused", retry: !NEVER_RETRY.has(e.code) };
  return { state: "failed", retry: true };
}
