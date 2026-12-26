// When an author stops to ask and recommends an option, and nobody answers in time, Control Rod
// takes the author's own recommendation and the card goes on (change record question-timeout).
//
// People want to tell an agent to do something and not be questioned, so a question that carries a
// recommendation does not hold a routine card for ever. The answer goes through the same path a
// person's answer does (work.ts answerQuestionTx): the same package lock, the same SCRAM checks, the
// same next author run, and a package.answer event, here by the system actor with `by_policy` saying
// which rule answered, after how long, and under which signing policy. The card then says "Took the
// agent's suggestion" and the person can still send it back with another answer: a pass built on an
// answer nobody gave is never accepted by policy (work.ts autoDecide, reason "policy-answer").
//
// It never answers:
// - a question with no recommended option (there is nothing to take);
// - high-consequence work (safety or material grade, authority.ts highConsequence), nuclear-grade or
//   restricted-lane work: governingPolicy covers routine work only;
// - a card on a project with three-way communication on (release is a press, not automatic), or a
//   card a person released by hand: that person asked to be asked;
// - a card whose project has no signing policy that lets cards start on their own;
// - a question Control Rod did not watch for the whole wait: time it was closed or the computer was
//   asleep does not count, and a question that went unwatched for more than five minutes is left for
//   the person. A restart after days away never answers a pile of old questions at once (QuestionWatch).
// And it answers at most three questions a pass, so one pass never starts a burst of author runs.
import { scramHoldIndex } from "./scram.js";
import { highConsequence, needsOf } from "./authority.js";
import { command } from "./commands/executor.js";
import type { Db } from "./db/index.js";
import type { Actor } from "./events.js";
import type { PolicyRecord } from "./questions.js";
import { Refusal } from "./refusal.js";
import { governingPolicy, policyReleasesNow, policyRef } from "./signing-policy.js";
import { answerQuestionTx, releasedByPerson } from "./work.js";
import type { WorkConfig } from "./work-types.js";

/**
 * Ten minutes: long enough for a person at the board to see the question and answer it (an answer
 * from the Inbox takes seconds), short enough that a card typed before a coffee is done after it.
 */
export const DEFAULT_QUESTION_TIMEOUT_SECONDS = 600;

/** Who answers by policy, on the record. */
const POLICY_ACTOR: Actor = { kind: "system", id: "control-plane" };

/** The most questions tried in one sweep; the rest wait for the next one. */
const PER_SWEEP = 25;

/** The most questions answered in one pass: each answer starts an author run, so they go a few at a time. */
export const ANSWERS_PER_PASS = 3;

/**
 * The longest a question may go unwatched (Control Rod closed, or the computer asleep) and still be
 * answered by policy. Long enough for an update's restart; a question left over from a longer break
 * waits for the person.
 */
export const MAX_UNWATCHED_SECONDS = 300;

/** How much later than asked a timer tick may come before the time in between counts as unwatched. */
const LATE_TICK_MS = 60_000;

/**
 * Which stretches of time this process was watching for answers. Everything before it started is
 * unwatched, and so is any stretch between two timer ticks much longer than the timer asks for (the
 * computer slept, or the process stalled). A question's wait counts only its watched time.
 */
export class QuestionWatch {
  private readonly gaps: Array<[number, number]>;
  private last: number;

  constructor(
    startedAt = Date.now(),
    private readonly tickMs = 15_000,
  ) {
    this.gaps = [[Number.NEGATIVE_INFINITY, startedAt]];
    this.last = startedAt;
  }

  /** Called on every timer tick, before the pass that answers questions. */
  tick(now = Date.now()): void {
    if (now - this.last > this.tickMs + LATE_TICK_MS) this.gaps.push([this.last, now]);
    if (now > this.last) this.last = now;
    // Keep the list short: merging the two oldest gaps only ever counts more time as unwatched.
    if (this.gaps.length > 256) this.gaps.splice(1, 2, [this.gaps[1]![0], this.gaps[2]![1]]);
  }

  /** Milliseconds between `from` and `now` this process was not watching. */
  unwatchedMs(from: number, now = Date.now()): number {
    let total = 0;
    for (const [a, b] of this.gaps) total += Math.max(0, Math.min(b, now) - Math.max(a, from));
    return total;
  }

  /**
   * Whether a question asked at `askedAt` has been watched for the whole wait: watched time at least
   * the timeout, and no more than MAX_UNWATCHED_SECONDS of it unwatched.
   */
  waitedFor(askedAt: number, timeoutSeconds: number, now = Date.now()): boolean {
    const unwatched = this.unwatchedMs(askedAt, now);
    return unwatched <= MAX_UNWATCHED_SECONDS * 1000 && now - askedAt - unwatched >= timeoutSeconds * 1000;
  }
}
const watchedByDefault = new QuestionWatch();

/**
 * The wait from CONTROLROD_QUESTION_TIMEOUT_SECONDS: whole seconds, 0 turns policy answers off.
 * Anything else that is not a whole number of seconds keeps the default.
 */
export function questionTimeoutFrom(env: Record<string, string | undefined>): number {
  const raw = env.CONTROLROD_QUESTION_TIMEOUT_SECONDS?.trim();
  if (!raw || !/^\d+$/.test(raw)) return DEFAULT_QUESTION_TIMEOUT_SECONDS;
  return Number(raw);
}

/**
 * Questions the rule refused, by run id, with the policy they were refused under (id@version, or
 * "none"). A refused question is not tried again, and takes no package lock, until its card's policy
 * changes; the run id changes with any requeue or new revision, so the entry goes stale by itself.
 */
