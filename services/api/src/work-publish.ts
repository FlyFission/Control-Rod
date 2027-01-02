import { randomUUID } from "node:crypto";
import { changePatches, joinPatches, patchFiles, patchStats } from "./change-files.js";
import { command } from "./commands/executor.js";
import type { Db, Tx } from "./db/index.js";
import { type Actor, appendEvent } from "./events.js";
import { fixupTarget, redoOf } from "./fixup.js";
import { issueOf } from "./issues.js";
import { digest } from "./kernel.js";
import { laneOf } from "./markings.js";
import { currentPackage } from "./package-read.js";
import { pullRequestWatcher } from "./pr-watch.js";
import { PR_CLAIM_MS, PUBLISH_SEND_BY_MS } from "./publish-claim.js";
import { SUMMARY_FILE } from "./questions.js";
import { Refusal } from "./refusal.js";
import { type LandResult, landCheckout, undoLanding } from "./repo-land.js";
import { type PublishResult, publishCheckout } from "./repo-publish.js";
import { verifyRecordedOutput } from "./run-outputs.js";
import { maskSecrets } from "./secret-mask.js";
import { notifySignOff } from "./sign-off-status.js";
import { subjectOf } from "./subject-read.js";
import { commitTrailers, prBody, publishBranchOf, ranAs, writerSentence } from "./work-contracts.js";
import type { Json } from "./work-types.js";
import { testsLine, testsOf } from "./work/tests-summary.js";

/**
 * Accepted work going out: a draft pull request, or a commit on a local repository's own branch, and
 * taking that commit back. It starts after the accept commits, through `cfg.publish` (app.ts), so
 * acceptance never imports this module, and this module never imports work.ts.
 */
const SYSTEM: Actor = { kind: "system", id: "control-plane" };

/** Outcomes after which this revision never tries again. A failed attempt may be retried. */
// "not-github" is tried again when the server starts: a card on a local clone whose origin is on
// GitHub was refused this way before its origin was read, and the check costs one git call.
// "secret": the same accepted work would hold the same secret, so trying again cannot help.
// "landed" and "conflict" are a local repository's outcomes (repo-land.ts): the work is in the
// person's branch, or kept on a branch of its own for them to merge. Neither is tried again on its own.
const PR_FINAL = new Set(["no-changes", "lane", "shared", "changed", "no-checkout", "secret", "landed", "conflict"]);
/** When this server started: a claim made before it cannot belong to an attempt that is still running. */
const STARTED_AT = Date.now();

/**
 * Opens the draft pull request for an accepted package whose request was bound to a repository
 * checkout, and records what happened as events on the package. Runs after the accept commits,
 * outside the decision's transaction. What goes out is exactly what was accepted: the subject is
 * recomputed and must match the accept decision's digest, and the commit is built from the
 * accepted author run's recorded commit and patch output, never from the live tree. The claim is
 * the lane barrier (publish-claim.ts): no lock is held across the network, yet no raise can land
 * while the attempt may still send. A failed attempt (or one that never reported in 15 minutes) may be
 * tried again; the publisher then finds the branch and pull request it already made.
 */
