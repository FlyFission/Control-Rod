/**
 * Watches one card, read-only, until it settles, and says how it ended:
 *
 *   finished   every package of the card that is not closed is accepted with no person decision,
 *              and each of them has its own landing record (a local repository's branch, or a pull
 *              request). A closed package never counts as accepted.
 *   stopped    nothing more happens without a person: intake has ended, no run is running or queued
 *              (except runs held for a person), and neither the card's records nor its latest event
 *              changed for QUIET_MS; or the deadline passed while the only thing left was a clock (a
 *              usage-limit hold). `reason` is what the card's own records say (hold reasons, test
 *              results, run errors, the check, events).
 *   unsettled  still moving at the deadline.
 *
 * "Needs you" is derived in the web app (apps/web/src/lib/next.ts), not served, so this reads the
 * records the web app reads: the capture's intake state, the package view's runs and decisions, and
 * the event log.
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * Longer than anything the loop waits on by itself between two records: a running run's lease (90 s,
 * DEFAULT_LEASE_SECONDS in services/api/src/work.ts) plus one lost-run sweep (15 s, sweepSeconds in
 * services/api/src/app.ts), and the daemon's longest claim backoff (30 s, daemon/internal/runner/daemon.go).
 */
export const QUIET_MS = 120_000;
const POLL_MS = 2_000;
const DEFAULT_DEADLINE_MS = 480_000;

/** Holds that wait on the clock and resume on their own; every other hold waits on a person. */
const CLOCK_HOLDS = new Set(["usage-limit"]);

const bodyOf = (e) => e?.body ?? e;

function summarizeRun(r) {
  const parts = [];
  if (r.status === "queued" && r.waiting_reason) parts.push(`${r.role} held (${r.waiting_cause ?? "?"}): ${r.waiting_reason}`);
  if (r.tests?.outcome && r.tests.outcome !== "passed") parts.push(`tests ${r.tests.outcome}${r.tests.reason ? `: ${r.tests.reason}` : r.tests.exit_code !== undefined ? ` (exit ${r.tests.exit_code})` : ""}`);
  if (["failed", "lost", "stopped"].includes(r.status)) parts.push(`${r.role} ${r.status}${r.failure_kind ? ` [${r.failure_kind}]` : ""}${r.error ? `: ${r.error}` : ""}`);
  return parts;
}

