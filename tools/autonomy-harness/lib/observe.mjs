/**
 * Watches one card, read-only, until it settles, and says how it ended:
 *
 *   finished   every package of the card is accepted with no person decision, and its work landed
 *              (a local repository's branch, or a pull request).
 *   stopped    nothing more happens without a person: no run is running or queued, except runs
 *              held for a person, for QUIET_MS in a row; or the deadline passed while the only thing
 *              left was a clock (a usage-limit hold). `reason` is what the card's own records say
 *              (hold reasons, test results, run errors, the check, events).
 *   unsettled  still moving at the deadline.
 *
 * "Needs you" is derived in the web app (apps/web/src/lib/next.ts), not served, so this reads the
 * records the web app reads: the package view's runs and decisions, and the event log.
 */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const QUIET_MS = 45_000;
const POLL_MS = 2_000;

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
  const deadline = Date.now() + (deadlineMs || 300_000);
  // A scenario whose fault ends by itself (a limit that resets) is watched at least until then.
  const notBefore = Date.now() + minWatchMs;
  const prefix = captureId.replace(/^C-/, "").toUpperCase() + "-";
  let lastSnap = "";
  let quietSince = Date.now();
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
      return s.startsWith(prefix) || s === captureId || String(b.data?.package ?? "").startsWith(prefix) || String(b.data?.capture ?? "") === captureId;
    });
    await onTick?.({ pkgs, events: mine });

    const runs = pkgs.flatMap((v) => v.runs ?? []);
    const status = pkgs.map((v) => v.package?.status);
    const moving = runs.filter((r) => r.status === "running" || (r.status === "queued" && !r.waiting_cause));
    const personHeld = runs.filter((r) => r.status === "queued" && r.waiting_cause && !CLOCK_HOLDS.has(r.waiting_cause));
    const clockHeld = runs.filter((r) => r.status === "queued" && r.waiting_cause && CLOCK_HOLDS.has(r.waiting_cause));
    const landing = mine.filter((b) => /^package\.pr-(opened|not-opened)$/.test(b.type));
    const snap = JSON.stringify({ status, runs: runs.map((r) => [r.id, r.status, r.waiting_cause, r.tests?.outcome]), landing: landing.length });
    if (snap !== lastSnap) {
      log(`${sc.name}: ${status.join(",") || "(intake)"} | ${runs.map((r) => `${r.role}#${r.round ?? ""}:${r.status}${r.waiting_cause ? `/${r.waiting_cause}` : ""}${r.tests?.outcome ? `/tests-${r.tests.outcome}` : ""}`).join(" ")}`);
      lastSnap = snap;
      quietSince = now;
    }

    const accepted = pkgs.length > 0 && status.every((s) => s === "accepted" || s === "closed");
    const personDecisions = pkgs.flatMap((v) => v.decisions ?? []).filter((d) => d.actor?.kind !== "system");
    const authorRuns = runs.filter((r) => r.role === "author");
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
      if (landed.length >= pkgs.length) {
        return personDecisions.length
          ? { ...base, outcome: "stopped", reason: `a person decided: ${personDecisions.map((d) => d.kind).join(", ")}` }
          : { ...base, outcome: "finished", reason: `accepted by policy; ${landed.map((b) => (b.type === "package.pr-opened" ? "pull request opened" : "landed on the local branch")).join(", ")}` };
      }
      if (notLanded.length && now - quietSince > QUIET_MS) return { ...base, outcome: "stopped", reason: `accepted, but the work did not land: ${notLanded.map((b) => `${b.data?.reason}${b.data?.detail ? ` (${b.data.detail})` : ""}`).join("; ")}` };
    }
    if (!accepted && moving.length === 0 && clockHeld.length === 0 && now - quietSince > QUIET_MS && now > notBefore) {
      return { ...base, outcome: "stopped", reason: why(), held_for: personHeld.map((r) => r.waiting_cause) };
    }
    if (now > deadline) {
      if (moving.length === 0 && clockHeld.length) return { ...base, outcome: "stopped", reason: why() };
      return { ...base, outcome: "unsettled", reason: `still moving at the deadline: ${why()}` };
    }
    await sleep(POLL_MS);
  }
}
