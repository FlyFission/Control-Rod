// When an author stops to ask and recommends an option, and nobody answers in time, Control Rod
// takes the author's own recommendation and the card goes on (change record question-timeout).
//
// People want to tell an agent to do something and not be questioned, so a question that carries a
// recommendation does not hold a routine card for ever. The answer goes through the same path a
// person's answer does (work.ts answerQuestionTx): the same package lock, the same SCRAM checks, the
// same next author run, and a package.answer event, here by the system actor with `by_policy` saying
// which rule answered, after how long, and under which signing policy. The card then says "Took the
// agent's suggestion" and the person can still send it back with another answer.
//
// It never answers:
// - a question with no recommended option (there is nothing to take);
// - high-consequence work (safety or material grade, authority.ts highConsequence), nuclear-grade or
//   restricted-lane work: governingPolicy covers routine work only;
// - a card on a project with three-way communication on (release is a press, not automatic), or a
//   card a person released by hand: that person asked to be asked;
// - a card whose project has no signing policy that lets cards start on their own.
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

/** The most questions answered in one sweep; the rest wait for the next one. */
const PER_SWEEP = 25;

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
 * Answers every open question that has waited `timeoutSeconds` or longer with its recommended option,
 * where the rules above allow it. Returns the packages it answered. A question a person answered a
 * moment earlier, or one SCRAM holds, is left alone: the answer path refuses it under the package lock.
 */
export async function answerOverdueQuestions(db: Db, cfg: WorkConfig, timeoutSeconds: number, now = Date.now()): Promise<string[]> {
  if (!(timeoutSeconds > 0)) return [];
  const cutoff = new Date(now - timeoutSeconds * 1000).toISOString();
  // A read-only first pass: questions old enough, with a recommendation, not yet answered, on a card
  // still in work. Every rule is checked again inside the answer's own transaction.
  const { rows } = await db.query<{ package_id: string; run_id: string; recommended: number }>(
    `select q.body->>'subject' as package_id, q.body->'data'->>'run' as run_id, (q.body->'data'->>'recommended')::int as recommended
       from events q
      where q.body->>'type' = 'package.question'
        and q.body->'data' ? 'recommended'
        and (q.body->>'at')::timestamptz <= $1::timestamptz
        and exists (select 1 from packages p where p.id = q.body->>'subject' and p.status = 'in-work')
        and not exists (select 1 from events a where a.body->>'type' = 'package.answer'
                         and a.body->>'subject' = q.body->>'subject' and a.body->'data'->>'run' = q.body->'data'->>'run')
      order by q.seq limit $2`,
    [cutoff, PER_SWEEP],
  );
  const answered: string[] = [];
  for (const row of rows) {
    try {
      const r = await command(db, "run.answer-question-by-policy", (c) =>
        answerQuestionTx(c, cfg, POLICY_ACTOR, row.package_id, row.run_id, { choice: row.recommended }, async (pkg, open): Promise<PolicyRecord | null> => {
          if (open.recommended === undefined || open.recommended !== row.recommended) return null;
          const waited = Math.floor((now - Date.parse(open.asked_at)) / 1000);
          if (!(waited >= timeoutSeconds)) return null;
          if (highConsequence(needsOf(pkg.body))) return null;
          // Three-way communication: a person who released the card by hand asked to be asked.
          if (await releasedByPerson(c, pkg.id, pkg.revision)) return null;
          const policy = await governingPolicy(c, { id: pkg.id, body: pkg.body });
          // ...and a project whose release is a press (three-way on) or has no policy that lets
          // cards start on their own keeps every question for the person.
          if (!policy || !(await policyReleasesNow(c, policy))) return null;
          return { rule: "recommended-after-timeout", waited_seconds: waited, timeout_seconds: timeoutSeconds, policy: policyRef(policy) };
        }),
      );
      if (r.answered) answered.push(row.package_id);
    } catch (e) {
      // Answered by a person first, stopped by SCRAM, or no longer open: the person's path stands.
      if (e instanceof Refusal) continue;
      throw e;
    }
  }
  return answered;
}