export async function publishAccepted(db: Db, id: string, revision: number, atStart = false, testing: PublishTesting = {}): Promise<void> {
  const r = await db.query<{ body: Json; status: string; capture_id: string | null; checkout: Json | null }>(
    `select p.body, p.status, p.capture_id, c.body->'checkout' as checkout from packages p join captures c on c.id = p.capture_id
      where p.id = $1 and p.revision = $2`, [id, revision]);
  const row = r.rows[0];
  if (!row || row.status !== "accepted" || !row.checkout) return;
  // Pushing to GitHub discloses the work, so only the public and internal lanes go out on their own.
  const routine = async (q: Db | Tx = db) => {
    const lane = await laneOf(q, "package", id, row.body.data_lane);
    return { ok: lane === "public" || lane === "internal", lane };
  };
  // The claim is taken under the shared marking lock and only on a routine lane, and while it holds
  // no marking can raise the card (markings.ts): a raise lands before the claim, and is seen here,
  // or waits until the attempt is over.
  const first = await command(db, "package.open-pr", async (c) => {
    await c.query("lock table events in exclusive mode");
    const last = (await c.query<{ body: Json }>(
      `select body from events where body->>'subject' = $1 and body->>'type' in ('package.pr-started', 'package.pr-opened', 'package.pr-not-opened')
         and (body->'data'->>'revision')::int = $2 order by seq desc limit 1`, [id, revision])).rows[0]?.body;
    if (last?.type === "package.pr-opened") return null;
    if (last?.type === "package.pr-not-opened" && PR_FINAL.has(String(last.data?.reason))) return null;
    // At start a claim from before this server started cannot still be running, so it does not hold;
    // a claim this server made (an accept during the startup pass) always does, for its 15 minutes.
    if (last?.type === "package.pr-started") {
      const at = new Date(String(last.at)).getTime();
      const stale = atStart ? at < STARTED_AT : false;
      if (!stale && Date.now() - at < PR_CLAIM_MS) return null;
    }
    const now = await routine(c);
    if (!now.ok) {
      await appendEvent(c, "package.pr-not-opened", id, SYSTEM, { revision, reason: "lane", detail: `This work is on the ${String(now.lane ?? "unknown")} lane, so it stays on its local branch. Push it yourself when it may leave this computer.` });
      return null;
    }
    const claim = randomUUID();
    const started = await appendEvent(c, "package.pr-started", id, SYSTEM, { revision, branch: publishBranchOf(id, revision), claim });
    // A card accepted before local landing existed was told its work stays on its branch; it keeps that.
    // Any not-github answer for this revision predates landing (landing records its own outcome),
    // so a retry that failed or was cut short in between does not lose this.
    const legacy = (await c.query(
      `select 1 from events where body->>'subject' = $1 and body->>'type' = 'package.pr-not-opened' and body->'data'->>'reason' = 'not-github'
         and (body->'data'->>'revision')::int = $2 limit 1`, [id, revision])).rowCount !== 0;
    return { claim, at: started.at, legacy };
  });
  if (!first) return;
  const { claim } = first;
  const notOpened = (reason: string, detail: string) =>
    command(db, "package.open-pr", (c) => appendEvent(c, "package.pr-not-opened", id, SYSTEM, { revision, reason, detail, claim }));
  // Every attempt ends with an outcome, so the card never stays at "opening": a thrown error or an
  // attempt still going when its claim runs out is recorded as not opened, with the reason in plain words.
  try {
    await publishClaimed(db, id, revision, row, claim, first.at, routine, notOpened, testing, first.legacy);
  } catch (e) {
    const why = oneLineReason(e);
    console.error("[control-rod] pull request:", e);
    await notOpened("failed", `Control Rod could not open the pull request: ${why}. It tries again the next time it starts.`)
      .catch((e2) => console.error("[control-rod] pull request: the failure could not be recorded:", e2));
  }
}

/** Test seams for publishAccepted: the publisher, and how long an attempt may take. */
export type PublishTesting = { publish?: typeof publishCheckout; land?: typeof landCheckout; attemptMs?: number };

/** An error's message on one short line, for a person to read. */
function oneLineReason(e: unknown): string {
  const text = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, " ").trim().replace(/[.\s]+$/, "");
  return (text.length > 200 ? `${text.slice(0, 200)}…` : text) || "an unexpected error";
}

/** Where accepted work went: a pull request's outcome, or a local repository's (repo-land.ts). */
type Outcome =
  | Extract<PublishResult, { opened: true }>
  | { opened: false; reason: string; detail: string; landed?: { commit: string; reviewed: string; branch: string; merged: boolean; files: number; kept?: string } };

function landOutcome(r: LandResult): Outcome {
  if (r.landed) return { opened: false, reason: "landed", detail: "", landed: { commit: r.commit, reviewed: r.reviewed, branch: r.branch, merged: r.merged, files: r.files } };
  return { opened: false, reason: r.reason, detail: r.detail, ...(r.kept ? { landed: { commit: "", reviewed: "", branch: "", merged: false, files: 0, kept: r.kept } } : {}) };
}