export type RefusedQuestions = Map<string, string>;
const refusedByDefault: RefusedQuestions = new Map();

/**
 * Answers every open question that has waited `timeoutSeconds` or longer with its recommended option,
 * where the rules above allow it. Returns the packages it answered. A question a person answered a
 * moment earlier, or one SCRAM holds, is left alone: the answer path refuses it under the package lock.
 */
export async function answerOverdueQuestions(
  db: Db,
  cfg: WorkConfig,
  timeoutSeconds: number,
  now = Date.now(),
  refused: RefusedQuestions = refusedByDefault,
  watch: QuestionWatch = watchedByDefault,
): Promise<string[]> {
  if (!(timeoutSeconds > 0)) return [];
  const cutoff = new Date(now - timeoutSeconds * 1000).toISOString();
  // A read-only first pass, driven from the cards in work (packages, then their questions by the
  // events_subject_type index): questions old enough, with a recommendation, not yet answered, asked
  // at the card's current revision by its latest run there. A question asked at an older revision
  // or by a run a requeue replaced can never be answered, so it is not read at all. Questions the
  // rule refused under the same policy are skipped below; the limit makes room for them.
  const limit = PER_SWEEP + refused.size;
  const page = (offset: number) => db.query<{ package_id: string; run_id: string; recommended: number; asked_at: string; body: Record<string, unknown> }>(
    `select p.id as package_id, q.body->'data'->>'run' as run_id, (q.body->'data'->>'recommended')::int as recommended, q.body->>'at' as asked_at, p.body
       from packages p
       join events q on q.body->>'subject' = p.id and q.body->>'type' = 'package.question'
      where p.status = 'in-work'
        and not exists (select 1 from packages p2 where p2.id = p.id and p2.revision > p.revision)
        and (q.body->'data'->>'revision')::int = p.revision
        and q.body->'data' ? 'recommended'
        and (q.body->>'at')::timestamptz <= $1::timestamptz
        and exists (select 1 from runs r where r.id = q.body->'data'->>'run' and r.package_id = p.id and r.package_revision = p.revision
                      and not exists (select 1 from runs r2 where r2.package_id = p.id and r2.package_revision = p.revision and r2.created_at > r.created_at))
        and not exists (select 1 from events a where a.body->>'subject' = p.id and a.body->>'type' = 'package.answer'
                         and a.body->'data'->>'run' = q.body->'data'->>'run')
      order by q.seq limit $2 offset $3`,
    [cutoff, limit, offset],
  );
  // Questions SCRAM holds are passed over without using the sweep's allowance, so a stopped
  // project's questions never keep other projects' questions waiting; the answer path still checks
  // SCRAM under the package lock.
  const held = await scramHoldIndex(db);
  const seen = new Set<string>();
  const answered: string[] = [];
  let tried = 0;
  let whole = false;
  const full = () => tried >= PER_SWEEP || answered.length >= ANSWERS_PER_PASS;
  for (let offset = 0; !full(); offset += limit) {
    const { rows } = await page(offset);
    for (const r of rows) seen.add(r.run_id);
    for (const row of rows) {
      if (full()) break;
      // Not watched for the whole wait (Control Rod was closed or asleep): left for the person, and
      // read again next pass without taking a lock.
      if (!watch.waitedFor(Date.parse(row.asked_at), timeoutSeconds, now)) continue;
      if (held({ kind: "package", id: row.package_id, ...(row.body.discipline ? { discipline: String(row.body.discipline) } : {}) })) continue;
      const current = await governingPolicy(db, { id: row.package_id, body: row.body });
      const key = current ? `${current.id}@${current.version}` : "none";
      if (refused.get(row.run_id) === key) continue;
      tried++;
      try {
        const refusal = { under: null as string | null };
        const r = await command(db, "run.answer-question-by-policy", (c) =>
          answerQuestionTx(c, cfg, POLICY_ACTOR, row.package_id, row.run_id, { choice: row.recommended }, async (pkg, open): Promise<PolicyRecord | null> => {
            if (open.recommended === undefined || open.recommended !== row.recommended) return null;
            const waited = Math.floor((now - Date.parse(open.asked_at)) / 1000);
            if (!(waited >= timeoutSeconds) || !watch.waitedFor(Date.parse(open.asked_at), timeoutSeconds, now)) return null;
            const policy = await governingPolicy(c, { id: pkg.id, body: pkg.body });
            refusal.under = policy ? `${policy.id}@${policy.version}` : "none";
            if (highConsequence(needsOf(pkg.body))) return null;
            // Three-way communication: a person who released the card by hand asked to be asked.
            if (await releasedByPerson(c, pkg.id, pkg.revision)) return null;
            // ...and a project whose release is a press (three-way on) or has no policy that lets
            // cards start on their own keeps every question for the person.
            if (!policy || !(await policyReleasesNow(c, policy))) return null;
            refusal.under = null;
            return { rule: "recommended-after-timeout", waited_seconds: waited, timeout_seconds: timeoutSeconds, policy: policyRef(policy) };
          }),
        );
        if (r.answered) answered.push(row.package_id);
        else if (refusal.under !== null) refused.set(row.run_id, refusal.under);
      } catch (e) {
        // Answered by a person first, stopped by SCRAM, or no longer open: the person's path stands.
        if (e instanceof Refusal) continue;
        throw e;
      }
    }
    if (rows.length < limit) {
      whole = true;
      break;
    }
  }
  // The list is whole when the last page came back short: forget refusals for questions no longer on it.
  if (whole) for (const run of refused.keys()) if (!seen.has(run)) refused.delete(run);
  return answered;
}
