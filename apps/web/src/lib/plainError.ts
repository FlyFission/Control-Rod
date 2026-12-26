import type { components } from "../api/schema.js";

/** How a run ended, as the runner recorded it. */
export type FailureKind = components["schemas"]["ControlRod.Records.FailureKind"];

/**
 * A runner's error, said in plain words for the person, with what to do about it. The runner's own
 * text stays available behind a toggle; this is only the first sentence a person reads.
 *
 * Patterns are matched on the runner's wording (daemon/internal and services/api), never on model
 * output. Anything unrecognised gets the honest general sentence rather than a guess.
 */
export interface PlainError {
  /** What happened, in one short sentence. */
  what: string;
  /** What the person can do, when there is something better than "run it again". */
  fix?: string;
}

const RULES: { test: RegExp; plain: PlainError }[] = [
  {
    // The login-folder fingerprint: a folder (usually ~/.codex with the Codex app's plugins) too large to hash.
    test: /login (directory|entry)[\s\S]*over the (\d+ )?byte limit/i,
    plain: {
      what: "The agent's sign-in folder was too large for the safety check to read, so the check stopped before it looked at the work.",
      fix: "Update Control Rod (controlrod update), then run it again.",
    },
  },
  {
    // The same fingerprint failing for another reason: the folder is missing, unreadable or not a folder.
    test: /login directory could not be hashed/i,
    plain: {
      what: "The safety check could not read the agent's sign-in folder, so it stopped before it looked at the work.",
      fix: "Check that the agent is installed and signed in on Setup, then run it again.",
    },
  },
  {
    // The checker answered, but not in the shape Control Rod reads: Control Rod's problem, not the work's.
    test: /(verification|criterion-results)\.json does not match the (checker )?schema|checker wrote no scratch\/verification\.json/i,
    plain: {
      what: "The checker's answer came back in a form Control Rod could not read, so the check did not count.",
      fix: "Run it again. If it keeps happening, pick another checker at the top of the Being checked column.",
    },
  },
  {
    test: /not (signed|logged) in|sign[- ]?in (has )?expired|unauthori[sz]ed|\b401\b|re-?authenticate|login required/i,
    plain: { what: "The agent is not signed in.", fix: "Sign in to it on Setup, then run it again." },
  },
  {
    test: /rate limit|usage limit|quota|\b429\b|too many requests/i,
    plain: { what: "The agent hit its usage limit.", fix: "Wait for the limit to reset, or pick another agent, then run it again." },
  },
  {
    test: /timed? ?out|deadline exceeded|lease expired/i,
    plain: { what: "It took too long and was stopped." },
  },
  {
    test: /no such file|not found on PATH|executable file not found|command not found|ENOENT/i,
    plain: { what: "The agent's program could not be found on this computer.", fix: "Check Setup to see which agents are installed, then run it again." },
  },
];

/** Said when nothing tells what stopped it: the cause is unknown, so no cause is guessed. */
export const UNRECOGNISED: PlainError = { what: "It stopped with an error Control Rod doesn't recognise yet. The agent's own words are under Details." };

/**
 * The daemon's stop before an author when the project's tests do not pass on the unchanged base
 * (change record baseline-first-gate). Its words are already plain and name the commit, the command
 * and the cause, so they are shown as they are: the first sentence is what happened, the rest what to do.
 */
