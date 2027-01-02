/**
 * What GitHub says about a pull request Control Rod opened: open, merged or closed, and whether its
 * checks pass. Read-only and live, through the same gh sign-in that opened it. Only fixed words and the
 * names of failing checks come back: no title, body or comment from GitHub is read or shown. Change record: pr-watch.
 */
import type { components } from "./preparation/schema.js";
import { readPullRequestFacts } from "./repo-publish.js";

export type PullRequestWatch = components["schemas"]["PullRequestWatch"];

/** How long a read of an open or closed pull request stays current. A proposed setting, not a measured value. */
export const WATCH_FRESH_MS = 5 * 60_000;
/** How soon a read that failed is tried again. A proposed setting, not a measured value. */
export const WATCH_RETRY_MS = 60_000;
/** How long an open or closed pull request's reading is still shown when it cannot be renewed. A proposed setting. */
export const WATCH_STALE_MS = 30 * 60_000;
/** How long a package view waits for a read in flight before it answers without one. A proposed setting. */
export const WATCH_WAIT_MS = 2_000;

const FAILED = new Set(["FAILURE", "CANCELLED", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE", "ERROR"]);
const PASSED = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

/** gh's JSON for `pr view --json state,statusCheckRollup,mergeable,reviewDecision`, mapped to fixed words; null if it is not that. */
export function watchFromFacts(json: string, readAt: Date): PullRequestWatch | null {
  let facts: unknown;
  try { facts = JSON.parse(json); } catch { return null; }
  if (typeof facts !== "object" || facts === null) return null;
  const { state, statusCheckRollup, mergeable, reviewDecision } = facts as { state?: unknown; statusCheckRollup?: unknown; mergeable?: unknown; reviewDecision?: unknown };
  const pr = state === "OPEN" ? "open" : state === "MERGED" ? "merged" : state === "CLOSED" ? "closed" : null;
  if (!pr) return null;
  const checks = Array.isArray(statusCheckRollup) ? statusCheckRollup : [];
  let failing = false;
  let pending = false;
  const failed: string[] = [];
  for (const c of checks) {
    if (typeof c !== "object" || c === null) { pending = true; continue; }
    const { status, conclusion, state: ctx, name, context } = c as { status?: unknown; conclusion?: unknown; state?: unknown; name?: unknown; context?: unknown };
    // A commit status (StatusContext) carries state; a check run carries status and conclusion.
    const word = typeof ctx === "string" ? ctx : status === "COMPLETED" ? conclusion : "PENDING";
    if (typeof word === "string" && FAILED.has(word)) {
      failing = true;
      const label = checkName(typeof ctx === "string" ? context : name);
      if (label && !failed.includes(label) && failed.length < MAX_FAILING_NAMES) failed.push(label);
    } else if (!(typeof word === "string" && PASSED.has(word))) pending = true;
  }
  // A conflict is GitHub's own word, read only while the request is open; unknown (null while it
  // computes) says nothing and is never shown.
  const conflicting = pr === "open" && mergeable === "CONFLICTING";
  // GitHub's review decision is a fixed word; no review text is read here.
  const changesRequested = pr === "open" && reviewDecision === "CHANGES_REQUESTED";
  return {
    state: pr,
    checks: failing ? "failing" : pending ? "pending" : checks.length ? "passing" : "none",
    ...(conflicting ? { conflicts: true } : {}),
    ...(failed.length ? { failing_checks: failed } : {}),
    ...(changesRequested ? { changes_requested: true } : {}),
    read_at: readAt.toISOString(),
  };
}

/** How many failing check names a reading keeps. */
export const MAX_FAILING_NAMES = 5;

/**
 * A check's name as the person sees it: printable characters only, one line, at most 80. The name is
 * shown to the person and never given to an agent.
 */
function checkName(v: unknown): string {
  if (typeof v !== "string") return "";
  return v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

type Entry = { watch: PullRequestWatch | null; until: number; inflight?: Promise<void> };

/** Reads pull request state with a short in-memory cache; one background read per link at a time. */
export class PullRequestWatcher {
  private readonly entries = new Map<string, Entry>();

  constructor(
    private read: (url: string) => Promise<string> = readPullRequestFacts,
    private readonly now: () => number = Date.now,
  ) {}

  /** Swaps how pull requests are read and forgets every read so far (tests use a scripted gh). */
  useReader(read: (url: string) => Promise<string>): void {
    this.read = read;
    this.entries.clear();
  }

  /** The latest known state of the pull request at `url`, or undefined when it has never been read. Never throws. */
  async watch(url: string): Promise<PullRequestWatch | undefined> {
    let e = this.entries.get(url);
    if (!e || (this.now() >= e.until && !e.inflight)) {
      const entry: Entry = e ?? { watch: null, until: 0 };
      entry.inflight = this.refresh(url, entry);
      this.entries.set(url, entry);
      e = entry;
    }
    // A reading already in hand is answered at once while it refreshes; only a first read is waited for.
    if (e.inflight && !e.watch) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([e.inflight, new Promise<void>((r) => { timer = setTimeout(r, WATCH_WAIT_MS); })]);
      clearTimeout(timer);
    }
    return e.watch ?? undefined;
  }

  /** Never let a cached close authorize cleanup. A fresh entry also fences out older in-flight reads. */
  async forCleanup(url: string): Promise<PullRequestWatch | undefined> {
    const previous = this.entries.get(url);
    if (previous?.watch?.state === "merged") return previous.watch;
    const entry: Entry = { watch: null, until: 0 };
    this.entries.set(url, entry);
    entry.inflight = this.refresh(url, entry);
    await entry.inflight;
    return this.entries.get(url) === entry ? entry.watch ?? undefined : undefined;
  }

  /** A reading that could not be renewed for a while is dropped, so the card goes back to "Accepted". */
  private forgetIfOld(e: Entry): void {
    if (e.watch && e.watch.state !== "merged" && this.now() - Date.parse(e.watch.read_at) >= WATCH_STALE_MS) e.watch = null;
  }

  private async refresh(url: string, e: Entry): Promise<void> {
    try {
      const w = watchFromFacts(await this.read(url), new Date(this.now()));
      if (w) e.watch = w;
      else this.forgetIfOld(e);
      // Closed requests can reopen. Only a merge is final. Open requests may still be registering checks.
      e.until = !w ? this.now() + WATCH_RETRY_MS
        : w.state === "merged" ? Number.POSITIVE_INFINITY
        : this.now() + (w.state === "open" && w.checks === "none" ? WATCH_RETRY_MS : WATCH_FRESH_MS);
    } catch {
      this.forgetIfOld(e);
      e.until = this.now() + WATCH_RETRY_MS;
    } finally {
      delete e.inflight;
    }
  }
}

export const pullRequestWatcher = new PullRequestWatcher();