/** What an attempt does once it holds its claim (publishAccepted). */
async function publishClaimed(
  db: Db, id: string, revision: number, row: { body: Json; capture_id: string | null; checkout: Json | null }, claim: string, claimedAt: string,
  routine: () => Promise<{ ok: boolean }>, notOpened: (reason: string, detail: string) => Promise<unknown>, testing: PublishTesting, legacy = false,
): Promise<void> {
  const checkout = row.checkout!;
  // The send budget counts from the claim's own time, the same clock the barrier measures.
  const sendBy = new Date(claimedAt).getTime() + PUBLISH_SEND_BY_MS;
  // Cards drafted from one request share its checkout, so one card's pull request could carry another's unaccepted work.
  const siblings = (await db.query<{ n: number }>("select count(distinct id)::int as n from packages where capture_id = $1", [row.capture_id])).rows[0]?.n ?? 0;
  if (siblings > 1) {
    await notOpened("shared", "This request became several cards that share one branch, so no single card's pull request is opened. Push the branch yourself once every card is accepted.");
    return;
  }
  const pkg = await currentPackage(db, id);
  if (!pkg || pkg.revision !== revision || pkg.status !== "accepted") return;
  const s = await subjectOf(db, pkg);
  const accepted = (await db.query<{ body: Json }>(
    "select body from decisions where package_id = $1 and package_revision = $2 and kind in ('accept', 'accept-with-findings') order by created_at desc limit 1",
    [id, revision])).rows[0]?.body;
  // The subject as it was decided on, before the decision moved the status on.
  const decided = digest({ ...s.subject, package: { ...s.subject.package, status: "in-verification" } });
  if (!accepted || accepted.subject_digest?.value !== decided || !s.author || s.author.status !== "succeeded") {
    await notOpened("changed", "The work on record is not exactly what was accepted, so nothing was pushed.");
    return;
  }
  const finalHead = String(s.author.body?.trace?.checkout_final?.head ?? checkout.head ?? "");
  const read: { name: string; bytes: Buffer }[] = [];
  for (const o of s.outputs.filter((o) => /\.(patch|diff)$/i.test(o.name))) {
    const out = (await db.query<{ bytes: Buffer; sha256: string }>("select bytes, sha256 from outputs where run_id = $1 and name = $2", [s.author.id, o.name])).rows[0];
    if (!out) { await notOpened("failed", "The accepted patch could not be read."); return; }
    await verifyRecordedOutput(db, { packageId: id, revision, runId: s.author.id, path: o.name }, out);
    read.push({ name: o.name, bytes: out.bytes });
  }
  const picked = changePatches(read, (o) => patchFiles(o.bytes.toString("utf8")));
  if (!("use" in picked)) {
    await notOpened("failed", picked.refused);
    return;
  }
  // Disjoint patches together. An empty patch is nothing to publish, not a patch.
  const patch: Buffer | null = joinPatches(picked.use);
  // A follow-up fix goes onto the pull request it was started from, never a new one (fixup.ts).
  const fix = await fixupTarget(db, row.capture_id);
  if (fix && fix.head !== String(checkout.head ?? "")) {
    await notOpened("failed", "This fix's branch does not start where the pull request was when the fix began, so nothing was pushed.");
    return;
  }
  // A card brought in from a GitHub issue closes it when its pull request merges (issues.ts).
  // A redo of a conflicting pull request keeps the first card's issue, and names the one it replaces.
  const redo = fix ? null : await redoOf(db, row.capture_id);
  const issue = fix ? null : await issueOf(db, redo ? redo.firstCapture : row.capture_id, String(checkout.repo ?? ""));
  // A checked output like any other, so its bytes must be the ones that were accepted.
  const said = (await db.query<{ bytes: Buffer; sha256: string }>("select bytes, sha256 from outputs where run_id = $1 and name = $2", [s.author.id, SUMMARY_FILE])).rows[0];
  if (said) await verifyRecordedOutput(db, { packageId: id, revision, runId: s.author.id, path: SUMMARY_FILE }, said);
  // The description is the card's summary before merge: what changed, why, who checked it (issue 395).
  const summary = maskSecrets(`${prBody(pkg.body, s.verification ?? undefined, { idea: await ideaOf(db, row.capture_id), files: patch ? patchStats(patch.toString("utf8")) : [], author: ranAs(s.author.body), said: writerSentence(maskSecrets(said?.bytes.toString("utf8") ?? "")), tests: testsLine(testsOf(s.author.body)) })}${redo ? `\n\nReplaces ${redo.prUrl}, which conflicted with newer work.` : ""}${issue ? `\n\nCloses #${issue}` : ""}`);
  const onRecord = { pkg: pkg.body, author: s.author.body, ver: s.verification ?? undefined, decision: accepted, subjectDigest: decided };
  const trailers = maskSecrets(commitTrailers(onRecord));
  const trailersBefore = maskSecrets(commitTrailers(onRecord, true));
  const published = (testing.publish ?? publishCheckout)({
    repo: String(checkout.repo ?? ""), root: String(checkout.root ?? ""), path: String(checkout.path ?? ""),
    boundHead: String(checkout.head ?? ""), finalHead, patch, publishBranch: fix ? fix.branch : publishBranchOf(id, revision),
    ...(fix ? { update: { prUrl: fix.prUrl } } : {}),
    title: String(pkg.body.title ?? id), body: summary, acceptedAt: String(accepted.decided_at), trailers, trailersBefore,
    stillAllowed: async () => (await routine()).ok, deadline: sendBy,
  });
  // A repository with no GitHub origin gets the work in its own branch instead (repo-land.ts). The
  // not-github answer comes before anything is sent, so nothing reached GitHub first.
  const attempt: Promise<Outcome> = published.then(async (r): Promise<Outcome> => {
    if (r.opened || r.reason !== "not-github" || legacy || fix) return r;
    const landed = await (testing.land ?? landCheckout)({
      root: String(checkout.root ?? ""), path: String(checkout.path ?? ""), commonDir: String(checkout.common_dir ?? ""), boundHead: String(checkout.head ?? ""), finalHead, patch,
      title: String(pkg.body.title ?? id), acceptedAt: String(accepted.decided_at), trailers, trailersBefore, keepBranch: publishBranchOf(id, revision),
    });
    return landed.landed || landed.reason !== "not-local" ? landOutcome(landed) : r;
  });
  const record = async (result: Outcome) => {
    await command(db, "package.open-pr", async (c) => {
      // A late failure from an overlapping attempt never hides a pull request already opened.
      const opened = await c.query("select 1 from events where body->>'subject' = $1 and body->>'type' = 'package.pr-opened' and (body->'data'->>'revision')::int = $2 limit 1", [id, revision]);
      if (!result.opened && opened.rowCount) return;
      if (result.opened) {
        await appendEvent(c, "package.pr-opened", id, SYSTEM, { revision, url: result.url, branch: result.branch, head: result.head, reused: result.reused, claim, summary });
      } else {
        await appendEvent(c, "package.pr-not-opened", id, SYSTEM, { revision, reason: result.reason, detail: result.detail, claim, ...(result.landed ?? {}) });
      }
    });
    if (result.opened) void notifySignOff(db, id, revision, "accept", result.head).catch((e) => console.error("[control-rod] sign-off status:", e instanceof Error ? e.message : "failed"));
  };
  // The attempt may run until its claim runs out and no longer: a git or GitHub call that never
  // answers would otherwise leave the card at "opening" for good.
  const budget = testing.attemptMs ?? Math.max(0, new Date(claimedAt).getTime() + PR_CLAIM_MS - Date.now());
  let timer: NodeJS.Timeout | undefined;
  const late = Symbol("late");
  const result = await Promise.race([
    attempt,
    new Promise<typeof late>((resolve) => { timer = setTimeout(() => resolve(late), budget); timer.unref?.(); }),
  ]).finally(() => clearTimeout(timer));
  if (result === late) {
    await notOpened("failed", `Opening the pull request took longer than ${Math.round(PR_CLAIM_MS / 60_000)} minutes, so Control Rod stopped waiting for it. It tries again the next time it starts.`);
    // Should the attempt still open it, the card shows the pull request it opened.
    // Work that still lands late is already in the person's branch or folder, so the card says so.
    void attempt.then((r) => (r.opened || r.reason === "landed" ? record(r) : undefined)).catch(() => undefined);
    return;
  }
  await record(result);
}

/**
 * Accepted work whose pull request never got an outcome (the server stopped between the accept
 * and the push, or the last attempt failed). Run once when the server starts; no timer.
 */
export async function resumePublishing(db: Db): Promise<void> {
  const r = await db.query<{ id: string; revision: number }>(
    `select distinct on (p.id) p.id, p.revision from packages p join captures c on c.id = p.capture_id
      where c.body ? 'checkout' order by p.id, p.revision desc`);
  for (const p of r.rows) await publishAccepted(db, p.id, p.revision, true).catch(() => undefined);
}

/** Recorded when landed work is taken back out of the person's branch. */
export const LAND_UNDONE = "package.land-undone";
const undoing = new Set<string>();

/**
 * One press: takes the accepted work that landed in the person's own branch back out, with a new
 * commit on top (repo-land.ts undoLanding). Only the latest revision's landing, and only once.
 */
export async function undoLanded(db: Db, user: string, id: string, testing: { undo?: typeof undoLanding } = {}): Promise<{ undone: true; commit: string }> {
  const pkg = await currentPackage(db, id);
  if (!pkg || pkg.status !== "accepted") throw new Refusal(409, "nothing-to-undo", "Only accepted work that landed in your repository can be undone.");
  const e = (await db.query<{ body: Json }>(
    `select body from events where body->>'subject' = $1 and body->>'type' in ('package.pr-started', 'package.pr-opened', 'package.pr-not-opened')
       and (body->'data'->>'revision')::int = $2 order by seq desc limit 1`, [id, pkg.revision])).rows[0]?.body;
  if (e?.type !== "package.pr-not-opened" || e.data?.reason !== "landed" || typeof e.data.commit !== "string" || typeof e.data.branch !== "string") {
    throw new Refusal(409, "nothing-to-undo", "Only accepted work that landed in your repository can be undone.");
  }
  if (undoing.has(id)) throw new Refusal(409, "nothing-to-undo", "This work is being undone already.");
  undoing.add(id);
  try {
    const done = (await db.query<{ n: number }>(
      `select count(*)::int as n from events where body->>'subject' = $1 and body->>'type' = $2 and (body->'data'->>'revision')::int = $3`, [id, LAND_UNDONE, pkg.revision])).rows[0]?.n ?? 0;
    if (done > 0) throw new Refusal(409, "nothing-to-undo", "This work was undone already.");
    const checkout = (await db.query<{ checkout: Json | null }>("select body->'checkout' as checkout from captures where id = $1", [pkg.capture_id])).rows[0]?.checkout;
    if (!checkout?.path || !checkout?.root) throw new Refusal(409, "nothing-to-undo", "This card did not work in a repository folder.");
    const r = await (testing.undo ?? undoLanding)({ root: String(checkout.root), path: String(checkout.path), commonDir: String(checkout.common_dir ?? ""), commit: e.data.commit, branch: e.data.branch, title: String(pkg.body.title ?? id) });
    if (!r.undone) throw new Refusal(409, "undo-refused", r.detail);
    await command(db, "package.land-undo", (c) => appendEvent(c, LAND_UNDONE, id, { kind: "human", id: user }, { revision: pkg.revision, commit: r.commit, landed: e.data.commit }));
    return { undone: true, commit: r.commit };
  } finally {
    undoing.delete(id);
  }
}

/** The latest pull request attempt for this revision, as the card shows it. */
export async function pullRequestOf(db: Db, id: string, revision: number) {
  const r = await db.query<{ body: Json }>(
    `select body from events where body->>'subject' = $1 and body->>'type' in ('package.pr-started', 'package.pr-opened', 'package.pr-not-opened')
       and (body->'data'->>'revision')::int = $2 order by seq desc limit 1`, [id, revision]);
  const e = r.rows[0]?.body;
  if (!e) return {};
  if (e.type === "package.pr-opened") {
    // What GitHub says now, read-only; left out when it cannot be read, so the line is as before.
    const watch = typeof e.data.url === "string" ? await pullRequestWatcher.watch(e.data.url) : undefined;
    void notifySignOff(db, id, revision, "accept", "").catch((e) => console.error("[control-rod] sign-off status:", e instanceof Error ? e.message : "failed"));
    return { pull_request: { state: "opened", url: e.data.url, branch: e.data.branch, at: e.at, ...(typeof e.data.summary === "string" ? { summary: e.data.summary } : {}), ...(watch ? { watch } : {}) } };
  }
  if (e.type === "package.pr-not-opened" && e.data.reason === "landed") {
    const undone = (await db.query<{ n: number }>(
      `select count(*)::int as n from events where body->>'subject' = $1 and body->>'type' = $2 and (body->'data'->>'revision')::int = $3`, [id, LAND_UNDONE, revision])).rows[0]?.n ?? 0;
    // A plain folder has no branch: its work was written into the folder.
    return { pull_request: { state: "landed", ...(e.data.branch ? { branch: e.data.branch } : {}), commit: e.data.commit, merged: e.data.merged === true, ...(undone > 0 ? { undone: true } : {}), at: e.at } };
  }
  if (e.type === "package.pr-not-opened" && e.data.reason === "conflict") return { pull_request: { state: "held", detail: e.data.detail, ...(typeof e.data.kept === "string" ? { branch: e.data.kept } : {}), at: e.at } };
  if (e.type === "package.pr-not-opened") return { pull_request: { state: e.data.reason === "no-changes" ? "no-changes" : "not-opened", detail: e.data.detail, at: e.at } };
  // An attempt whose claim ran out with no outcome stopped without an answer (the server stopped mid-way).
  if (Date.now() - new Date(String(e.at)).getTime() >= PR_CLAIM_MS) {
    return { pull_request: { state: "not-opened", detail: "Opening the pull request stopped without an answer. Control Rod tries again the next time it starts.", at: e.at } };
  }
  return { pull_request: { state: "opening", branch: e.data.branch, at: e.at } };
}

/** The request a card came from, in the person's words: the capture's text without its leading [tag] header. */
async function ideaOf(db: Db, captureId: unknown): Promise<string> {
  if (typeof captureId !== "string") return "";
  const text = (await db.query<{ text: string | null }>("select body->>'text' as text from captures where id = $1", [captureId])).rows[0]?.text ?? "";
  return text.replace(/^\s*(?:\[[a-z-]+:[^\]\n]*\]\s*)+/, "").trim();
}