const BASELINE_STOP = /^The (project's tests (already fail|cannot run) on the unchanged base commit|files the base tests wrote in the checkout could not be undone)/;

function baselineStop(text: string): PlainError {
  const end = /\.\s+(?=[A-Z`])/.exec(text);
  if (!end) return { what: text };
  return { what: text.slice(0, end.index + 1), fix: text.slice(end.index + 1).trim() };
}

/** The plain sentence for a runner error; undefined when there is no error text at all. */
export function plainError(raw: string | undefined): PlainError | undefined {
  const text = raw?.trim();
  if (!text) return undefined;
  if (BASELINE_STOP.test(text)) return baselineStop(text);
  for (const r of RULES) if (r.test.test(text)) return r.plain;
  // A short sentence with no paths, codes or machine words is already plain: say it as it is.
  if (text.length <= 140 && !/[/\\{}<>=]|policy:|error:|exit (code|status)|errno|panic|stack|0x/i.test(text)) return { what: text };
  return UNRECOGNISED;
}

/**
 * What ended a run, by the kind the runner recorded (FailureKind in spec/work.tsp), for when its error
 * text says nothing a person can use. Every kind has its sentence: the type makes a new kind fail to build.
 */
export const FAILURE_KIND_WORDS: Record<FailureKind, PlainError> = {
  timeout: { what: "It ran past its time limit and was stopped." },
  shutdown: { what: "Control Rod was shutting down, so the run ended early." },
  lost: { what: "Control Rod gave this run to another runner, so this one ended." },
  "out-of-contact": { what: "The runner lost contact with Control Rod for too long, so it stopped the run." },
  stopped: { what: "Someone stopped this run." },
  breaker: { what: "The run was going round in circles, so Control Rod stopped it." },
  "unfinished-turn": { what: "The agent said it was done but did not exit, so Control Rod ended it." },
  exited: { what: "The agent's program quit before it finished." },
  "service-outage": { what: "The agent's service had a problem on its side.", fix: "Wait a little, then run it again, or pick another agent." },
  "usage-limit": { what: "The agent's usage limit was used up partway through.", fix: "Wait for it to reset, or pick another agent." },
  "env-baseline": {
    what: "Control Rod tried the project's tests on this computer before any change, and they don't pass yet, so the agent was not started and no agent run was spent.",
    fix: "Get the tests passing on this computer (the reason is under Details), then run the card again.",
  },
};

/** A run's stop in plain words: a recognised error first, then what kind of stop it was, then the honest fallback. */
export function plainStop(raw: string | undefined, kind: FailureKind | undefined): PlainError | undefined {
  const fromText = plainError(raw);
  if (fromText && fromText !== UNRECOGNISED) return fromText;
  if (kind && FAILURE_KIND_WORDS[kind]) return FAILURE_KIND_WORDS[kind];
  return fromText;
}

/**
 * The tag for an item, by what it asks of the person rather than the server's gate name ("Standard
 * gate"), so a glance says what to do (Focus writing, docs/reading-comfort.md). High-consequence work
 * says so first. An unknown kind keeps the server's label.
 */
const KIND_TAG: Record<string, string> = {
  scram: "Stopped for safety",
  permission: "An agent is waiting",
  question: "An agent asked you",
  lost: "Lost track of a run",
  dispute: "The check found problems",
  unfinished: "Did not finish",
  release: "Ready to release",
  accept: "Ready to accept",
  confirm: "Confirm the requirements",
};

/**
 * What the item says, in plain words. A run that failed is not a disagreement about the work, so it
 * is never called a dispute; the runner's own text moves under Details.
 */
export function plainItem(item: { kind?: string; detail?: string | undefined; risk: { label: string } }): { label: string; detail: string; raw?: string | undefined } {
  const failed = /^Run failed: ([\s\S]*)$/.exec(item.detail ?? "");
  if (failed) {
    // The server's note that other cards stopped for the same reason stays in the plain words.
    const same = / The same reason stopped [\s\S]*$/.exec(failed[1]!);
    const raw = same ? failed[1]!.slice(0, same.index).replace(/\.$/, "") : failed[1]!;
    const plain = plainError(raw);
    const said = plain ? `${plain.what}${plain.fix ? ` ${plain.fix}` : ""}` : "A run did not finish.";
    return { label: "Did not finish", detail: same ? `${said}${same[0]}` : said, raw };
  }
  const tag = item.kind === "lost" && item.risk.label === "Outcome unknown" ? "Not sure the run stopped" : item.kind !== undefined ? KIND_TAG[item.kind] : undefined;
  const label = tag === undefined ? item.risk.label : /^High consequence/.test(item.risk.label) ? `High risk: ${tag.toLowerCase()}` : tag;
  return { label, detail: item.detail ?? "" };
}