export async function observe({ client, sc, captureId, deadlineMs, minWatchMs = 0, log, onTick }) {
  const deadline = Date.now() + (deadlineMs || DEFAULT_DEADLINE_MS);
  // A scenario whose fault ends by itself (a limit that resets) is watched at least until then.
  const notBefore = Date.now() + minWatchMs;
  const prefix = captureId.replace(/^C-/, "").toUpperCase() + "-";
  let lastSnap = "";
  let quietSince = Date.now();
  let lastEventAt = Date.now();
  let after = 0;
  const events = [];
  while (true) {
    const now = Date.now();
    const list = await client.get("/packages").catch(() => []);
    const ids = (Array.isArray(list) ? list : []).map((p) => p.id).filter((id) => String(id).startsWith(prefix));
    const pkgs = [];
    for (const id of ids) {
      const v = await client.get(`/packages/${id}`).catch(() => null);
      if (v) pkgs.push(v);
    }
    const got = await client.get(`/events?after=${after}`).catch(() => null);
    for (const e of Array.isArray(got) ? got : got?.events ?? []) {
      events.push(e);
      const seq = Number(e.seq ?? bodyOf(e).seq);
      if (Number.isSafeInteger(seq) && seq > after) after = seq;
    }
    const mine = events.map(bodyOf).filter((b) => {
      const s = String(b.subject ?? "");
      const pkg = String(b.data?.package ?? "");
      return s.startsWith(prefix) || s === captureId || pkg.startsWith(prefix) || pkg === captureId || String(b.data?.capture ?? "") === captureId;
    });
    for (const b of mine) {
      const at = Date.parse(b.at ?? "");
      if (Number.isFinite(at) && at > lastEventAt) lastEventAt = at;
    }
    // Intake runs on the capture, not a package: while it is queued or running, the card is moving.
    const captures = await client.get("/captures").catch(() => null);
    const capture = Array.isArray(captures) ? captures.find((c) => c.id === captureId) : undefined;
    const intakeOpen = capture === undefined
      ? pkgs.length === 0
      : capture.disposition === "pending" && ["queued", "running"].includes(capture.intake?.status);
    await onTick?.({ pkgs, events: mine });

    const runs = pkgs.flatMap((v) => v.runs ?? []);
    const status = pkgs.map((v) => v.package?.status);
    const moving = runs.filter((r) => r.status === "running" || (r.status === "queued" && !r.waiting_cause));
    const personHeld = runs.filter((r) => r.status === "queued" && r.waiting_cause && !CLOCK_HOLDS.has(r.waiting_cause));
    const clockHeld = runs.filter((r) => r.status === "queued" && r.waiting_cause && CLOCK_HOLDS.has(r.waiting_cause));
    const landing = mine.filter((b) => /^package\.pr-(opened|not-opened)$/.test(b.type));
    const snap = JSON.stringify({ status, intake: capture?.intake?.status ?? null, runs: runs.map((r) => [r.id, r.status, r.waiting_cause, r.tests?.outcome]), landing: landing.length });
    if (snap !== lastSnap) {
      log(`${sc.name}: ${status.join(",") || "(intake)"} | ${runs.map((r) => `${r.role}#${r.round ?? ""}:${r.status}${r.waiting_cause ? `/${r.waiting_cause}` : ""}${r.tests?.outcome ? `/tests-${r.tests.outcome}` : ""}`).join(" ")}`);
      lastSnap = snap;
      quietSince = now;
    }

    // Quiet: neither the card's records nor its event log changed for QUIET_MS.
    const quiet = now - Math.max(quietSince, lastEventAt) >= QUIET_MS;
    const live = pkgs.filter((v) => v.package?.status !== "closed");
    const accepted = live.length > 0 && live.every((v) => v.package?.status === "accepted");
    const personDecisions = pkgs.flatMap((v) => v.decisions ?? []).filter((d) => d.actor?.kind !== "system");
    // A base-commit refusal (env-baseline) is recorded as an author run, but no agent started, so it is not counted.
    const authorRuns = runs.filter((r) => r.role === "author" && r.failure_kind !== "env-baseline");
    const base = {
      rounds: Math.max(0, ...authorRuns.map((r) => r.round ?? 0)), author_runs: authorRuns.length,
      check_runs: runs.filter((r) => r.role === "pre-check").length, person_decisions: personDecisions.length,
      packages: pkgs.map((v) => v.package?.id),
    };

    const why = () => {
      const parts = [];
      for (const v of pkgs) {
        const rs = v.runs ?? [];
        const lastAuthor = [...rs].reverse().find((r) => r.role === "author");
        const lastCheck = [...rs].reverse().find((r) => r.role === "pre-check");
        for (const r of [lastAuthor, lastCheck].filter(Boolean)) parts.push(...summarizeRun(r));
        for (const r of rs.filter((x) => x.status === "queued" && x.waiting_reason)) parts.push(...summarizeRun(r));
        if (v.package?.status && v.package.status !== "accepted") parts.push(`package ${v.package.status}`);
        // The answer Control Rod took for the person (question-timeout), as the card shows it.
        if (v.policy_answer) parts.push(`took the agent's suggestion: ${v.policy_answer.options?.[v.policy_answer.choice]?.label ?? v.policy_answer.choice}`);
      }
      for (const b of mine) {
        if (/question|dispute|inconclusive|pr-not-opened|auto-skipped|precheck|pre-check/.test(b.type)) {
          const d = b.data ?? {};
          parts.push(`${b.type}${d.reason ? `: ${d.reason}` : ""}${d.outcome ? `: ${d.outcome}` : ""}${d.question ? `: ${String(d.question).slice(0, 120)}` : ""}`);
        }
      }
      if (!pkgs.length) parts.push("no package came out of intake");
      return [...new Set(parts)].join("; ").slice(0, 1200) || "nothing in motion and no recorded reason";
    };

    if (accepted) {
      const landed = landing.filter((b) => b.type === "package.pr-opened" || String(b.data?.reason) === "landed");
      const notLanded = landing.filter((b) => b.type === "package.pr-not-opened" && String(b.data?.reason) !== "landed");
      // One landing record per package that is not closed: a second record for one package does not
      // stand in for another package's.
      const landedIds = new Set(landed.map((b) => String(b.subject)));
      if (live.every((v) => landedIds.has(String(v.package?.id)))) {
        const landedEvents = landed.map((b) => ({ subject: b.subject, type: b.type, data: b.data ?? {} }));
        return personDecisions.length
          ? { ...base, outcome: "stopped", reason: `a person decided: ${personDecisions.map((d) => d.kind).join(", ")}`, landed_events: landedEvents }
          : { ...base, outcome: "finished", reason: `accepted by policy; ${landed.map((b) => (b.type === "package.pr-opened" ? "pull request opened" : "landed on the local branch")).join(", ")}`, landed_events: landedEvents };
      }
      if (notLanded.length && quiet) return { ...base, outcome: "stopped", reason: `accepted, but the work did not land: ${notLanded.map((b) => `${b.data?.reason}${b.data?.detail ? ` (${b.data.detail})` : ""}`).join("; ")}` };
    }
    if (!accepted && !intakeOpen && moving.length === 0 && clockHeld.length === 0 && quiet && now > notBefore) {
      return { ...base, outcome: "stopped", reason: why(), held_for: personHeld.map((r) => r.waiting_cause) };
    }
    if (now > deadline) {
      if (!intakeOpen && moving.length === 0 && clockHeld.length) return { ...base, outcome: "stopped", reason: why() };
      return { ...base, outcome: "unsettled", reason: `still moving at the deadline: ${why()}` };
    }
    await sleep(POLL_MS);
  }
}
