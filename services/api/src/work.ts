import { planningDigest, planningHandoff, PlanningCheckpointError, type PlanningCheckpoint } from "./work/planning-checkpoints.js";
import { MAX_RUN_EVENTS } from "./run-limits.js";
import type { Json, PackageRow, WorkConfig } from "./work-types.js";
import { draftEtag, fixScope, modelMismatch, outsideScope, commitTrailers, prBody, publishBranchOf, ranAs, splitFindings, writerSentence } from "./work-contracts.js";
import { authorOutputIntegrity } from "./preparation/artifacts.js";
import type { VerificationRecord } from "./preparation/types.js";
import { prepareCriterionResults, persistCriterionResults, preparedAcceptanceGuard, currentCriterionResults, criterionResultFlags, criterionResultSchemaInputs } from "./preparation/results.js";
import { isDeepStrictEqual } from "node:util";
import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { preparedExecutionGuard, preparedJobInputs, quarantineCompletion } from "./preparation/lifecycle.js";
import { preparationForSubject, preparedReleaseGuard, persistReleaseManifest } from "./preparation/release.js";
import { enrollPreparationTx, advancePreparationRevision } from "./preparation/store.js";
import { type Db, type Tx, readTx } from "./db/index.js";
import { command } from "./commands/executor.js";
import { type DataLane, admitted, hasLaneAuthority, isLane, laneHoldReason, raises } from "./disclosure.js";
import { PR_CLAIM_MS, PUBLISH_SEND_BY_MS } from "./publish-claim.js";
import { CONFIGURED_KINDS, basisRef, configuredClosure, configuredLane, configuredStillCovered, covers, currentMarking, effectiveLane, endOverride, laneOf, markObject, mostSensitive, storedConfigured, storedSources, type Ref } from "./markings.js";
import { type Actor, afterCommit, appendEvent, notifyRunActivity } from "./events.js";
import { noteSameCause } from "./same-cause.js";
import { RUN_EVENTS_FRAME_MAX_BYTES, RUN_LOG_FRAME_MAX_BYTES, noteRunEvents, notifyRunLog } from "./live-frames.js";
import { AUTHOR_NOTES, CHOICES_GUIDE, CONFIRMED_PLAN_SECTION, SUMMARY_FILE, SUMMARY_GUIDE, type OpenQuestion, QUESTION_FILE, QUESTION_GUIDE, answerSection, followUpSection, answeredFor, hasPolicyAnswer, openQuestions, policyAnswerOf, questionIn, readAnswer, recordQuestion } from "./questions.js";
import { adoptHeldRun, enterScramGate, quarantineScramCompletion, refuseIfScrammed, runSubject, scramHolding, scramOfHold, scramRunEnded } from "./scram.js";
import { networkFor, readRoleTools, resolveSandboxPolicy, runtimesForHosts, toolsFile } from "./sandbox.js";
import { budgetOfHold, minutesUp, noteBudgetCrossings, reserveForRun, settleEnded } from "./budgets.js";
import { bindingSentence } from "./binding.js";
import { TEST_CHANGES_ID, testChanges, testChangesFinding, testChangesSection } from "./test-changes.js";
import { type EarlierRound, FOCUS_WRITING, LAST_ATTEMPT_SECTION, RULES, briefHeader, composeBrief, briefPath, earlierFindingsSection, earlierPlanningSection, findingsSection, nuclearProStageSkillsSection, planningHandoffSection, previousCheckSection, scopePathItem } from "./brief.js";
import { detectRepoCommands, repoCommandsSection } from "./repo-commands.js";
import { type NuclearPack, loadNuclearPack, nuclearBriefSections, resolveContextProfile, selectClusters } from "./context-profile.js";
import { ADDON_PACKS, type AddonPack, type AddonPackId, type PackWorkflow, type Workflow, type WorkflowPacks, WORKFLOWS, loadAddonPack, captureNamesWorkflow, captureProject, captureTags, captureWorkflow, loadWorkflowPacks, resolveWorkflow, workflowBriefSections, workflowPackCommits } from "./workflow.js";
import { type LaneDiff, type SkillBlockSpec, type WorkflowSpecV1, buildCatalog, customStageRunRole, diffLaneFromUpstream, mergeLaneUpdate, stageAgentChoices, stageRunAgent, syncStageSkillsFromLaneUpdate, validateWorkflowSpec } from "./workflow-spec.js";
import { loadSavedWorkflowSpec } from "./workflow-routes.js";
import { Refusal } from "./refusal.js";
import { recordEgress } from "./egress-record.js";
import { strictBase64 } from "./base64.js";
import { bindCheckout } from "./repos.js";
import { type PublishResult, publishCheckout, readPullRequestHead } from "./repo-publish.js";
import { type LandResult, landCheckout, undoLanding } from "./repo-land.js";
import { environmentSecrets, maskLines, maskSecrets, maskSecretsDeep, openKeyAfter } from "./secret-mask.js";
import { leftoverPaths, stoppedAttemptBefore, stoppedAttemptSection } from "./stopped-attempt.js";
import { notifySignOff } from "./sign-off-status.js";
import { verifyRecordedOutput } from "./run-outputs.js";
import { CHANGE_PATCH, changePatches, changedRepoFiles, joinPatches, patchFiles, patchStats, touchedFiles } from "./change-files.js";
import { checkInstructionPaths } from "./instruction-firewall.js";
import { pullRequestWatcher } from "./pr-watch.js";
import { fixupTarget, redoOf } from "./fixup.js";
import { worktreeRemovedAt } from "./tidy.js";
import { issueOf, namedIssueFile } from "./issues.js";
import { getOriginRemoteUrl } from "./repo-git.js";
import { SAFE_OWNER_REPO, parseGithubOwnerRepoFromUrl } from "./repo-paths.js";
import { ACTION_ROLES, type SignerAction, highConsequence, holdsHardwareKey, lockSigner, needsOf, requireAuthority, requireHardwareKey, signingGaps } from "./authority.js";
import { teach } from "./refusals.js";
import { type ProbeArtifact, CHECKER_ORDER, CHECKOUT_AUTHORS, CHECKOUT_AUTHORS_WHEN_PICKED, RUNNABLE, checkoutAuthorsFor, activePin, recordProbes, withFake } from "./runtimes.js";
import { exhaustedAgents, usageHoldReason } from "./usage-limits.js";
import { benchedRuntimes, setupView } from "./setup.js";
import { projectDefaultLane, projectRuntimePrefs, resolveWorkspaceMode } from "./workspace-projects.js";
import { currentCredential, ownerOf } from "./tenancy.js";
import { type SigningPolicy, ROUTINE_LANES, governingPolicy, modeFor, policyForProject, policyReleasesNow, policyRef, policySignerValid } from "./signing-policy.js";
import { directPackage, simpleChange, taskText } from "./direct-start.js";
import { PRACTICE_AUTHOR, PRACTICE_CHECKER, PRACTICE_RUNTIME_HOLD, captureProjectId, guardPracticeCapture, isPracticeProject, isPracticeRuntime, practiceOffer } from "./practice.js";
import { checkerModelAdmitted, countedProvider, defaultCheckerModel, verifyCountedAttestation } from "./run-attestation.js";
import { vendorFamilies } from "./vendor-families.js";
import { type SeatFacts, independentCheckHold, readyNotes, unavailablePhrase, whyUnavailable } from "./seat-swaps.js";
import { type Action, type KernelOutcome, type RuntimeIdentity, type Status, decide, digest } from "./kernel.js";
import { passkeysOn } from "./passkeys.js";
import {
  PACKAGE_ATTEMPT_LIMIT,
  STICKY_FAIL_REASON,
  checkBlocked,
  checkWarning,
  currentDeliverable,
  consumeClaimedOverride,
  hasLiveRecheck,
  governingDecisive,
  governingVerification,
  hasStickyFail,
  hasUnconsumedOverride,
  insertRecheckOverride,
  listCheckerAttempts,
  listRecheckOverrides,
  lockNextOverride,
  pinDispatchedDigest,
  preCheckClaimGate,
  recordCheckerAttempt,
} from "./checker-attempts.js";
import { type TestRun, inconclusiveDetail, testsFinding, testsLine, testsOf, testsSentence } from "./work/tests-summary.js";
import {
  type ProjectRuntimePrefs,
  concreteModel,
  identityOf,
  normalizeRunModel,
  parseCaptureRuntimeTags,
  pickChecker,
  pickRuntime,
  resolveRunEffort,
  resolveRunModel,
  runtimeName,
  sharesRuntime,
} from "./work/runtime-selection.js";
import {
  CAPTURE_LIMITS,
  type CaptureRequest,
  bareSkillName,
  captureRequest,
  findingDetail,
  findingPath,
  megabytes,
  pendingIntake,
  reviewedCommitSection,
  safeName,
  validate,
} from "./work/capture-helpers.js";

export {
  CAPTURE_LIMITS,
  type CaptureRequest,
  type TestRun,
  captureRequest,
  inconclusiveDetail,
  normalizeRunModel,
  reviewedCommitSection,
  testsFinding,
  testsOf,
  testsSentence,
};

/* eslint-disable @typescript-eslint/no-explicit-any -- records are validated JSON */

const SYSTEM: Actor = { kind: "system", id: "control-plane" };
const MAX_ROUNDS = 3;

const sha256 = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const now = () => new Date().toISOString();

/**
 * The HTTP status for a kernel denial. Forbidden stays 403; a request that is fine but early or late
 * for the work's state is a conflict (409); a request missing something it must carry is 422.
 */
const KERNEL_STATUS: Readonly<Record<string, 409 | 422>> = {
  "wrong-state": 409,
  "missing-pre-check": 409,
  "reason-required": 422,
};

function kernel(outcome: KernelOutcome, what: string): Status {
  if (!outcome.allowed || outcome.next === null) {
    throw new Refusal(KERNEL_STATUS[outcome.reason] ?? 403, outcome.reason, `${what}: ${teach(outcome.reason).sentence}`);
  }
  return outcome.next;
}

/* ---------- captures and attachments ---------- */

const FENCE = /```attachment name="([^"\n]{1,200})" encoding="base64"\n([A-Za-z0-9+/=\s]+?)\n```/g;

export async function createCapture(db: Db, cfg: WorkConfig, user: string, text: string, source: string, sent?: unknown, checkoutSelection?: unknown) {
  let lane: DataLane | undefined = isLane(sent) ? sent : undefined;
  const limits = CAPTURE_LIMITS;
  const files: { name: string; bytes: Buffer }[] = [];
  const names = new Set<string>();
  const visible = text
    .replace(FENCE, (_m, name: string, b64: string) => {
      const safe = safeName(name);
      if (names.has(safe)) throw new Refusal(400, "invalid", `Duplicate attachment name: ${safe}`);
      if (files.length >= limits.attachments) {
        throw new Refusal(400, "too-many-attachments", `A capture can carry up to ${limits.attachments} files`);
      }
      const bytes = strictBase64(b64.replace(/\s+/g, ""), safe);
      if (bytes.length > limits.attachment_bytes) throw new Refusal(400, "too-large", `${safe} is over ${megabytes(limits.attachment_bytes)}`);
      names.add(safe);
      files.push({ name: safe, bytes });
      return `[attachment: ${safe}]`;
    })
    .trim();
  if (!visible) throw new Refusal(400, "invalid", "Say what needs doing");
  if (visible.length > limits.visible_text) {
    throw new Refusal(400, "too-large", `The text is ${visible.length.toLocaleString("en-US")} characters. A capture holds up to ${limits.visible_text.toLocaleString("en-US")}, not counting attachments`);
  }
  const checkout = checkoutSelection === undefined ? undefined : await bindCheckout(checkoutSelection);
  // A task in a repository that names a GitHub issue carries the issue's words, so the author, which
  // has no network, need not stop to ask for them (issues.ts). Typed tasks only: an import brings its own.
  let text2 = visible;
  if (checkout && !names.has("issue.md") && files.length < limits.attachments) {
    const repo = SAFE_OWNER_REPO.test(checkout.repo)
      ? checkout.repo.replace(/\.git$/i, "").toLowerCase()
      : parseGithubOwnerRepoFromUrl(await getOriginRemoteUrl(checkout.path, checkout.root).catch(() => ""));
    const named = await namedIssueFile({}, visible, repo);
    const said = named ? `${visible}\n\n${named.line}` : visible;
    if (named && said.length <= limits.visible_text && (!named.file || named.file.bytes.length <= limits.attachment_bytes)) {
      text2 = said;
      if (named.file) files.push(named.file);
    }
  }
  const capture = {
    schema_version: "0.1.0",
    id: `C-${randomUUID().slice(0, 8)}`,
    text: text2,
    source,
    ...(checkout ? { checkout } : {}),
    created_at: now(),
    disposition: "pending",
  };
  return command(db, "capture.create", async (c) => {
    // A simple ask may be released in this transaction (startWithoutIntake), so it holds the SCRAM
    // gate first, as every release does: a SCRAM pull then waits for it or is seen by it.
    await enterScramGate(c);
    // The disclosure gate: only a classified capture goes on to intake, and only a person with lane
    // authority classifies. Anyone else's capture waits, unclassified, for someone who can.
    await guardPracticeCapture(c, user, visible, checkout);
    const classified = lane !== undefined && (await hasLaneAuthority(c, user));
    // Never below the lane the named project sets for new cards, read here rather than from the browser.
    if (classified) lane = await atLeastProjectLane(c, user, visible, lane!);
    const body: Json = classified ? { ...capture, lane, classified_by: user, classified_at: capture.created_at } : capture;
    validate(cfg, "Capture.json", body);
    await c.query("insert into captures (id, body, created_at) values ($1, $2, $3)", [capture.id, body, capture.created_at]);
    for (const f of files) {
      await c.query("insert into attachments (capture_id, name, sha256, bytes) values ($1, $2, $3, $4)", [
        capture.id,
        f.name,
        sha256(f.bytes),
        f.bytes,
      ]);
    }
    if (classified) {
      await markObject(c, "capture", capture.id, lane!, `classified at capture by ${user}`);
      if (!(await startWithoutIntake(c, cfg, body, files.map((f) => f.name)))) await queueRun(c, cfg, capture.id, 0, "intake", 1);
    }
    await appendEvent(c, "capture.created", capture.id, { kind: "human", id: user }, {
      attachments: files.map((f) => f.name),
      ...(classified ? { lane } : { unclassified: true }),
    });
    return body;
  });
}

/** The lane, raised to the default lane of the workspace project the capture's header names, if any. */
async function atLeastProjectLane(c: Tx, user: string, text: string, lane: DataLane): Promise<DataLane> {
  const projectId = (captureTags(text) ?? []).find((t) => t.key === "project-id")?.value.trim();
  if (!projectId) return lane;
  const org = await c.query<{ org_id: string }>("select org_id from members where user_name = $1", [user]);
  const orgId = org.rows[0]?.org_id;
  if (!orgId) return lane;
  const floor = await projectDefaultLane(c, orgId, projectId);
  return floor ? mostSensitive([lane, floor]) : lane;
}

/**
 * Classifies a capture's data lane (specification 10.2 "Classify lane"). Needs lane authority. A
 * first classification releases the capture to intake; a later one may only raise the lane, since
 * lowering it is a declassification that needs a signed change request.
 */
export async function classifyCapture(db: Db, cfg: WorkConfig, { userName: user, orgId }: { userName: string; orgId: string }, id: string, chosen: unknown) {
  if (!isLane(chosen)) throw new Refusal(400, "invalid", "Choose a data lane");
  let lane: DataLane = chosen;
  return command(db, "capture.classify", async (c) => {
    if (!(await hasLaneAuthority(c, user))) throw new Refusal(403, "authority-missing", "Classifying a data lane needs lane authority");
    const r = await c.query<{ body: Json }>(
      `select c.body from captures c
         join object_owners o on o.object_kind = 'capture' and o.object_id = c.id and o.org_id = $2
        where c.id = $1 for update of c`, [id, orgId]);
    const cap = r.rows[0]?.body;
    if (!cap) throw new Refusal(404, "not-found", "No such capture");
    // Measured against the effective lane, which a declassification may have lowered.
    const current = await laneOf(c, "capture", id, cap.lane);
    if (current !== undefined && !raises(current, lane))
      throw new Refusal(409, "lowering-needs-change-request", "Lowering a data lane is a declassification; it needs a signed change request");
    // A first classification is never below the capture's project lane either.
    if (cap.lane === undefined) lane = await atLeastProjectLane(c, user, String(cap.text ?? ""), lane);
    const next = { ...cap, lane, classified_by: user, classified_at: now() };
    validate(cfg, "Capture.json", next);
    await c.query("update captures set body = $2 where id = $1", [id, next]);
    await markObject(c, "capture", id, lane, `classified by ${user}`);
    // Only a capture still waiting for its first classification goes on to intake. A capture from
    // before lanes existed has no lane but may already have been through intake: answered, or made
    // into packages. Classifying it records its lane and leaves that work alone.
    if (cap.lane === undefined && pendingIntake(cap) && !(await intakeStarted(c, id))) await queueRun(c, cfg, id, 0, "intake", 1);
    await appendEvent(c, "capture.classified", id, { kind: "human", id: user }, { lane, ...(cap.lane ? { from: cap.lane } : {}) });
    return next;
  });
}


/** Dismisses an owned capture and stops its intake. */
export async function dismissCapture(db: Db, cfg: WorkConfig, { userName: user, orgId }: { userName: string; orgId: string }, id: string) {
  return command(db, "capture.dismiss", async (c) => {
    // Lock order matches the intake claim: the queued or running intake runs first, then the
    // capture. The claim takes the run row and then a share lock on the capture, so taking the
    // capture first here could deadlock against a claim of the same capture.
    const runs = await c.query<RunRow>(
      `select r.* from runs r
         join object_owners o on o.object_kind = 'run' and o.object_id = r.id and o.org_id = $2
        where r.package_id = $1 and r.role = 'intake' and r.status in ('queued', 'running')
        order by r.id
        for update of r`, [id, orgId]);
    const r = await c.query<{ body: Json }>(
      `select c.body from captures c
         join object_owners o on o.object_kind = 'capture' and o.object_id = c.id and o.org_id = $2
        where c.id = $1 for update of c`, [id, orgId]);
    const cap = r.rows[0]?.body;
    if (!cap) throw new Refusal(404, "not-found", "No such capture");
    if (!pendingIntake(cap)) return cap;
    const next = { ...cap, disposition: "answered", answer: `Dismissed by ${user}.` };
    validate(cfg, "Capture.json", next);
    await c.query("update captures set body = $2 where id = $1", [id, next]);
    for (const run of runs.rows) {
      if (run.status === "queued") await stopQueuedRun(c, cfg, run, `Stopped because the capture was dismissed by ${user}.`);
      else await requestRunningStop(c, cfg, user, run);
    }
    await appendEvent(c, "capture.dismissed", id, { kind: "human", id: user }, { previous_disposition: cap.disposition ?? "pending" });
    return next;
  });
}

/** Whether a person (not the signing policy) released this revision: they confirmed the plan it carries. */
export async function releasedByPerson(c: Tx, packageId: string, revision: number): Promise<boolean> {
  const r = await c.query(
    "select 1 from decisions where package_id = $1 and package_revision = $2 and kind = 'release' and body->'actor'->>'kind' = 'human' limit 1",
    [packageId, revision],
  );
  return r.rows.length > 0;
}

/** Whether a capture has ever had an intake run or produced a package. */
async function intakeStarted(c: Tx, captureId: string): Promise<boolean> {
  const r = await c.query(
    "select 1 from runs where package_id = $1 and role = 'intake' union all select 1 from packages where capture_id = $1 limit 1", [captureId]);
  return Boolean(r.rowCount);
}

/**
 * The objects whose content a package run's job carries besides the package itself: for a legacy
 * job, its capture (text and attachments) and the outputs of the packages it depends on; for a
 * prepared job, the captures, attachments and packages its release manifest pinned.
 */
async function transmittedSources(c: Tx, pkg: PackageRow, run: Json): Promise<Ref[]> {
  const out: Ref[] = [];
  if (run.preparation_manifest_digest) {
    const m = await c.query<{ body: Json }>("select body from preparation_release_manifests where digest = $1", [run.preparation_manifest_digest.value]);
    for (const b of m.rows[0]?.body.basis_refs ?? []) {
      const r = basisRef(b, pkg.id);
      if (r) out.push(r);
      else if (CONFIGURED_KINDS.has(String(b.kind))) out.push({ kind: String(b.kind), id: String(b.reference) });
    }
    return out;
  }
  if (pkg.capture_id) out.push({ kind: "capture", id: pkg.capture_id });
  for (const dep of (await dependenciesReady(c, pkg)).deps) out.push({ kind: "package", id: dep });
  return out;
}

/**
 * The lane a package run is dispatched under: the most sensitive of the package's effective lane and
 * the effective lane of every source its job carries, each judged by its own marking. A
 * declassification of the package lowers the package, never the raw content of its sources. A source
 * with no classified lane holds the run.
 */
async function dispatchLane(c: Tx, cfg: WorkConfig, pkg: PackageRow, run: Json): Promise<{ lane?: DataLane; reason: string }> {
  const own = await provenanceLane(c, cfg, { kind: "package", id: pkg.id });
  if (!own.lane) return { reason: own.missing ? unclassifiedReason(own.missing) : laneHoldReason(undefined) };
  const lanes: DataLane[] = [own.lane];
  for (const src of await transmittedSources(c, pkg, run)) {
    const got = await provenanceLane(c, cfg, src);
    if (!got.lane) return { reason: unclassifiedReason(got.missing ?? src) };
    lanes.push(got.lane);
  }
  return { lane: mostSensitive(lanes), reason: "" };
}

const unclassifiedReason = (r: Ref) =>
  `This work carries ${r.kind} ${r.id}, or content derived from it, which has no classified data lane; a person with lane authority must classify it first.`;

/**
 * An object's lane for disclosure, read only. A marked object has its effective lane, kept current by
 * propagation. An object marked before markings existed has no edges to propagate through, so its
 * lane is computed here through its own sources: a package's capture and dependencies, recursively.
 * `missing` names the first source with no classified lane.
 */
async function provenanceLane(c: Tx, cfg: WorkConfig, ref: Ref, seen = new Set<string>()): Promise<{ lane?: DataLane; missing?: Ref }> {
  const key = `${ref.kind}/${ref.id}`;
  if (seen.has(key)) return {};
  seen.add(key);
  // A configured source takes the lane the owner gave it; it has no marking and no sources of its own.
  if (CONFIGURED_KINDS.has(ref.kind)) {
    const lane = configuredLane(cfg.preparationLanes, ref.id);
    return lane ? { lane } : { missing: ref };
  }
  const marking = await currentMarking(c, ref.kind, ref.id);
  if (ref.kind === "capture") {
    if (marking) return { lane: effectiveLane(marking) };
    const lane = (await c.query<{ lane: string }>("select body->>'lane' as lane from captures where id = $1", [ref.id])).rows[0]?.lane;
    return isLane(lane) ? { lane } : { missing: ref };
  }
  // An approved declassification stands while every configured lane in the ancestry is one it saw, at
  // no higher sensitivity. Otherwise the package is judged without it: its own lane and every source.
  let recorded: unknown;
  if (marking?.override) {
    if (configuredStillCovered(await configuredClosure(c, ref.id, cfg.preparationLanes), marking.override.covered_configured))
      return { lane: effectiveLane(marking) };
    recorded = marking.assigned ?? marking.lane;
  } else {
    recorded = marking ? effectiveLane(marking) : (await currentPackage(c, ref.id))?.body.data_lane;
  }
  if (!isLane(recorded)) return { missing: ref };
  // Configured sources are classified in the owner's config, which markings never record, so they are
  // read live: the package's own and, through its package sources, its ancestors'. A marked package's
  // capture and package sources are already in its effective lane, but are still walked for theirs.
  const lanes: DataLane[] = [recorded];
  const sources: Ref[] = [...await storedSources(c, ref.id), ...(await storedConfigured(c, ref.id)).map((r) => ({ kind: r.split(":")[0]!, id: r }))];
  for (const s of sources) {
    const got = await provenanceLane(c, cfg, s, seen);
    if (got.missing) return { missing: got.missing };
    if (got.lane) lanes.push(got.lane);
  }
  return { lane: mostSensitive(lanes) };
}

/** Records once, on the run and in the log, why a run waits; repeated scans add nothing. */
/** Why a queued run is held, as a code, so the Inbox can route it to whoever may resolve it. */
type WaitingCause = "scram" | "lane" | "runtime-pin" | "independent-runtime" | "preparation" | "budget" | "sandbox" | "usage-limit" | "service-outage";

/**
 * Clears a hold whose cause no longer applies, so a stale reason never masks the next one (or
 * routes it to the wrong person). Holds recorded without a cause are left for the next hold to replace.
 */
async function releaseHold(c: Tx, cfg: WorkConfig, row: { id: string; body: Json }, cause: WaitingCause) {
  if (row.body.waiting_cause !== cause) return;
  const body = { ...row.body };
  delete body.waiting_reason;
  delete body.waiting_cause;
  delete body.waiting_key;
  validate(cfg, "Run.json", body);
  await c.query("update runs set body = $2 where id = $1", [row.id, body]);
  row.body = body;
}

/** The last reason each queued run was logged as waiting, so a claim scan says each reason once per run. */
const waitLogged = new Map<string, string>();
const WAIT_LOGGED_MAX = 2000;

/**
 * Says in the server log, once per run and reason, why a queued run is not being handed out. A run
 * can wait without any record (no agent ready, a package that moved on); this is the trace to read
 * when a card sat waiting and nothing said why. Returns whether a line was written.
 */
export function logWhyWaiting(row: { id: string; role: string; package_id?: string; round?: number }, reason: string): boolean {
  if (waitLogged.get(row.id) === reason) return false;
  waitLogged.delete(row.id);
  waitLogged.set(row.id, reason);
  if (waitLogged.size > WAIT_LOGGED_MAX) waitLogged.delete(waitLogged.keys().next().value as string);
  console.warn(`[control-rod] claim: queued ${row.role} run ${row.id}${row.package_id ? ` for ${row.package_id}` : ""}${row.round ? ` round ${row.round}` : ""} is not being handed out: ${reason}`);
  return true;
}

/** Records why a queued run is held; `key` names what it waits on when one decision resolves it for many runs. */
async function holdRun(c: Tx, cfg: WorkConfig, row: { id: string; role: string; body: Json }, subject: string, reason: string, cause: WaitingCause, key?: string) {
  if (row.body.waiting_reason === reason && row.body.waiting_cause === cause && row.body.waiting_key === key) return;
  logWhyWaiting({ id: row.id, role: row.role, package_id: subject }, `${cause}: ${reason}`);
  const held = { ...row.body, waiting_reason: reason, waiting_cause: cause };
  if (key) held.waiting_key = key;
  else delete held.waiting_key;
  validate(cfg, "Run.json", held);
  const res = await c.query("update runs set body = $2 where id = $1 and status = 'queued'", [row.id, held]);
  if (res.rowCount) await appendEvent(c, "run.waiting", row.id, SYSTEM, { package: subject, role: row.role, reason });
}

/* ---------- packages ---------- */

export async function currentPackage(q: Db | Tx, id: string, lock = false): Promise<PackageRow | null> {
  const r = await q.query<PackageRow>(
    `select * from packages where id = $1 order by revision desc limit 1${lock ? " for update" : ""}`,
    [id],
  );
  return r.rows[0] ?? null;
}

/** The latest revision of every package the organization owns; another organization's work is not listed. */
export async function listPackages(db: Db, orgId: string): Promise<Json[]> {
  const r = await db.query<{ body: Json; status: string }>(
    `select distinct on (p.id) p.body, p.status from packages p
       join object_owners o on o.object_kind = 'package' and o.object_id = p.id and o.org_id = $1
      order by p.id, p.revision desc`,
    [orgId],
  );
  return r.rows.map((x) => ({ ...x.body, status: x.status }));
}

export async function latestAuthorRun(q: Db | Tx, id: string, rev: number) {
  const r = await q.query<{ id: string; round: number; status: string; body: Json }>(
    `select id, round, status, body from runs where package_id = $1 and package_revision = $2 and role = 'author'
     order by round desc, created_at desc limit 1`,
    [id, rev],
  );
  return r.rows[0] ?? null;
}

async function outputsOf(q: Db | Tx, runId: string) {
  const r = await q.query<{ name: string; sha256: string; bytes: Buffer }>(
    "select name, sha256, bytes from outputs where run_id = $1 order by name",
    [runId],
  );
  return r.rows;
}

/** Output names and digests only: what a decision subject covers, without loading the files. */
async function outputDigestsOf(q: Db | Tx, runId: string) {
  const r = await q.query<{ name: string; sha256: string }>("select name, sha256 from outputs where run_id = $1 order by name", [runId]);
  return r.rows;
}

async function latestVerification(q: Db | Tx, id: string, rev: number, round?: number) {
  const r = await q.query<{ body: Json; round: number; created_at: Date }>(
    `select body, round, created_at from verifications where package_id = $1 and package_revision = $2
     ${round !== undefined ? "and round = $3" : ""} order by round desc, created_at desc limit 1`,
    round !== undefined ? [id, rev, round] : [id, rev],
  );
  return r.rows[0] ?? null;
}


export { CHANGE_PATCH, changePatches, patchFiles } from "./change-files.js";

/**
 * For a card on a repository checkout, the pull request is built from the bound commit plus the
 * author's one patch and nothing else (publishAccepted). The checker is told so, with the files the
 * patch touches, so a criterion like "no other files change" can be judged from the patch instead of
 * coming back inconclusive.
 */
async function wholeChangeSection(c: Tx, captureId: string | null | undefined, delivered: { name: string; bytes: Buffer }[]): Promise<string | null> {
  const picked = changePatches(delivered, (o) => patchFiles(o.bytes.toString("utf8")));
  if (!("use" in picked) || picked.use.length === 0 || !captureId) return null;
  const patches = picked.use;
  const cap = await c.query<{ checkout: boolean }>("select (body ? 'checkout') as checkout from captures where id = $1", [captureId]);
  if (!cap.rows[0]?.checkout) return null;
  const files = [...new Set(patches.flatMap((p) => patchFiles(p.bytes.toString("utf8"))))];
  const list = files.length ? files.map(scopePathItem).join("\n") : "- (no files)";
  const named = patches.map((p) => `inputs/deliverables/${p.name}`).join(" and ");
  return `## The whole change\n\nControl Rod opens the pull request from the checked-out commit plus ${named} and nothing else, so ${patches.length > 1 ? "those patches are" : "that patch is"} the complete change to the repository. Every file and line it does not touch stays exactly as it is. It touches:\n\n${list}\n\nJudge any criterion about other files or lines staying unchanged from this: it is met when the patch touches nothing beyond what the card asked for.\n`;
}


async function succeededAuthorRun(q: Db | Tx, id: string, rev: number, round: number) {
  const r = await q.query<{ id: string }>(
    "select id from runs where package_id = $1 and package_revision = $2 and role = 'author' and round = $3 and status = 'succeeded' order by created_at desc, id desc limit 1",
    [id, rev, round],
  );
  return r.rows[0] ?? null;
}

/**
 * Scope drift for an author round: files it changed, against the round before, that the previous
 * check's findings did not name. Null for a first round, or when no finding named a scope.
 */
async function scopeDrift(q: Db | Tx, id: string, rev: number, round: number, authorRunId?: string) {
  if (round < 2) return null;
  const prevVer = await latestVerification(q, id, rev, round - 1);
  const scope = fixScope(splitFindings(prevVer?.body.findings ?? []).must);
  if (!scope.length) return null;
  const prev = await succeededAuthorRun(q, id, rev, round - 1);
  const cur = authorRunId ? { id: authorRunId } : await succeededAuthorRun(q, id, rev, round);
  if (!prev || !cur) return null;
  // Compare what each round changed in the repository: per file of the patch on a checkout card,
  // otherwise by output name (change-files.ts).
  const outside = outsideScope(changedRepoFiles(await outputsOf(q, prev.id), await outputsOf(q, cur.id)), scope);
  return { round, scope_paths: scope, outside };
}

/** What a person reviews before deciding: the revision, its current output and its pre-check. */
/**
 * The agent instruction files, hooks, MCP configs and CI workflows a run's change touches (the
 * instruction firewall, CR-MEM-01). Accepting such a change hands the next agents new standing rules,
 * so a person accepts it: the signing policy never does, and the binding sentence names the files.
 */
export async function instructionFilesOf(q: Db | Tx, runId: string | undefined): Promise<string[]> {
  if (!runId) return [];
  const rows = (await q.query<{ name: string; bytes: Buffer | null }>(
    "select name, case when name ~* '\\.(patch|diff)$' then bytes end as bytes from outputs where run_id = $1 order by name",
    [runId],
  )).rows;
  return [...new Set(checkInstructionPaths(touchedFiles(rows)).holdings.map((h) => h.normalizedPath))];
}

export async function subjectOf(q: Db | Tx, pkg: PackageRow) {
  const author = await latestAuthorRun(q, pkg.id, pkg.revision);
  const outs = author && author.status === "succeeded" ? await outputDigestsOf(q, author.id) : [];
  // The deliverable on record is the latest author run that finished. A newer author that is still
  // queued does not hide a fail or a pass already recorded for that digest, and a later inconclusive
  // attempt does not replace either one.
  const basis = author?.status === "succeeded"
    ? author
    : (await q.query<{ id: string }>(
        `select id from runs where package_id = $1 and package_revision = $2 and role = 'author' and status = 'succeeded'
          order by round desc, created_at desc limit 1`,
        [pkg.id, pkg.revision],
      )).rows[0];
  const basisOuts = basis && basis.id !== author?.id ? await outputDigestsOf(q, basis.id) : outs;
  // The verification handed to decide. A pass counts only for this revision, so a return with new
  // acceptance criteria and the same files does not reuse the old pass. A fail stays. A later
  // inconclusive attempt does not replace either one, including a fail that exists only as a
  // verification written before attempts were recorded.
  const deliverable = basis ? digest(basisOuts.map((o) => ({ name: o.name, sha256: o.sha256 }))) : null;
  const decisive = deliverable ? await governingDecisive(q, pkg.id, pkg.revision, deliverable) : null;
  // A pass or fail recorded on another revision is not this revision's pre-check. Criterion results
  // belong to the verification that produced them, so an earlier record must not be substituted.
  const governed = decisive?.revision === pkg.revision && deliverable
    ? await governingVerification(q, pkg.id, pkg.revision, deliverable)
    : null;
  const latest = !decisive && author ? await latestVerification(q, pkg.id, pkg.revision, author.round) : null;
  const ver = governed ? { body: governed } : latest;
  const preparation = await preparationForSubject(q,pkg);
  const integrity=preparation && author?.status==="succeeded"?await authorOutputIntegrity(q,author.id):null;
  const subject = {
    ...(preparation ? {preparation:preparation.subject} : {}),
    package: { ...pkg.body, status: pkg.status },
    outputs: integrity?integrity.observed:outs.map((o) => ({ name: o.name, sha256: o.sha256 })),
    pre_check: ver?.body ?? null,
  };
  const criterionResults=preparation?await currentCriterionResults(q,pkg,ver?.body??null):null;
  if(criterionResults) Object.assign(subject,{criterion_results_digest:{algorithm:"sha256",value:criterionResults.digest},criterion_evidence_digest:{algorithm:"sha256",value:digest(criterionResults.evidence_subject)}});
  return { subject, preparation, integrity, criterionResults, digest: digest(subject), author, outputs: outs, verification: ver?.body ?? null };
}

export async function packageView(db: Db, id: string, cfg?: WorkConfig) {
  const pkg = await currentPackage(db, id);
  if (!pkg) throw new Refusal(404, "not-found", "No such package");
  const s = await subjectOf(db, pkg);
  // Named in the accept sentence: a person accepts these knowing the next agents will follow them.
  const instructionFiles = pkg.status === "in-verification" && s.author?.status === "succeeded" ? await instructionFilesOf(db, s.author.id) : [];
  const runs = await db.query<{ body: Json; status: string }>(
    "select body, status from runs where package_id = $1 and package_revision = $2 order by created_at",
    [id, pkg.revision],
  );
  const decisions = await db.query<{ body: Json }>(
    "select body from decisions where package_id = $1 order by created_at",
    [id],
  );
  const blocked = await checkBlocked(db, id, pkg.revision);
  const current = await currentDeliverable(db, id, pkg.revision);
  const warning = current ? await checkWarning(db, id, current.digest) : null;
  const lane = await liveLane(db, id, pkg.body.data_lane, cfg);
  const drift =
    s.author && s.author.status === "succeeded" ? await scopeDrift(db, id, pkg.revision, Number(s.author.round), s.author.id) : null;
  return {
    ...(pkg.status === "draft" ? { draft_etag: draftEtag(pkg.body) } : {}),
    ...(lane ? { effective_lane: lane } : {}),
    package: { ...pkg.body, status: pkg.status },
    runs: runs.rows.map((r) => ({ ...r.body, status: r.status })),
    outputs: s.outputs.map((o) => ({ path: o.name, digest: { algorithm: "sha256", value: o.sha256 } })),
    ...(s.verification ? { pre_check: s.verification } : {}),
    checker_attempts: await listCheckerAttempts(db, id, { limit: PACKAGE_ATTEMPT_LIMIT }),
    recheck_overrides: await listRecheckOverrides(db, id),
    ...(blocked ? { check_blocked: blocked } : {}),
    ...(warning ? { check_warning: warning } : {}),
    ...(drift?.outside.length ? { scope_drift: drift } : {}),
    decisions: decisions.rows.map((d) => d.body),
    ...(await openQuestionOf(db, pkg, runs.rows.at(-1)?.body?.id)),
    ...(await policyAnswerOf(db, pkg.id, pkg.revision)),
    ...(await checkerSwitchOf(db, runs.rows.filter((r) => r.body?.role === "pre-check").at(-1)?.body?.id)),
    ...(await authorSwitchOf(db, runs.rows.filter((r) => r.body?.role === "author").at(-1)?.body?.id)),
    ...(await pullRequestOf(db, id, pkg.revision)),
    ...(await worktreeRemovedOf(db, id)),
    subject_digest: { algorithm: "sha256", value: s.digest },
    // What a signature on this revision binds, in words; for statuses with a gate decision.
    ...(pkg.status === "draft" || pkg.status === "in-verification"
      ? { binds: bindingSentence(pkg.status === "draft" ? "release" : "accept", { ...pkg.body, id: pkg.id }, pkg.revision, s.outputs.length, s.verification, s.digest,
        { preparation: Boolean(s.preparation), criterionResults: Boolean(s.criterionResults), instructionFiles }) }
      : {}),
    ...(s.criterionResults?{criterion_results_integrity:s.criterionResults.evidence_valid?"intact":"changed",criterion_results:s.criterionResults.body,criterion_results_run_id:s.criterionResults.run_id}:{}),
    ...(s.preparation?{preparation_verification_complete:Boolean(s.integrity?.intact && criterionResultFlags(s.preparation.snapshot,s.criterionResults?.evidence_valid?s.criterionResults.body:null).required_checks_complete),preparation_results_pass:Boolean(s.integrity?.intact && criterionResultFlags(s.preparation.snapshot,s.criterionResults?.evidence_valid?s.criterionResults.body:null).results_pass)}:{}),
    ...(s.integrity?{deliverable_integrity:s.integrity.intact?"intact":"changed"}:{}),
    preparation_enrolled: Boolean(s.preparation),
    preparation_release_ready: Boolean(cfg?.preparedRelease && s.preparation?.manifest && s.preparation.blockers.length===0),
  };
}

/** A package's effective lane, which every view and download shows (specification 11.3 M-3). */
export async function packageLane(db: Db, id: string, cfg?: WorkConfig): Promise<DataLane | undefined> {
  const pkg = await currentPackage(db, id);
  return pkg ? liveLane(db, id, pkg.body.data_lane, cfg) : undefined;
}

/**
 * The lane a view or download shows, judged as runtime admission judges it: configured sources are
 * classified in the owner's config, which markings never record, so a raise there shows at once. A
 * source with no classified lane leaves the recorded lane, since admission holds that work anyway.
 */
async function liveLane(db: Db, id: string, stored: unknown, cfg?: WorkConfig): Promise<DataLane | undefined> {
  const recorded = await laneOf(db, "package", id, stored);
  if (!cfg) return recorded;
  const live = await readTx(db, (c) => provenanceLane(c, cfg, { kind: "package", id }));
  if (!live.lane) return recorded;
  return recorded ? mostSensitive([recorded, live.lane]) : live.lane;
}

export async function packageOutput(db: Db, id: string, name: string) {
  const pkg = await currentPackage(db, id);
  if (!pkg) throw new Refusal(404, "not-found", "No such package");
  const author = await latestAuthorRun(db, id, pkg.revision);
  if (!author || author.status !== "succeeded" || author.body?.scram_id) {
    throw new Refusal(404, "not-found", "No output yet");
  }
  const r = await db.query<{ bytes: Buffer; sha256: string }>("select bytes, sha256 from outputs where run_id = $1 and name = $2", [
    author.id,
    name,
  ]);
  const row = r.rows[0];
  if (!row) throw new Refusal(404, "not-found", "No such output");
  await verifyRecordedOutput(db, { packageId: id, revision: pkg.revision, runId: author.id, path: name }, row);
  return row.bytes;
}

/** Edits a draft. Identity, revision and status are the server's, never the client's. */

/**
 * Edits a draft by compare and swap: the caller sends the ETag of the draft it edited, and the edit
 * applies only if the draft is still exactly that. The check runs under the package's row lock, so
 * of two concurrent edits from the same draft exactly one lands.
 */
export async function updateDraft(db: Db, cfg: WorkConfig, user: string, id: string, body: Json, ifMatch: string | undefined) {
  return command(db, "draft.edit", async (c) => {
    const pkg = await currentPackage(c, id, true);
    if (!pkg) throw new Refusal(404, "not-found", "No such package");
    if (pkg.status !== "draft") throw new Refusal(409, "wrong-state", "Only a draft can be edited");
    if ((await c.query("select 1 from preparation_heads where package_id=$1", [id])).rowCount) throw new Refusal(409,"preparation-edit-required","Use preparation editing to keep the controlled contract and criteria together");
    if (ifMatch === undefined) throw new Refusal(428, "precondition-required", "Send the draft's ETag in If-Match");
    if (ifMatch !== draftEtag(pkg.body)) throw new Refusal(409, "stale", "This draft changed since you opened it. Reload and review it before saving.");
    const next = { ...body, id: pkg.id, revision: pkg.revision, status: "draft", schema_version: "0.1.0" };
    next.agent_assignment = pkg.body.agent_assignment;
    next.verification = pkg.body.verification;
    // What decides how a card is signed is not the draft's to change: the project it is filed under
    // (whose signing policy governs it) and a Safety or Material grade. A Nuclear-grade request is
    // read from the capture itself, which no edit changes.
    for (const key of ["project"] as const) {
      if (pkg.body[key] === undefined) delete next[key];
      else next[key] = pkg.body[key];
    }
    if (highConsequence(needsOf(pkg.body)) && !highConsequence(needsOf(next))) {
      throw new Refusal(409, "lowering-needs-change-request", `This package is ${String(pkg.body.grade)} grade; lowering its grade needs a new request, not an edit`);
    }
    validate(cfg, "WorkPackage.json", next);
    await checkDependsOn(c, id, next);
    // A draft's lane may be raised by editing it; lowering below the effective lane is a declassification.
    const effective = await laneOf(c, "package", id, pkg.body.data_lane);
    // Only a lane the person changed can lower anything. A lane its inputs raised above the draft's
    // own stays effective through the marking, so an edit that leaves the lane alone is not a lowering,
    // and neither is a raise of the draft's own lane that stays below what it inherits.
    const changed = next.data_lane !== pkg.body.data_lane;
    if (effective && changed && !covers(next.data_lane, effective) && !covers(next.data_lane, pkg.body.data_lane))
      throw new Refusal(409, "lowering-needs-change-request", `This package is ${effective}; lowering its lane needs a signed change request`);
    await c.query("update packages set body = $3, updated_at = now() where id = $1 and revision = $2", [id, pkg.revision, next])
      .catch((e) => { throw dependencyRefusal(e); });
    // Only a lane the person actually changed is a raise; an untouched lane keeps any declassification.
    const lane = changed ? next.data_lane : (effective ?? next.data_lane);
    await markObject(c, "package", id, lane, `draft edited by ${user}`, await packageInputs(c, next), { explicit: changed });
    // A person's change of the card's workflow is its own choice, which wins over a saved workflow spec.
    const workflowChanged = (next.workflow ?? null) !== (pkg.body.workflow ?? null);
    await appendEvent(c, "package.edited", id, { kind: "human", id: user }, { revision: pkg.revision, ...(workflowChanged ? { workflow_chosen: next.workflow ?? null } : {}) });
    return { body: next, etag: draftEtag(next) };
  });
}

/* ---------- runs ---------- */

async function queueRun(c: Tx, cfg: WorkConfig, packageId: string, revision: number, role: string, round: number, requeueOf?: string, demand = false): Promise<Json | null> {
  // A fail sticks to the deliverable. Queue refuses a check with no unused override. The override
  // is spent when the check is claimed, so stopping the run before it starts does not burn it.
  // Claim and completion check again: a fail recorded after this queue still stops the run.
  let queuedDigest: string | null = null;
  if (role === "pre-check") {
    const current = await currentDeliverable(c, packageId, revision);
    queuedDigest = current?.digest ?? null;
    if (current && (await hasStickyFail(c, packageId, revision, current.digest))) {
      const override = await lockNextOverride(c, packageId, revision, current.digest);
      if (!override) {
        if (demand) throw new Refusal(409, "sticky-fail", STICKY_FAIL_REASON);
        await appendEvent(c, "package.check-refused", packageId, SYSTEM, {
          revision,
          code: "sticky-fail",
          reason: STICKY_FAIL_REASON,
          deliverable_digest: current.digest,
        });
        return null;
      }
    }
  }
  const manifest=(await c.query<{digest:string}>("select digest from preparation_release_manifests where package_id=$1 and package_revision=$2",[packageId,revision])).rows[0];
  // Only author runs inherit explicit checkout authority. Capture text is untrusted context.
  let checkout = role === "author" ? (await c.query<{ checkout: Json | null }>(
    "select c.body->'checkout' as checkout from captures c join packages p on p.capture_id=c.id where p.id=$1 and p.revision=$2",
    [packageId, revision],
  )).rows[0]?.checkout : undefined;
  // A later author round starts from where the last successful one left the checkout: the daemon
  // accepts a descendant commit at the end of a run but requires an exact match at launch, so the
  // binding's head advances to that run's recorded checkout_final.head (same branch and identity).
  // A run that finished but landed stopped, because a note overtook it (applyCompletion), counts too:
  // its final checkout passed the same checks. Any other stopped run's does not, since the daemon may
  // have found history rewritten there; the launch check then stops the next run for a person.
  if (checkout && role === "author") {
    const prior = (await c.query<{ body: Json }>(
      `select body from runs where package_id = $1 and role = 'author'
         and (status = 'succeeded' or (status = 'stopped' and exists (select 1 from events
           where events.body->>'type' = 'run.stopped' and events.body->>'subject' = runs.id and events.body->'data'->>'reported' = 'succeeded')))
         and body->'trace'->'checkout_final'->>'head' is not null order by created_at desc, id desc limit 1`,
      [packageId],
    )).rows[0]?.body;
    const final = prior?.trace?.checkout_final;
    const was = prior?.checkout;
    if (final && was && final.branch === checkout.branch && was.path === checkout.path && was.git_dir === checkout.git_dir && was.common_dir === checkout.common_dir && was.repo === checkout.repo) {
      checkout = { ...checkout, head: final.head };
    }
  }
  // The generation fence: each attempt at this revision, role and round is numbered.
  const attempts = await c.query<{ n: number }>(
    "select count(*)::int as n from runs where package_id = $1 and package_revision = $2 and role = $3 and round = $4",
    [packageId, revision, role, round]);
  const run: Json = {
    ...(manifest?{preparation_manifest_digest:{algorithm:"sha256",value:manifest.digest}}:{}),
    schema_version: "0.1.0",
    id: `R-${randomUUID().slice(0, 8)}`,
    package_id: packageId,
    package_revision: revision,
    role,
    agent_baseline: "unassigned",
    runtime: { kind: "local", provider: "any", model: "any" },
    ...(checkout ? { checkout } : {}),
    round,
    status: "queued",
    queued_at: now(),
    generation: (attempts.rows[0]?.n ?? 0) + 1,
    ...(requeueOf ? { requeue_of: requeueOf } : {}),
  };
  validate(cfg, "Run.json", run);
  const ins = await c.query(
    `insert into runs (id, package_id, package_revision, role, round, status, body) values ($1, $2, $3, $4, $5, 'queued', $6)
     on conflict (package_id, package_revision, role, round) where status in ('queued', 'running') do nothing`,
    [run.id, packageId, revision, role, round, run],
  );
  if (ins.rowCount === 0) {
    if (demand && role === "pre-check") {
      throw new Refusal(409, "check-active", "A check of this package is already queued or running.");
    }
    // A live run for this assignment already exists: hand that one back, never a second.
    const live = await c.query<{ body: Json; status: string }>(
      "select body, status from runs where package_id = $1 and package_revision = $2 and role = $3 and round = $4 and status in ('queued', 'running')",
      [packageId, revision, role, round],
    );
    const existing = live.rows[0];
    if (!existing) throw new Error("live run vanished");
    return { ...existing.body, status: existing.status };
  }
  if (queuedDigest) await c.query("insert into checker_queued_digests (run_id, deliverable_digest) values ($1, $2)", [run.id, queuedDigest]);
  await appendEvent(c, "run.queued", run.id, SYSTEM, { package: packageId, role, round });
  if (cfg.signOff && (role === "author" || role === "pre-check")) {
    const signOff = cfg.signOff;
    const reason = role === "author" ? "in-work" : "pre-check";
    afterCommit(c, () => signOff(packageId, revision, reason, checkout && typeof checkout === "object" && "head" in checkout && typeof checkout.head === "string" ? checkout.head : ""));
  }
  return run;
}

/** Stops one queued run and, for a pre-check, records the attempt. A run already claimed is left alone. */
async function stopQueuedRun(c: Tx, cfg: WorkConfig, row: { id: string; package_id: string; package_revision: number; role: string; round: number; body: Json }, error: string) {
  const body = { ...row.body, status: "stopped", finished_at: now(), error };
  let updated;
  if (row.body?.schema_version === "0.1.0") {
    validate(cfg, "Run.json", body);
    updated = await c.query("update runs set status = 'stopped', body = $2 where id = $1 and status = 'queued'", [row.id, body]);
  } else {
    updated = await c.query("update runs set status = 'stopped' where id = $1 and status = 'queued'", [row.id]);
  }
  if ((updated.rowCount ?? 0) === 0) return;
  await appendEvent(c, "run.stopped", row.id, SYSTEM, { package: row.package_id, role: row.role, round: row.round });
  await recordCheckerAttempt(c, cfg.ajv, { ...row, status: "stopped", body });
}

type RunLike = { id: string; package_id: string; package_revision: number; role: string; round: number; body: Json };

/** Fails a queued run before it starts, with the reason on the run (the board shows it). */
async function failQueuedRun(c: Tx, cfg: WorkConfig, row: RunLike, error: string) {
  const body = { ...row.body, status: "failed", finished_at: now(), label: "Not started", error };
  delete body.waiting_reason;
  delete body.waiting_cause;
  delete body.waiting_key;
  validate(cfg, "Run.json", body);
  const updated = await c.query("update runs set status = 'failed', body = $2 where id = $1 and status = 'queued'", [row.id, body]);
  if ((updated.rowCount ?? 0) === 0) return;
  row.body = body;
  await appendEvent(c, "run.failed", row.id, SYSTEM, { package: row.package_id, role: row.role, round: row.round, error });
  await recordCheckerAttempt(c, cfg.ajv, { ...row, status: "failed", body });
}

async function stopQueuedRuns(c: Tx, cfg: WorkConfig, packageId: string, revision: number | undefined, error: string) {
  const rows = await c.query<{ id: string; package_id: string; package_revision: number; role: string; round: number; body: Json }>(
    revision === undefined
      ? "select id, package_id, package_revision, role, round, body from runs where package_id = $1 and status = 'queued'"
      : "select id, package_id, package_revision, role, round, body from runs where package_id = $1 and package_revision = $2 and status = 'queued'",
    revision === undefined ? [packageId] : [packageId, revision],
  );
  for (const row of rows.rows) await stopQueuedRun(c, cfg, row, error);
}


function runtimeRef(name: string, model?: string) {
  if (name === "fake") return { kind: "local", provider: "fake", model: "fake" };
  // A practice runtime is a fixed routine in the daemon: no model, so it names itself.
  if (isPracticeRuntime(name)) return { kind: "local", provider: name, model: name };
  return { kind: "subscription", provider: name, model: concreteModel(model) ?? "default" };
}

/**
 * Whether a package revision may start: every package it depends on is accepted. Dependencies come
 * from `package_dependencies` (explicit `depends_on`, or classified from design inputs for packages
 * that predate it); citations never gate. A missing target keeps the package waiting.
 */
async function dependenciesReady(c: Tx, pkg: { id: string; revision: number }): Promise<{ ready: boolean; deps: string[] }> {
  const r = await c.query<{ depends_on: string; status: string | null }>(
    `select d.depends_on, (select p.status from packages p where p.id = d.depends_on order by p.revision desc limit 1) as status
       from package_dependencies d where d.package_id = $1 and d.package_revision = $2 order by d.depends_on`,
    [pkg.id, pkg.revision]);
  const deps = r.rows.map((x) => x.depends_on);
  return { ready: r.rows.every((x) => x.status === "accepted"), deps };
}

/** Refuses a `depends_on` that names this package itself or a package that does not exist. */
async function checkDependsOn(c: Tx, id: string, body: Json): Promise<void> {
  for (const d of body.depends_on ?? []) {
    const target = String(d?.package_id ?? "");
    if (target === id) throw new Refusal(400, "invalid-dependency", "A package cannot depend on itself");
    if (!(await c.query("select 1 from packages where id = $1 limit 1", [target])).rowCount)
      throw new Refusal(400, "unknown-dependency", `This package depends on ${target}, which does not exist`);
  }
}

/**
 * The objects a package is derived from, for its marking: its capture, its dependencies and the
 * design inputs that name another package. A citation of an ordinary document is not an object here.
 */
async function packageInputs(c: Tx, body: Json, captureId?: string | null): Promise<Ref[]> {
  const refs: Ref[] = captureId ? [{ kind: "capture", id: captureId }] : [];
  for (const d of body.depends_on ?? []) refs.push({ kind: "package", id: String(d.package_id) });
  for (const d of body.design_inputs ?? []) {
    if (typeof d.doc !== "string" || d.doc.startsWith("attachment:") || d.doc === body.id) continue;
    if ((await c.query("select 1 from packages where id = $1 limit 1", [d.doc])).rowCount) refs.push({ kind: "package", id: d.doc });
  }
  return refs;
}

/** A dependency cycle or unknown target the database refused, as a clear answer. */
function dependencyRefusal(error: unknown): unknown {
  const code = (error as { code?: string }).code;
  if (code === "23503" || code === "23514") return new Refusal(400, "invalid-dependency", (error as Error).message);
  return error;
}

/**
 * Finds a role brief by name. General roles win; a job's own intake.md is read only as job
 * guidance, never as the role named "intake". Returns the brief and the pack it came from.
 */
export function findRoleIn(cfg: WorkConfig, name: string): { text: string; packDir: string } | null {
  const safe = name.replace(/[^a-z0-9.-]/gi, "");
  const general = join(cfg.root, "packs", "general", "roles", `${safe}.md`);
  if (existsSync(general)) return { text: readFileSync(general, "utf8"), packDir: join(cfg.root, "packs", "general") };
  const stack = [join(cfg.root, "packs")];
  while (stack.length) {
    const dir = stack.pop() as string;
    if (!existsSync(dir)) continue;
    for (const entry of readdirSync(dir).sort()) {
      const p = join(dir, entry);
      if (statSync(p).isDirectory()) stack.push(p);
      else if (entry === `${safe}.md` && entry !== "intake.md" && dir.endsWith("roles")) {
        return { text: readFileSync(p, "utf8"), packDir: dirname(dir) };
      }
    }
  }
  return null;
}

function findRole(cfg: WorkConfig, name: string): string | null {
  return findRoleIn(cfg, name)?.text ?? null;
}

/** Pack support files an agent may be told to read, served as inputs/pack/<relative path>. */
const PACK_DIRS = ["templates", "typicals", "examples"];
const PACK_FILE_MAX = 256 * 1024;
const PACK_TOTAL_MAX = 2 * 1024 * 1024;

export function packFiles(packDir: string): Input[] {
  const out: Input[] = [];
  let total = 0;
  for (const sub of PACK_DIRS) {
    const stack = [join(packDir, sub)];
    const found: string[] = [];
    while (stack.length) {
      const dir = stack.pop() as string;
      if (!existsSync(dir) || !lstatSync(dir).isDirectory()) continue;
      for (const entry of readdirSync(dir)) {
        const p = join(dir, entry);
        const st = lstatSync(p);
        if (st.isDirectory()) stack.push(p);
        else if (st.isFile() && st.size <= PACK_FILE_MAX) found.push(p);
      }
    }
    for (const p of found.sort()) {
      const bytes = readFileSync(p);
      if (total + bytes.length > PACK_TOTAL_MAX) return out;
      total += bytes.length;
      out.push(file(`pack/${relative(packDir, p).split(sep).join("/")}`, bytes));
    }
  }
  return out;
}

/** Pre-check brief: the role's own, then its family's (pump-sizing to pump), then the general one. */
export function preCheckRole(cfg: WorkConfig, role: string): string {
  const family = role.split("-")[0] ?? role;
  return findRole(cfg, `${role}-pre-check`) ?? findRole(cfg, `${family}-pre-check`) ?? findRole(cfg, "pre-check") ?? "";
}

export function jobIntakeGuides(cfg: WorkConfig): string[] {
  const out: string[] = [];
  const base = join(cfg.root, "packs");
  for (const mode of existsSync(base) ? readdirSync(base) : []) {
    const modeDir = join(base, mode);
    if (!statSync(modeDir).isDirectory()) continue;
    for (const job of readdirSync(modeDir)) {
      const p = join(modeDir, job, "roles", "intake.md");
      if (existsSync(p)) out.push(`## Job guidance: ${mode}/${job}\n\n${readFileSync(p, "utf8")}`);
    }
  }
  return out;
}


type Input = { name: string; content_base64: string };
const file = (name: string, content: string | Buffer): Input => ({
  name,
  content_base64: Buffer.from(content).toString("base64"),
});

async function attachmentsFor(c: Tx, captureId: string | null): Promise<Input[]> {
  if (!captureId) return [];
  const r = await c.query<{ name: string; bytes: Buffer }>("select name, bytes from attachments where capture_id = $1", [captureId]);
  return r.rows.map((a) => file(`attachments/${a.name}`, a.bytes));
}

/** Test runtime only: scripted agents for end-to-end tests, honored only for the fake runtime. */
function fakeScript(run: Json, runtime: string): Input[] {
  const dir = process.env.CONTROLROD_FAKE_SCRIPTS;
  if (runtime !== "fake" || !dir) return [];
  const p = join(dir, `${run.role}.sh`);
  return existsSync(p) ? [file("FAKE.sh", readFileSync(p))] : [];
}

const withoutNetwork = (tools: string) =>
  tools
    .split("\n")
    .filter((l) => !/^\s*network\s*:/i.test(l))
    .join("\n");

const INTAKE_TOOLS = "Read\nWrite\nGlob\nGrep\nWebSearch\nWebFetch\n";
const DEFAULT_TOOLS = "Read\nWrite\nEdit\nGlob\nGrep\nWebSearch\nWebFetch\nBash(python3:*)\n";

/**
 * What a run's role asks for in its tools file: intake's fixed list, or the package role's file
 * (a pre-check never asks for network: it works from the deliverables alone).
 */
export function roleToolText(cfg: WorkConfig, run: Json, pkgBody: Json | undefined): string {
  if (run.role === "intake") return INTAKE_TOOLS;
  const role: string = pkgBody?.agent_assignment?.[0]?.role ?? "general-author";
  const tools = findRole(cfg, `${role}.tools`) ?? DEFAULT_TOOLS;
  return run.role === "pre-check" ? withoutNetwork(tools) : tools;
}

// preparedCheckerOutputPaths is where a prepared pre-check writes, and the
// output names a checker: reference must use after the daemon uploads the file.
// The fake runtime still writes under out/, including separate evidence files.
// A sandboxed checker writes the verdict under scratch/ and evidence under
// scratch/evidence/, which the daemon uploads as evidence/<relative name>.
export function preparedCheckerOutputPaths(runtime: string): {
  verdict: string;
  criterion: string;
  verdictRef: string;
  criterionRef: string;
  evidence: string;
} {
  const scratch = runtime !== "fake";
  return {
    verdict: scratch ? "scratch/verification.json" : "out/verification.json",
    criterion: scratch ? "scratch/criterion-results.json" : "out/criterion-results.json",
    verdictRef: "checker:verification.json",
    criterionRef: "checker:criterion-results.json",
    evidence: scratch
      ? "Retain check evidence as files under scratch/evidence/ and reference each as checker:evidence/<relative file name>."
      : "Retain actual check evidence as separate out/ files and reference it as checker:<relative file name>.",
  };
}

type NuclearResolution = {
  resolved: ReturnType<typeof resolveContextProfile>;
  clusters: ReturnType<typeof selectClusters>;
  pack: ReturnType<typeof loadNuclearPack>;
  problem?: string;
};

/**
 * The profile a package run resolves to and, under Nuclear, the clusters and the loaded, verified
 * pack, or why it could not be loaded. Light reads no pack.
 */
async function resolveNuclear(c: Tx, cfg: WorkConfig, run: Json, body: Json): Promise<NuclearResolution> {
  const project = typeof body.project === "string"
    ? (await c.query<{ body: Json }>("select body from projects where id = $1", [body.project])).rows[0]?.body ?? null
    : null;
  let resolved = resolveContextProfile(body, project);
  if (resolved.profile !== "nuclear") {
    const spec = await resolveSavedWorkflowSpec(c, run, body);
    if (spec?.contextDepth === "nuclear") {
      resolved = {
        profile: "nuclear",
        locked: false,
        reason: `Workflow spec "${spec.name}" sets Nuclear context depth`,
      };
    }
  }
  if (resolved.profile !== "nuclear") return { resolved, clusters: [], pack: null };
  const asked = readRoleTools(roleToolText(cfg, run, body));
  const clusters = selectClusters({
    tools: asked.tools,
    hosts: asked.hosts, // already empty for a pre-check: roleToolText drops its network line
    deliverables: Array.isArray(body.deliverables) ? body.deliverables : [],
    rigorMode: body.rigor_mode,
    grade: body.grade,
  });
  try {
    const pack = loadNuclearPack(join(cfg.root, "packs", "nuclear-grade"));
    return pack ? { resolved, clusters, pack } : { resolved, clusters, pack, problem: "the nuclear-grade pack is not installed on this control plane" };
  } catch (e) {
    return { resolved, clusters, pack: null, problem: (e as Error).message };
  }
}

async function contextProfileEvent(c: Tx, run: Json, n: NuclearResolution) {
  await appendEvent(c, "run.context-profile", run.id, SYSTEM, {
    package: run.package_id, role: run.role, profile: n.resolved.profile, locked: n.resolved.locked,
    ...(n.resolved.reason ? { reason: n.resolved.reason } : {}), clusters: n.clusters,
    ...(n.pack ? { pack_commit: n.pack.commit } : {}), ...(n.problem ? { problem: n.problem } : {}),
  });
}

/**
 * Before a package run launches: a Nuclear run whose pack is missing or fails its checks never
 * starts. The run fails while still queued, with the reason on it for the board, and the
 * run.context-profile event records the problem. Returns true when the run was blocked.
 */
async function blockedByNuclearPack(c: Tx, cfg: WorkConfig, row: RunLike, body: Json): Promise<boolean> {
  const n = await resolveNuclear(c, cfg, row.body, body);
  if (n.resolved.profile !== "nuclear" || !n.problem) return false;
  await contextProfileEvent(c, { ...row.body, id: row.id, package_id: row.package_id, role: row.role }, n);
  await failQueuedRun(c, cfg, row,
    `Not started: this package runs under the Nuclear context profile${n.resolved.reason ? ` (${n.resolved.reason})` : ""}, but its cards could not be loaded: ${n.problem}`.slice(0, 2000));
  return true;
}

/**
 * The Nuclear context a package's author or pre-check brief carries: nothing at all under Light, so
 * a Light brief is byte for byte what it was before profiles existed. Under Nuclear, the pack's Core
 * card and selected cluster cards go in the brief, its skills and templates go in as inputs, and the
 * resolved profile and clusters are recorded on the run as a run.context-profile event. The claim
 * already refused a Nuclear run without a good pack; one that fails here (the pack changed in
 * between) throws, so the claim rolls back rather than launch without its cards.
 */
async function nuclearContext(c: Tx, cfg: WorkConfig, run: Json, body: Json): Promise<{ sections: string[]; inputs: Input[]; profile: "light" | "nuclear" }> {
  const n = await resolveNuclear(c, cfg, run, body);
  if (n.resolved.profile !== "nuclear") return { sections: [], inputs: [], profile: "light" };
  if (!n.pack) throw new Error(`nuclear-grade pack unavailable at launch: ${n.problem ?? "unknown"}`);
  await contextProfileEvent(c, run, n);
  return { ...nuclearBriefSections(n.pack, n.clusters, run.role, body.rigor_mode, n.resolved.reason), profile: "nuclear" };
}

type SkillVersionRecord = {
  lane: string;
  skill: string;
  commit: string;
  digest: string;
  forked: boolean;
  agent: string | null;
};

type WorkflowResolution = {
  resolved: ReturnType<typeof resolveWorkflow>;
  packs: WorkflowPacks;
  problem?: string;
  spec?: WorkflowSpecV1;
  nuclearPack?: NuclearPack | null;
  stageSkills?: SkillBlockSpec[];
  skillVersions?: SkillVersionRecord[];
  nuclearLaneModified?: { modified: boolean; diff?: LaneDiff };
  autoUpdatedLanes?: { laneId: string; summary: string }[];
  addons?: Partial<Record<AddonPackId, AddonPack>>;
  /** Which planning step an intake run is, when a saved workflow gives its planning stages different agents. */
  intakeStep?: IntakeStep;
  planningDigest?: string;
};

/** One intake run of a saved workflow: the planning stages it does, and the agent they ask for. */
export type IntakeStep = { step: number; of: number; stages: string[]; agent?: string };

export function specStagesForRole(spec: WorkflowSpecV1, role: string) {
  // A custom stage's skills join the intake or author run by where it sits (customStageRunRole), in order.
  const own = (r: "intake" | "author") => spec.stages.filter((s) => s.role === r || (s.role === "custom" && customStageRunRole(spec, s.id) === r));
  if (role === "intake") return own("intake");
  if (role === "author") return own("author");
  if (role === "pre-check" || role === "checker") {
    return spec.stages.filter((s) => s.role === "pre-check" || (s.isBlindChecker === true && s.role !== "custom"));
  }
  return [];
}

export function specStageAgent(spec: WorkflowSpecV1 | null, role: string): string | undefined {
  if (!spec) return undefined;
  // The first agent asked for in run order: a skill's own agent, else its stage's agent.
  for (const st of specStagesForRole(spec, role)) {
    const agent = stageAgentChoices(st).find((a) => a !== null);
    if (agent) return agent;
  }
  return undefined;
}

/**
 * Intake as the runs it takes: neighbouring planning stages that ask for the same agent share one, and
 * a stage that asks for another agent starts the next. `seat` is the agent "the project's pick" stands
 * for, so a stage left on it joins a neighbour that names that same agent.
 */
export function specIntakeSteps(spec: WorkflowSpecV1, seat: string | null) {
  const steps: { agent: string | null; stages: WorkflowSpecV1["stages"] }[] = [];
  for (const st of specStagesForRole(spec, "intake")) {
    const agent = stageRunAgent(st);
    const last = steps.at(-1);
    const same = last && runtimeName(last.agent ?? seat) === runtimeName(agent ?? seat);
    if (last && same) {
      last.stages.push(st);
      last.agent ??= agent;
    } else steps.push({ agent, stages: [st] });
  }
  return steps;
}

/**
 * The step an intake run does. Its round is its place in the list, so running a step again keeps its
 * place. A removed step cannot be mapped to a different one.
 * The practice agent plans in one step, whatever the stages ask for.
 */
async function intakeStepOf(c: Tx, run: Json, spec: WorkflowSpecV1, seat: string | null) {
  const cap = (await c.query<{ body: Json }>("select body from captures where id = $1", [run.package_id])).rows[0]?.body;
  const org = (await ownerOf(c, "capture", String(run.package_id)))?.org_id;
  const stages = specStagesForRole(spec, "intake");
  const steps = (await isPracticeProject(c, captureProjectId(cap?.text), org))
    ? [{ agent: stages.map(stageRunAgent).find((a) => a !== null) ?? null, stages }]
    : specIntakeSteps(spec, seat);
  if (steps.length === 0) return null;
  const step = Number(run.round);
  if (!steps[step - 1]) return null;
  const at = steps[step - 1]!;
  return {
    stages: at.stages,
    digest: steps.length > 1 ? planningDigest(spec, steps, seat) : undefined,
    info: { step, of: steps.length, stages: at.stages.map((s) => s.label), ...(at.agent ? { agent: at.agent } : {}) } as IntakeStep,
  };
}

/** The agent "the project's pick" stands for: the first one seated in Setup. */
async function seatedAuthor(c: Tx): Promise<string | null> {
  return (await setupView(c)).seats.find((s) => s.seated)?.runtime ?? null;
}

/**
 * The workflow a person picked for this one card, if any: the request's `[workflow:...]` tag (New
 * change), or the card's Workflow switch on a draft (recorded on its package.edited event). It wins
 * over a workflow saved for the project or for every project, as the card's own choice; a spec saved
 * on the Workflow page for this very card still comes first. A tag the card no longer carries (a later
 * edit cleared or changed it) chooses nothing.
 */
async function chosenCardWorkflow(c: Tx, run: Json, body: Json | undefined): Promise<Workflow | undefined> {
  if (run.role === "intake") {
    const cap = (await c.query<{ body: Json }>("select body from captures where id = $1", [run.package_id])).rows[0]?.body;
    return captureWorkflow(cap?.text);
  }
  const own = body?.workflow;
  if (!(WORKFLOWS as readonly string[]).includes(own)) return undefined;
  const edited = (await c.query<{ chosen: string | null }>(
    `select body->'data'->>'workflow_chosen' as chosen from events
      where body->>'type' = 'package.edited' and body->>'subject' = $1 and body->'data' ? 'workflow_chosen'
      order by seq desc limit 1`, [run.package_id])).rows[0];
  if (edited) return edited.chosen === own ? (own as Workflow) : undefined;
  const cap = (await c.query<{ text: unknown }>(
    `select c.body->'text' as text from packages p join captures c on c.id = p.capture_id
      where p.id = $1 and p.capture_id is not null order by p.revision limit 1`, [run.package_id])).rows[0];
  const tagged = captureWorkflow(typeof cap?.text === "string" ? cap.text : undefined);
  return tagged === own ? tagged : undefined;
}

async function resolveSavedWorkflowSpec(c: Tx, run: Json, body: Json | undefined): Promise<WorkflowSpecV1 | null> {
  if (run.role === "intake") {
    // A request tagged with a workflow follows it, not a saved spec.
    if (await chosenCardWorkflow(c, run, body)) return null;
    const capOwner = await ownerOf(c, "capture", String(run.package_id));
    const cap = (await c.query<{ body: Json }>("select body from captures where id = $1", [run.package_id])).rows[0]?.body;
    const named = captureProject(cap?.text);
    if (named) {
      const all = (await c.query<{ id: string; org_id: string }>(
        `select p.id, p.org_id from projects p
           join object_owners o on o.object_kind = 'capture' and o.object_id = $1 and o.org_id = p.org_id
          where p.id = $2 or p.body->>'name' = $2`, [run.package_id, named])).rows;
      const byId = all.filter((r) => r.id === named);
      const rows = byId.length ? byId : all;
      if (rows.length === 1) {
        const projSpec = await loadSavedWorkflowSpec(c, rows[0]!.org_id, "project", rows[0]!.id);
        if (projSpec) return projSpec;
      }
    }
    if (capOwner) {
      return loadSavedWorkflowSpec(c, capOwner.org_id, "default", "default");
    }
    return null;
  }
  const owner = await ownerOf(c, "package", String(run.package_id));
  if (!owner) return null;
  const pkgSpec = await loadSavedWorkflowSpec(c, owner.org_id, "package", String(run.package_id));
  if (pkgSpec) return pkgSpec;
  // A workflow picked for this card wins over one saved for its project or for every project.
  if (await chosenCardWorkflow(c, run, body)) return null;
  if (typeof body?.project === "string" && body.project) {
    const projSpec = await loadSavedWorkflowSpec(c, owner.org_id, "project", body.project);
    if (projSpec) return projSpec;
  }
  return loadSavedWorkflowSpec(c, owner.org_id, "default", "default");
}

/**
 * The workflow an intake run follows: the request's own `[workflow:...]` tag; else the default of the
 * project its tag line names, found in the capture's own organization by id or exact name; else the
 * playbook. Only the person's tag line is read, never agent output.
 */
async function intakeWorkflow(c: Tx, captureId: string, text: unknown): Promise<ReturnType<typeof resolveWorkflow>> {
  const tagged = captureWorkflow(text);
  if (tagged) return { workflow: tagged, reason: `The request is tagged [workflow:${tagged}]` };
  // An unknown or conflicting workflow tag is ambiguous: the playbook, never a project default.
  if (captureNamesWorkflow(text)) return { workflow: "playbook" };
  const named = captureProject(text);
  if (!named) return { workflow: "playbook" };
  const all = (await c.query<{ id: string; body: Json }>(
    `select p.id, p.body from projects p
       join object_owners o on o.object_kind = 'capture' and o.object_id = $1 and o.org_id = p.org_id
      where p.id = $2 or p.body->>'name' = $2`, [captureId, named])).rows;
  // An exact id wins over a name, as it does when the drafts are filed; names must be unambiguous.
  const byId = all.filter((r) => r.id === named);
  const rows = byId.length ? byId : all;
  if (rows.length !== 1) return { workflow: "playbook" };
  const r = resolveWorkflow(undefined, rows[0]!.body);
  return r.reason ? { ...r, reason: `${r.reason} (the request names project ${named})` } : r;
}

async function resolveRunWorkflow(c: Tx, cfg: WorkConfig, run: Json, body: Json | undefined): Promise<WorkflowResolution> {
  // Check for a saved declarative WorkflowSpecV1 first (package -> project -> default scope).
  const rawSpec = await resolveSavedWorkflowSpec(c, run, body);
  if (rawSpec) {
    let spec = rawSpec;
    const resolved: ReturnType<typeof resolveWorkflow> = {
      workflow: spec.preset === "custom" ? "playbook" : spec.preset,
      reason: `Workflow spec "${spec.name}" (v${spec.schema_version})`,
    };

    // On-start check for lanes with auto-update policy (never background timers/cron).
    const autoUpdatedLanes: { laneId: string; summary: string }[] = [];
    const autoBuiltinLanes = spec.lanes.filter((l) => l.enabled && l.updatePolicy === "auto" && l.source.type === "builtin");
    if (autoBuiltinLanes.length > 0) {
      const diskCatalog = buildCatalog(cfg.root);
      const byId = new Map([...diskCatalog.workflowLanes, ...diskCatalog.contextLanes].map((l) => [l.id, l]));
      const nextLanes = [...spec.lanes];
      let nextStages = spec.stages;
      for (let i = 0; i < nextLanes.length; i++) {
        const lane = nextLanes[i]!;
        if (!lane.enabled || lane.updatePolicy !== "auto" || lane.source.type !== "builtin") continue;
        const cat = byId.get(lane.id);
        if (!cat || cat.packError) continue;
        if (cat.source.commit === lane.source.commit && cat.source.digest === lane.source.digest) continue;
        const merged = mergeLaneUpdate(lane, {
          commit: cat.source.commit,
          digest: cat.source.digest,
          skills: cat.nativeSkills,
        });
        if (merged.status === "conflict_paused") {
          return {
            resolved,
            packs: {},
            spec,
            problem: `auto-update paused for review on forked lane "${lane.name}": ${merged.summary}`,
          };
        }
        if (merged.status === "updated") {
          nextLanes[i] = merged.lane;
          nextStages = syncStageSkillsFromLaneUpdate(nextStages, merged.lane);
          autoUpdatedLanes.push({ laneId: lane.id, summary: merged.summary });
        }
      }
      if (autoUpdatedLanes.length > 0) {
        spec = { ...spec, lanes: nextLanes, stages: nextStages };
      }
    }

    const setup = await setupView(c);
    const seated = setup.seats.filter((s) => s.seated).map((s) => s.runtime);
    const councilAuthor = seated[0] ?? null;
    const councilChecker = councilAuthor ? (seated.find((r) => r !== councilAuthor) ?? null) : null;
    const specCheck = validateWorkflowSpec(spec, { author: councilAuthor, checker: councilChecker, intake: councilAuthor });
    if (!specCheck.valid) {
      return {
        resolved,
        packs: {},
        spec,
        problem: specCheck.errors.map((e) => e.message).join("; "),
      };
    }

    const laneById = new Map(spec.lanes.map((l) => [l.id, l]));
    const intake = run.role === "intake" ? await intakeStepOf(c, run, spec, councilAuthor) : null;
    const intakeStep = intake?.info;
    const stageSkills = (intake?.stages ?? specStagesForRole(spec, String(run.role))).flatMap((s) => s.skills);
    const skillVersions: SkillVersionRecord[] = stageSkills.map((block) => {
      const lane = laneById.get(block.packId);
      const bare = bareSkillName(block.skill);
      const entry = lane?.skills.find((e) => e.skill === block.skill || e.skill === bare);
      return {
        lane: block.packId,
        skill: block.skill,
        commit: lane?.source.commit ?? "unknown",
        digest: entry?.digest ?? lane?.source.digest ?? "unknown",
        forked: lane?.forked ?? false,
        agent: block.agent ?? null,
      };
    });

    // Check Nuclear lane modification status (both lane edits and stage-canvas edits)
    const nuclearLane = spec.lanes.find((l) => l.id === "nuclear-grade" || l.nuclearRequired === true);
    const stageNuclearModified = specCheck.warnings.some((w) => w.code === "nuclear_lane_modified");
    let nuclearLaneModified: { modified: boolean; diff?: LaneDiff } = { modified: false };
    if (nuclearLane && (spec.contextDepth === "nuclear" || nuclearLane.enabled)) {
      const diff = diffLaneFromUpstream(nuclearLane);
      nuclearLaneModified = {
        modified: nuclearLane.forked || diff.modified || stageNuclearModified,
        ...(diff.modified ? { diff } : {}),
      };
    } else if (stageNuclearModified) {
      nuclearLaneModified = { modified: true };
    }

    // Check all planning sources together. Only this step's skills go to the runner.
    const requiredSkills = intake?.digest ? specStagesForRole(spec, "intake").flatMap((s) => s.skills) : stageSkills;
    let nuclearPack: NuclearPack | null = null;
    const needsNuclear = spec.contextDepth === "nuclear" || requiredSkills.some((b) => b.packId === "nuclear-grade");
    if (needsNuclear) {
      if (nuclearLane?.packError) {
        return { resolved, packs: {}, spec, stageSkills, skillVersions, nuclearLaneModified, autoUpdatedLanes, problem: `required Nuclear pack failed verification: ${nuclearLane.packError}` };
      }
      try {
        nuclearPack = loadNuclearPack(join(cfg.root, "packs", "nuclear-grade"));
        if (!nuclearPack) {
          return { resolved, packs: {}, spec, stageSkills, skillVersions, nuclearLaneModified, autoUpdatedLanes, problem: "the nuclear-grade pack is not installed on this control plane" };
        }
      } catch (e) {
        return { resolved, packs: {}, spec, stageSkills, skillVersions, nuclearLaneModified, autoUpdatedLanes, problem: (e as Error).message };
      }
    }

    // Load any built-in workflow packs referenced by this stage's ordered skills
    const packs: WorkflowPacks = {};
    const neededBasePacks = new Set<PackWorkflow>();
    for (const block of requiredSkills) {
      if (block.packId === "superpowers" || block.packId === "pocock") {
        neededBasePacks.add(block.packId);
      }
    }
    for (const packId of neededBasePacks) {
      try {
        const loaded = loadWorkflowPacks(join(cfg.root, "packs", "workflows"), packId);
        if (!loaded[packId]) {
          return { resolved, packs, spec, nuclearPack, stageSkills, skillVersions, nuclearLaneModified, autoUpdatedLanes, problem: `the ${packId} workflow pack is not installed on this control plane` };
        }
        packs[packId] = loaded[packId];
      } catch (e) {
        return { resolved, packs, spec, nuclearPack, stageSkills, skillVersions, nuclearLaneModified, autoUpdatedLanes, problem: (e as Error).message };
      }
    }

    // Load any add-on packs the stage names, verified against lock.json and their manifests.
    const addons: Partial<Record<AddonPackId, AddonPack>> = {};
    const isAddon = (id: string): id is AddonPackId => (ADDON_PACKS as readonly string[]).includes(id);
    for (const packId of new Set(requiredSkills.map((b) => b.packId).filter(isAddon))) {
      try {
        const loaded = loadAddonPack(join(cfg.root, "packs", "workflows"), packId);
        if (!loaded) {
          return { resolved, packs, spec, nuclearPack, stageSkills, skillVersions, nuclearLaneModified, autoUpdatedLanes, problem: `the ${packId} add-on pack is not installed on this control plane` };
        }
        addons[packId] = loaded;
        // A block naming a skill the pinned pack does not ship stops the run, as an unresolved base skill does.
        for (const b of requiredSkills.filter((x) => x.packId === packId)) {
          const bare = bareSkillName(b.skill);
          if (!loaded.skills[bare]) {
            return { resolved, packs, spec, nuclearPack, stageSkills, skillVersions, nuclearLaneModified, autoUpdatedLanes, problem: `stage skill ${packId}:${bare} is not in the ${packId} add-on pack` };
          }
        }
      } catch (e) {
        return { resolved, packs, spec, nuclearPack, stageSkills, skillVersions, nuclearLaneModified, autoUpdatedLanes, problem: (e as Error).message };
      }
    }

    return { resolved, packs, spec, nuclearPack, stageSkills, skillVersions, nuclearLaneModified, autoUpdatedLanes, addons, ...(intakeStep ? { intakeStep } : {}), ...(intake?.digest ? { planningDigest: intake.digest } : {}) };
  }

  let resolved: ReturnType<typeof resolveWorkflow>;
  if (run.role === "intake") {
    const cap = (await c.query<{ body: Json }>("select body from captures where id = $1", [run.package_id])).rows[0]?.body;
    resolved = await intakeWorkflow(c, String(run.package_id), cap?.text);
  } else {
    const project = typeof body?.project === "string"
      ? (await c.query<{ body: Json }>(
          `select p.body from projects p
             join object_owners o on o.object_kind = 'package' and o.object_id = $1 and o.org_id = p.org_id
            where p.id = $2`, [run.package_id, body.project])).rows[0]?.body ?? null
      : null;
    resolved = resolveWorkflow(body, project);
  }
  if (resolved.workflow === "playbook") return { resolved, packs: {} };
  const which = resolved.workflow as PackWorkflow;
  try {
    const packs = loadWorkflowPacks(join(cfg.root, "packs", "workflows"), which);
    return packs[which] ? { resolved, packs } : { resolved, packs, problem: `the ${which} workflow pack is not installed on this control plane` };
  } catch (e) {
    return { resolved, packs: {}, problem: (e as Error).message };
  }
}

async function workflowEvent(c: Tx, run: Json, n: WorkflowResolution, checkpoint?: PlanningCheckpoint) {
  await appendEvent(c, "run.workflow", run.id, SYSTEM, {
    package: run.package_id, role: run.role, workflow: n.resolved.workflow,
    ...(n.resolved.reason ? { reason: n.resolved.reason } : {}),
    pack_commits: workflowPackCommits(n.packs, n.resolved.workflow),
    ...(n.spec ? {
      spec_version: n.spec.schema_version,
      skill_versions: n.skillVersions ?? [],
      nuclear_lane_modified: n.nuclearLaneModified ?? { modified: false },
      ...(n.autoUpdatedLanes?.length ? { auto_updated_lanes: n.autoUpdatedLanes } : {}),
      ...(checkpoint ? { planning_checkpoint: checkpoint } : {}),
      ...(n.intakeStep && n.intakeStep.of > 1 ? { intake_step: n.intakeStep } : {}),
    } : {}),
    ...(n.problem ? { problem: n.problem } : {}),
  });
}

/**
 * Before a run launches: a pack-workflow run whose pack is missing or fails its checks never
 * starts. Like a Nuclear run without its pack, it fails while still queued, with the reason on the
 * run, and the run.workflow event records the problem. Returns true when the run was blocked.
 */
async function blockedByWorkflowPack(c: Tx, cfg: WorkConfig, row: RunLike, body: Json | undefined): Promise<boolean> {
  const run = { ...row.body, id: row.id, package_id: row.package_id, role: row.role };
  const n = await resolveRunWorkflow(c, cfg, run, body);
  if ((!n.spec && n.resolved.workflow === "playbook") || !n.problem) return false;
  await workflowEvent(c, run, n);
  await failQueuedRun(c, cfg, row,
    `Not started: this ${row.role === "intake" ? "request" : "package"} runs the ${n.spec ? `workflow spec "${n.spec.name}"` : `${n.resolved.workflow} workflow`}${n.resolved.reason ? ` (${n.resolved.reason})` : ""}, but its pack could not be loaded: ${n.problem}`.slice(0, 2000));
  return true;
}

/**
 * Composes brief sections and skill input files from a declarative WorkflowSpecV1's exact ordered
 * stage skills (supporting built-in workflow packs, Nuclear pack skills, and custom/git-url lanes).
 */
function specWorkflowBriefSections(n: WorkflowResolution, role: string): { sections: string[]; inputs: Input[] } {
  const spec = n.spec!;
  const ordered = n.stageSkills ?? [];
  const laneById = new Map(spec.lanes.map((l) => [l.id, l]));
  const lines = [
    `## Workflow Spec: ${spec.name} (v${spec.schema_version})`,
    `Preset: ${spec.preset} | Context depth: ${spec.contextDepth} | Stage role: ${role}`,
    "",
  ];
  if (ordered.length > 0) {
    lines.push("Ordered stage skills (read from `inputs/workflow/<pack>/<skill>/`):");
    ordered.forEach((b, i) => {
      const lane = laneById.get(b.packId);
      const commit = lane?.source.commit ? ` (${lane.source.commit.slice(0, 12)})` : "";
      lines.push(`${i + 1}. \`${b.packId}:${b.skill}\`${b.label ? ` — ${b.label}` : ""}${commit}${b.agent ? ` [agent: ${b.agent}]` : ""}`);
    });
    lines.push("");
  }
  if (n.nuclearLaneModified?.modified) {
    lines.push("> Note: The Nuclear-Grade lane in this workflow spec was modified from upstream; this run records the diff.");
    lines.push("");
  }

  const inputs: Input[] = [];
  const addedPaths = new Set<string>();
  const pushInput = (name: string, bytes: Buffer) => {
    if (addedPaths.has(name)) return;
    addedPaths.add(name);
    inputs.push({ name, content_base64: bytes.toString("base64") });
  };

  for (const block of ordered) {
    const bareSkill = bareSkillName(block.skill);
    if (block.packId === "superpowers" || block.packId === "pocock") {
      const files = n.packs[block.packId]?.skills[block.skill] ?? n.packs[block.packId]?.skills[bareSkill];
      if (files) {
        for (const f of files) pushInput(`workflow/${block.packId}/${bareSkill}/${f.name}`, f.bytes);
      }
    } else if (block.packId === "nuclear-grade") {
      const bytes = n.nuclearPack?.skills[block.skill] ?? n.nuclearPack?.skills[bareSkill];
      if (bytes) pushInput(`workflow/nuclear-grade/${bareSkill}/SKILL.md`, bytes);
    } else if (n.addons?.[block.packId as AddonPackId]) {
      const files = n.addons[block.packId as AddonPackId]!.skills[bareSkill];
      if (files) {
        for (const f of files) pushInput(`workflow/${block.packId}/${bareSkill}/${f.name}`, f.bytes);
      }
    } else {
      const lane = laneById.get(block.packId);
      const entry = lane?.skills.find((e) => e.skill === block.skill || e.skill === bareSkill);
      const descriptor = [
        `# ${block.label ?? block.skill}`,
        `Pack: ${lane?.name ?? block.packId} (${block.packId})`,
        `Commit: ${lane?.source.commit ?? "custom"}`,
        `Digest: ${entry?.digest ?? lane?.source.digest ?? "unknown"}`,
        ...(lane?.source.url ? [`Source: ${lane.source.url}`] : []),
      ].join("\n") + "\n";
      pushInput(`workflow/${block.packId}/${bareSkill}/SKILL.md`, Buffer.from(descriptor, "utf8"));
    }
  }

  return { sections: [lines.join("\n")], inputs };
}

/**
 * The workflow context a run's brief carries: nothing at all under the playbook, so a playbook brief
 * is byte for byte what it was before workflows existed. For a pack workflow or saved WorkflowSpecV1,
 * the stage card/ordered skills go in the brief, the skills go in as inputs, and the choice is
 * recorded on the run as a run.workflow event.
 */
async function workflowContext(c: Tx, run: Json, n: WorkflowResolution, checkpoint?: PlanningCheckpoint): Promise<{ sections: string[]; inputs: Input[] }> {
  if (n.spec) {
    if (n.problem) throw new Error(`workflow pack unavailable at launch: ${n.problem}`);
    await workflowEvent(c, run, n, checkpoint);
    return specWorkflowBriefSections(n, String(run.role));
  }
  if (n.resolved.workflow === "playbook") return { sections: [], inputs: [] };
  if (n.problem) throw new Error(`workflow pack unavailable at launch: ${n.problem}`);
  await workflowEvent(c, run, n);
  return workflowBriefSections(n.packs, n.resolved.workflow as Workflow, run.role);
}

/** What the checker is told about the daemon's run of the project's tests (inputs/TESTS.json). */
export function testsSection(t: TestRun): string {
  const said = t.outcome === "passed"
    ? `They passed: \`${(t.command ?? []).join(" ")}\` exited 0.`
    : t.outcome === "failed"
      ? `They failed: \`${(t.command ?? []).join(" ")}\` exited with status ${t.exit_code ?? "unknown"}.`
      : `They did not run: ${t.reason ?? ""}`;
  return `## The project's tests\n\nControl Rod ran the project's tests once after the author finished, outside the agent, in the author's sandbox with no network. ${said} The record, with the command, exit status, output digest and the end of the output, is inputs/TESTS.json. Cite it for what it shows and nothing more: it covers that one command. Do not say any other test ran, and do not claim tests passed unless this record says so.\n`;
}

/** The TOOLS.txt line that tells the daemon not to install from the lockfile (runner.SetupDirective). */
export const SETUP_OFF = "setup: off";

/** Whether the package's project leaves the install from its lockfile on (the default). */
async function projectSetupOn(c: Tx, pkg: { id: string; body: Json }): Promise<boolean> {
  const project = pkg.body?.project;
  if (typeof project !== "string" || !project) return true;
  const owner = await ownerOf(c, "package", pkg.id);
  if (!owner) return true;
  return (await projectRuntimePrefs(c, owner.org_id, project))?.setup !== false;
}

/** The repository folder a card works in: the author's bound checkout, else the card's capture's. "" when it has none. */
async function checkoutFolder(c: Tx, run: Json, captureId: string | null | undefined): Promise<string> {
  const own = run.checkout?.path;
  if (typeof own === "string" && own) return own;
  if (!captureId) return "";
  const r = await c.query<{ path: string | null }>("select body->'checkout'->>'path' as path from captures where id = $1", [captureId]);
  return r.rows[0]?.path ?? "";
}

/** What a round was sent back for: its check's findings, or its failed test run, which no check followed. */
async function sentBackFor(c: Tx, id: string, rev: number, round: number): Promise<Json[]> {
  const ver = await latestVerification(c, id, rev, round);
  if (ver) return ver.body.findings ?? [];
  const tests = testsOf((await c.query<{ body: Json }>(
    "select body from runs where package_id = $1 and package_revision = $2 and role = 'author' and round = $3 and status = 'succeeded' order by created_at desc, id desc limit 1",
    [id, rev, round])).rows[0]?.body);
  return tests?.outcome === "failed" ? [testsFinding(tests)] : [];
}

/** Findings Control Rod writes itself, from its own reading of the round it checks. */
const OWN_FINDINGS: ReadonlySet<unknown> = new Set(["TESTS", TEST_CHANGES_ID]);

/** The newest failed check of an earlier round, without the findings Control Rod wrote itself. */
async function lastFailedCheck(c: Tx, id: string, rev: number, round: number): Promise<EarlierRound | null> {
  for (let r = round - 1; r >= 1; r--) {
    const ver = await latestVerification(c, id, rev, r);
    if (ver?.body.outcome === "fail")
      return { round: r, findings: (ver.body.findings ?? []).filter((f: Json) => !OWN_FINDINGS.has(f.id)) };
  }
  return null;
}

async function buildJob(c: Tx, cfg: WorkConfig, run: Json, runtime: string, hosts: string[]) {
  const inputs: Input[] = fakeScript(run, runtime);
  const header = briefHeader(run);
  // The install's writing preference (Setup): Focus unless the person chose Standard.
  const { writing } = await setupView(c);
  if (run.role === "intake") {
    const cap = await c.query<{ body: Json }>("select body from captures where id = $1", [run.package_id]);
    const capture = cap.rows[0] ? { ...cap.rows[0].body } : undefined;
    if (capture) delete capture.checkout;
    const resolved = await resolveRunWorkflow(c, cfg, run, undefined);
    const step = resolved.intakeStep;
    const attachments = await attachmentsFor(c, run.package_id);
    const skills = resolved.spec && resolved.planningDigest
      ? specWorkflowBriefSections({ ...resolved, stageSkills: specStagesForRole(resolved.spec, "intake").flatMap((s) => s.skills) }, "intake").inputs
      : [];
    const { earlier, checkpoint } = await planningHandoff(c, run, capture, [...attachments, ...skills], resolved.planningDigest, step?.of);
    const workflow = await workflowContext(c, run, resolved, checkpoint);
    const isNuclearCapture = (captureTags(capture?.text) ?? []).some(
      (t) => t.key === "mode" && t.value.toLowerCase() === "nuclear-grade",
    );
    const brief = [
      header,
      // Only the last planning step answers the request or drafts its cards; the ones before it hand notes on.
      ...(step && step.step < step.of ? [planningHandoffSection(step)] : [findRole(cfg, "intake") ?? "", ...jobIntakeGuides(cfg)]),
      ...(earlier.length ? [earlierPlanningSection(earlier.map((i) => i.name))] : []),
      ...workflow.sections,
      `## The request\n\n${capture?.text ?? ""}\n`,
      ...(isNuclearCapture ? [nuclearProStageSkillsSection("intake")] : []),
      ...(writing === "standard" ? [] : [FOCUS_WRITING]),
      RULES,
    ].join("\n");
    inputs.push(...workflow.inputs, ...earlier);
    inputs.push(file("BRIEF.md", brief), file("TOOLS.txt", toolsFile(readRoleTools(INTAKE_TOOLS).tools, hosts)));
    inputs.push(...attachments);
    return { run, capture, inputs };
  }
  const pkg = await currentPackage(c, run.package_id);
  if (!pkg) throw new Error("package vanished");
  const role: string = pkg.body.agent_assignment?.[0]?.role ?? "general-author";
  if(!run.preparation_manifest_digest) {
  const { deps } = await dependenciesReady(c, pkg);
  for (const dep of deps) {
    const dp = await currentPackage(c, dep);
    const ar = dp ? await latestAuthorRun(c, dep, dp.revision) : null;
    for (const o of ar ? await outputsOf(c, ar.id) : []) inputs.push(file(`deps/${dep}/${o.name}`, o.bytes));
  }
  inputs.push(...(await attachmentsFor(c, pkg.capture_id)));
  // Legacy jobs read live capture context; prepared jobs use retained signed sources below.
  if (pkg.capture_id) {
    const cap = await c.query<{ body: Json }>("select body from captures where id = $1", [pkg.capture_id]);
    const text = cap.rows[0]?.body?.text;
    if (typeof text === "string") inputs.push(file("CAPTURE.md", text));
  }
  }
  inputs.push(...await preparedJobInputs(c,run));
  inputs.push(file("PACKAGE.json", JSON.stringify(run.preparation_manifest_digest?pkg.body:{ ...pkg.body, status: pkg.status }, null, 2)));
  const own = findRoleIn(cfg, role) ?? findRoleIn(cfg, "general-author");
  // The role's own pack ships its templates, typicals and examples to author and pre-check alike.
  if (own) inputs.push(...packFiles(own.packDir));
  const roleText = run.role === "pre-check" ? preCheckRole(cfg, role) : (own?.text ?? "");
  const extra: string[] = [];
  if(run.preparation_manifest_digest)extra.push("PACKAGE.json is the immutable package body reviewed at release; the server owns current run and lifecycle status.");
  if(run.preparation_manifest_digest && run.role==="pre-check") {
    inputs.push(...criterionResultSchemaInputs(cfg.root));
    const paths = preparedCheckerOutputPaths(runtime);
    extra.push(`## Controlled criterion results\n\nCopy inputs/criterion-results.template.json to ${paths.criterion} and fill it in. It already has the exact package, revision, manifest digest and every current criterion and mapped check; keep those, keep its field names, and add no other fields. For each criterion set outcome (pass, fail, inconclusive, open or deferred) and list the ids of your findings about it in finding_refs. For each check set outcome and list its evidence in evidence_refs; a pass, fail or inconclusive check needs at least one. The full schema is inputs/schemas/CriterionResultSubmission.json. ${paths.evidence} Do not reference ${paths.verdictRef} or ${paths.criterionRef} as decisive evidence. Claim JSON is not decisive evidence. Open/deferred checks must be reported honestly; required checks cannot be waived at acceptance. Also write ${paths.verdict} with the ordinary outcome and findings.`);
  }
  let findings: Json[] | undefined;
  if (run.role === "pre-check") {
    const author = await latestAuthorRun(c, pkg.id, pkg.revision);
    const delivered = author ? await outputsOf(c, author.id) : [];
    // The check is blind: the author's own notes about its work stay with the person.
    for (const o of delivered) if (!AUTHOR_NOTES.has(o.name)) inputs.push(file(`deliverables/${o.name}`, o.bytes));
    const whole = await wholeChangeSection(c, pkg.capture_id, delivered);
    if (whole) extra.push(whole);
    const reviewed = reviewedCommitSection(author?.body.checkout);
    if (reviewed) extra.push(reviewed);
    // A prepared run's brief is fixed by its signed manifest, so it carries no findings.
    const last = run.preparation_manifest_digest ? null : await lastFailedCheck(c, pkg.id, pkg.revision, run.round);
    const lastSection = last ? previousCheckSection(last) : "";
    if (last && lastSection) {
      inputs.push(file("previous-findings.json", Buffer.from(JSON.stringify(last, null, 2))));
      extra.push(lastSection);
    }
    const tests = testsOf(author?.body);
    if (tests) {
      inputs.push(file("TESTS.json", Buffer.from(JSON.stringify(tests, null, 2))));
      extra.push(testsSection(tests));
    }
    const edits = testChanges(delivered);
    if (edits.length) extra.push(testChangesSection(edits));
    const drift = author && author.status === "succeeded" ? await scopeDrift(c, pkg.id, pkg.revision, Number(author.round), author.id) : null;
    if (drift?.outside.length) {
      inputs.push(file("scope-drift.json", Buffer.from(JSON.stringify(drift, null, 2))));
      extra.push(
        `## Changes outside the fix scope\n\nThe previous check limited this fix to ${drift.scope_paths.map(briefPath).join(", ")}. This round also changed ${drift.outside.map(briefPath).join(", ")} (inputs/scope-drift.json). Check that each of those changes was needed, and say so in a finding if not.\n`,
      );
    }
  } else {
    if (run.round > 1) {
      findings = await sentBackFor(c, pkg.id, pkg.revision, run.round - 1);
      inputs.push(file("findings.json", Buffer.from(JSON.stringify(findings, null, 2))));
      const { must, optional } = splitFindings(findings);
      extra.push(findingsSection(must, optional));
      const earlier: EarlierRound[] = [];
      for (let round = run.round - 2; round >= 1; round--) earlier.push({ round, findings: await sentBackFor(c, pkg.id, pkg.revision, round) });
      const history = earlierFindingsSection(earlier);
      if (history) extra.push(history);
      const scope = fixScope(must);
      if (scope.length)
        extra.push(
          `## Scope of this fix\n\nChange only these files:\n\n${scope.map(scopePathItem).join("\n")}\n\nKeep every other file as it is in previous/. If the fix truly needs another file, change it and say why. Control Rod reports any file changed outside this list to the checker and on the card.\n`,
        );
      const prev = await c.query<{ id: string }>(
        "select id from runs where package_id = $1 and package_revision = $2 and role = 'author' and round = $3 and status = 'succeeded' order by created_at desc, id desc limit 1",
        [pkg.id, pkg.revision, run.round - 1],
      );
      for (const o of prev.rows[0] ? await outputsOf(c, prev.rows[0].id) : []) inputs.push(file(`previous/${o.name}`, o.bytes));
    } else if (pkg.revision > 0) {
      // Sent back: the first round of a new revision builds on the last revision's delivered work
      // instead of starting over. Only files the author delivered are carried; nothing about the checkout moves.
      const last = await c.query<{ id: string }>(
        "select id from runs where package_id = $1 and package_revision < $2 and role = 'author' and status = 'succeeded' order by package_revision desc, created_at desc, id desc limit 1",
        [pkg.id, pkg.revision],
      );
      const carried = last.rows[0] ? await outputsOf(c, last.rows[0].id) : [];
      for (const o of carried) inputs.push(file(`previous/${o.name}`, o.bytes));
      if (carried.length) extra.push(LAST_ATTEMPT_SECTION);
    }
    // An earlier attempt at this round stopped partway: its edits are still in the checkout.
    const stopped = run.checkout?.path ? await stoppedAttemptBefore(c, run) : null;
    if (stopped) {
      const section = stoppedAttemptSection(stopped.why, await leftoverPaths(String(run.checkout.path), String(run.checkout.root ?? "")));
      if (section) extra.push(section);
    }
    const ret = await c.query<{ body: Json }>(
      "select body from decisions where package_id = $1 and kind = 'return' order by created_at desc limit 1",
      [pkg.id],
    );
    if (ret.rows[0] && pkg.revision > 0) extra.push(`## Direction from the owner\n\n${ret.rows[0].body.reason ?? ""}\n`);
    if (!run.preparation_manifest_digest) {
      // The owner answered the question the last run stopped on: carry the answer, and that run's work.
      const answered = await answeredFor(c, pkg.id, pkg.revision, run.round);
      if (answered) {
        extra.push(answerSection(answered));
        // The run that stopped to ask: its work replaces any older round's copy of the same file.
        for (const o of answered.latest ? await outputsOf(c, answered.latest.run_id) : []) {
          if (o.name === QUESTION_FILE) continue;
          const at = inputs.findIndex((i) => i.name === `previous/${o.name}`);
          if (at >= 0) inputs.splice(at, 1);
          inputs.push(file(`previous/${o.name}`, o.bytes));
        }
      }
      // A note stopped the run this one replaces: carry that attempt's work, as for an answer.
      const stoppedBy = run.requeue_of ? (await c.query(
        "select 1 from events where body->>'type' = 'package.follow-up' and body->>'subject' = $1 and body->'data'->>'run' = $2 limit 1",
        [pkg.id, run.requeue_of])).rowCount : 0;
      for (const o of stoppedBy ? await outputsOf(c, String(run.requeue_of)) : []) {
        if (o.name === QUESTION_FILE) continue;
        const at = inputs.findIndex((i) => i.name === `previous/${o.name}`);
        if (at >= 0) inputs.splice(at, 1);
        inputs.push(file(`previous/${o.name}`, o.bytes));
      }
      // Three-way communication: a person released this revision by hand, so its plan is confirmed.
      if (await releasedByPerson(c, pkg.id, pkg.revision)) extra.push(CONFIRMED_PLAN_SECTION);
      // Notes the owner sent while an earlier run of this revision worked.
      const notes = await c.query<{ text: string }>(
        "select body->'data'->>'text' as text from events where body->>'type' = 'package.follow-up' and body->>'subject' = $1 and (body->'data'->>'revision')::int = $2 order by seq",
        [pkg.id, pkg.revision]);
      const section = followUpSection(notes.rows.map((r) => r.text).filter(Boolean));
      if (section) extra.push(section);
      extra.push(QUESTION_GUIDE, CHOICES_GUIDE);
      if (run.checkout?.path) extra.push(SUMMARY_GUIDE);
    }
  }
  const commands = repoCommandsSection(detectRepoCommands(await checkoutFolder(c, run, pkg.capture_id)), run.role);
  if (commands) extra.push(commands);
  const workflow = await workflowContext(c, run, await resolveRunWorkflow(c, cfg, run, pkg.body));
  inputs.push(...workflow.inputs);
  const nuclear = await nuclearContext(c, cfg, run, pkg.body);
  inputs.push(...nuclear.inputs);
  const brief = composeBrief({
    header,
    roleText,
    objective: pkg.body.objective,
    extra,
    workflow: workflow.sections,
    nuclear: nuclear.sections,
    mode: typeof pkg.body.mode === "string" ? pkg.body.mode : undefined,
    contextProfile: nuclear.profile,
    role: run.role,
    writing,
  });
  inputs.push(file("BRIEF.md", brief));
  // The role's qualified tools, and its network line only with the hosts the run's sandbox policy
  // allows (plan task 6.1); the daemon derives each CLI's settings from the policy, not this file.
  const tools = toolsFile(readRoleTools(roleToolText(cfg, run, pkg.body)).tools, hosts);
  inputs.push(file("TOOLS.txt", (await projectSetupOn(c, pkg)) ? tools : `${tools}${SETUP_OFF}\n`));
  return { run, package: run.preparation_manifest_digest?pkg.body:{ ...pkg.body, status: pkg.status }, inputs, ...(findings ? { findings } : {}) };
}

/**
 * The version of the claim exchange this server speaks: the Job a daemon must be able to read. Raise
 * it when a daemon of the version before could get a job it cannot read (the daemon's Job schema
 * refuses fields it does not know), together with ClaimProtocol in daemon/internal/runner/client.go.
 * A test pins the Job schema's digest to this number, so a changed Job is looked at (review DMN-4).
 */
export const CLAIM_PROTOCOL = 1;

/** The refusal for a daemon older than the jobs this server hands out; null when it may claim. */
export function claimProtocolRefusal(sent: unknown): Refusal | null {
  // A daemon from before the version was sent speaks version 1.
  const speaks = sent === undefined ? 1 : sent;
  if (Number.isInteger(speaks) && (speaks as number) >= CLAIM_PROTOCOL) return null;
  return new Refusal(409, "daemon-outdated",
    "The daemon on this computer is older than Control Rod and could not read the work it would be handed, so nothing was handed out. Restart Control Rod so its daemon is the same version; the waiting work then starts.");
}

const CLAIM_PAGE = 50;
export const MAX_LOG_LINES = 500;

/** The daemon asks for work. Only runs whose package is ready are handed out. */
/**
 * Leaves out of an offer every runtime whose role has a pin the daemon's installed artifact does
 * not match (specification 21), and says why when that leaves nothing.
 */
async function pinnedOffer(c: Tx, offer: string[], role: string, artifacts: Map<string, string>): Promise<{ offer: string[]; reason?: string }> {
  const out: string[] = [];
  const blocked: string[] = [];
  for (const r of offer) {
    const pin = await activePin(c, r, role);
    if (!pin || pin.artifact_digest.value === artifacts.get(r)) out.push(r);
    else blocked.push(`${r} here is not the pinned version (${String(artifacts.get(r) ?? "unknown").slice(0, 12)}, pinned ${String(pin.artifact_digest.value).slice(0, 12)})`);
  }
  return out.length || !blocked.length ? { offer: out } : { offer: out, reason: `${blocked.join("; ")}. An administrator pins the installed version, or the pinned one is reinstalled.` };
}

const CHECKOUT_DAEMON_KEY = "checkout-daemon";
const PRACTICE_HOLD_KEY = "practice-runtime";
const CHECKOUT_RUNTIME_HOLD = "This run is bound to a checkout and waits for Claude Code or Codex on a connected daemon (or Grok CLI or OpenCode, when picked as the author).";
const CHECKOUT_RUNTIME_KEY = "checkout-runtime";
const CHECKOUT_DAEMON_HOLD = "This run is bound to a checkout and waits for a connected daemon that can hold exclusive custody of it. The daemon that asked cannot (older version or a host without custody).";

export async function claim(
  db: Db, cfg: WorkConfig, offered: string[], artifacts: Map<string, string> = new Map(),
  runCeilingSeconds?: number, reportedModels: ReadonlyMap<string, readonly string[]> = new Map(),
  supportsCheckouts = false, supportsReasoningEffort = false,
) {
  // A run's reservation: the daemon's ceiling, plus one heartbeat (when the run learns of a stop) and
  // one lease (when a completion that never comes makes it lost), from the claim to the recorded finish.
  const ceiling = runCeilingSeconds === undefined ? undefined : { runSeconds: runCeilingSeconds, marginSeconds: heartbeatSeconds(cfg) + leaseSeconds(cfg) };
  // One queued run that cannot be handed out (its job cannot be built, a record it reads is broken)
  // fails with its reason, and the claim goes on to the next run, so it never stops all work
  // (review API-3). The failing claim rolled back, so the run is failed in its own command.
  const skip = new Set<string>();
  for (let tries = 0; ; tries++) {
    try {
      return await claimOnce(db, cfg, offered, artifacts, ceiling, reportedModels, supportsCheckouts, supportsReasoningEffort, skip);
    } catch (e) {
      if (!(e instanceof BadQueuedRun) || tries >= MAX_BAD_RUNS_PER_CLAIM) throw e instanceof BadQueuedRun ? e.cause : e;
      skip.add(e.runId);
      await failBadQueuedRun(db, cfg, e.runId, e.cause);
    }
  }
}

/** At most this many broken queued runs are failed in one claim; the next claim goes on from there. */
const MAX_BAD_RUNS_PER_CLAIM = 10;

/** A queued run whose claim threw: the claim rolled back, and this names the run and why. */
class BadQueuedRun extends Error {
  constructor(readonly runId: string, override readonly cause: unknown) {
    super(`queued run ${runId} could not be handed out: ${cause instanceof Error ? cause.message : String(cause)}`);
  }
}

/**
 * Whether an error that stopped a claim belongs to the server, not to the run being claimed: the
 * database lost its connection, cancelled the statement, found a deadlock or a serialization
 * conflict, or ran out of room. Such a claim is tried again later; the run is not failed for it.
 */
function serverFault(e: unknown): boolean {
  const code = (e as { code?: unknown })?.code;
  if (typeof code !== "string" || code.length !== 5) return false;
  return ["08", "40", "53", "57", "58", "XX"].includes(code.slice(0, 2)) || code === "55P03";
}

/** Fails a queued run whose claim threw, with the reason in words. Logged when even that fails. */
async function failBadQueuedRun(db: Db, cfg: WorkConfig, runId: string, cause: unknown): Promise<void> {
  const why = (cause instanceof Error ? cause.message : String(cause)).replace(/\s+/g, " ").slice(0, 600);
  try {
    await command(db, "run.claim-failed", async (c) => {
      const owner = (await c.query<{ package_id: string; role: string }>("select package_id, role from runs where id = $1", [runId])).rows[0];
      if (owner && owner.role !== "intake") await currentPackage(c, owner.package_id, true);
      const row = (await c.query<RunLike & { status: string }>("select id, package_id, package_revision, role, round, body, status from runs where id = $1 for update", [runId])).rows[0];
      if (!row || row.status !== "queued") return;
      await failQueuedRun(c, cfg, row, cause instanceof PlanningCheckpointError
        ? `Step ${row.round} did not start. ${why}.`
        : `Not started: Control Rod could not hand this run to the daemon. ${why}. Fix what that names, then run the card again.`.slice(0, 2000));
    });
  } catch (e) {
    console.error(`[control-rod] claim: queued run ${runId} could not be handed out, and could not be failed either; it is skipped:`, cause, e);
  }
}

async function claimOnce(
  db: Db, cfg: WorkConfig, offered: string[], artifacts: Map<string, string>,
  ceiling: { runSeconds: number; marginSeconds: number } | undefined, reportedModels: ReadonlyMap<string, readonly string[]>,
  supportsCheckouts: boolean, supportsReasoningEffort: boolean, skip: ReadonlySet<string>,
) {
  return command(db, "run.claim", async (c) => {
    await enterScramGate(c);
    // The budget lock, before any event is written here: every claim takes it in this order, so two
    // dispatches cannot both take a hard cap's last room, and no claim waits on another the other way.
    await c.query("select pg_advisory_xact_lock(hashtext('controlrod-budget'))");
    // Agents benched in setup are left out of every offer, read under the same lock a seat change
    // takes, so a bench that has returned is never followed by a grant to that agent. Removing a
    // runtime can only make work wait; pickChecker still refuses the author's runtime.
    const benched = await benchedRuntimes(c);
    const runtimes = offered.filter((r) => !benched.has(r));
    // Agents whose subscription limit is used up, until it resets (change record usage-hold). A run
    // whose seat names one waits for the reset; a run whose pick was only the default order goes to
    // an agent that is not used up, when one is offered. `honoured` says the person's seat decided it.
    const spent = await exhaustedAgents(c);
    const spareOf = (pick: string | null, honoured: boolean, repick: (left: string[]) => string | null, list: string[]) => {
      if (!pick || !spent.has(pick) || honoured) return pick;
      return repick(list.filter((r) => !spent.has(r))) ?? pick;
    };
    // Scan the whole queue in pages, so work queued behind blocked or held runs is still found.
    // Keyset paging: rows this loop stops leave the queue, so an offset would skip work.
    let cursor: { at: string; id: string } | null = null;
    for (;;) {
      const queued: { rows: { id: string; role: string; package_id: string; package_revision: number; round: number; body: Json; created_key: string }[] } =
        await c.query(
          cursor
            ? "select *, created_at::text as created_key from runs where status = 'queued' and (created_at, id) > ($2::timestamptz, $3) order by created_at, id limit $1"
            : "select *, created_at::text as created_key from runs where status = 'queued' order by created_at, id limit $1",
          cursor ? [CLAIM_PAGE, cursor.at, cursor.id] : [CLAIM_PAGE],
        );
      if (queued.rows.length === 0) break;
      const last = queued.rows[queued.rows.length - 1];
      // The key is the timestamp as text, at full microsecond precision; a JS Date would round it.
      if (last) cursor = { at: last.created_key, id: last.id };
      for (const candidate of queued.rows) {
       if (skip.has(candidate.id)) continue;
       try {
        let row=candidate;
        if(!legacyRun(row)) continue;
        // SCRAM holds everything in its scope: nothing there is handed out until a restart lifts it.
        const scram = await scramHolding(c, await runSubject(c, row));
        if (scram) {
          await holdRun(c, cfg, row, row.package_id, `SCRAM ${scram.id} has stopped this work: ${scram.reason}`.slice(0, 300), "scram", `scram:${scram.id}`);
          continue;
        }
        if (row.role !== "intake") {
          const pkg = await currentPackage(c, row.package_id, true);
          if (!pkg || pkg.revision !== row.package_revision) {
            await stopQueuedRun(c, cfg, row, "Stopped because the package revision is no longer current.");
            continue;
          }
          const locked=await c.query<typeof row>("select *,created_at::text as created_key from runs where id=$1 and status='queued' for update skip locked",[row.id]);
          if(!locked.rows[0]) continue;row=locked.rows[0];
          if(!legacyRun(row)) continue;
          if (row.body.checkout && !supportsCheckouts) {
            // Another daemon may claim it; until one does, say why it waits rather than skipping it silently.
            await holdRun(c, cfg, row, pkg.id, CHECKOUT_DAEMON_HOLD, "sandbox", CHECKOUT_DAEMON_KEY);
            continue;
          }
          if (row.body.waiting_key === CHECKOUT_DAEMON_KEY) await releaseHold(c, cfg, row, "sandbox");
          await releaseHold(c, cfg, row, "scram");
          // Queued again after a service outage: nothing is handed out until its wait is over.
          const retryAt = row.body.retry_after;
          if (typeof retryAt === "string" && Date.parse(retryAt) > Date.now()) {
            await holdRun(c, cfg, row, pkg.id, outageHoldReason(retryAt), "service-outage", OUTAGE_KEY);
            continue;
          }
          await releaseHold(c, cfg, row, "service-outage");
          let preparation;
          try {preparation=await preparedExecutionGuard(c,cfg,pkg,row.body);} catch(error) {
            if(!(error instanceof Refusal)) throw error;
            await holdRun(c, cfg, row, pkg.id, error.message.slice(0, 300), "preparation");
            continue;
          }
          await releaseHold(c, cfg, row, "preparation");
          if (row.role === "author") {
            if (pkg.status === "released") {
              if (!(await dependenciesReady(c, pkg)).ready) {
                logWhyWaiting(row, "it waits for the packages it depends on to be accepted");
                continue;
              }
            } else if (pkg.status !== "in-work") {
              logWhyWaiting(row, `its package is ${pkg.status}, not released or in work`);
              continue;
            }
          }
          // The disclosure gate: only runtimes that every transmitted source's lane admits may see the
          // job. The claim holds the marking lock shared (command catalog), so no raise lands before it
          // and its job commit.
          // Practice and real work never meet: a practice project's runs go only to the practice
          // runtimes, and those get no other project's runs (change record practice-agent).
          const pkgOwner = await ownerOf(c, "package", pkg.id);
          const practice = await isPracticeProject(c, pkg.body?.project, pkgOwner?.org_id);
          const forProject = practiceOffer(runtimes, practice, row.role);
          if (practice && !forProject.length) {
            await holdRun(c, cfg, row, pkg.id, PRACTICE_RUNTIME_HOLD, "runtime-pin", PRACTICE_HOLD_KEY);
            continue;
          }
          if (practice && row.body.checkout) {
            await stopQueuedRun(c, cfg, row, "Stopped because practice work never touches a repository checkout.");
            continue;
          }
          if (row.body.waiting_key === PRACTICE_HOLD_KEY) await releaseHold(c, cfg, row, "runtime-pin");
          const gate = await dispatchLane(c, cfg, pkg, row.body);
          if (!gate.lane) {
            await holdRun(c, cfg, row, pkg.id, gate.reason, "lane");
            continue;
          }
          const lane = gate.lane;
          if (!forProject.length) {
            // Nothing is on offer at all: the cause is the missing agent, never the lane.
            await holdRun(c, cfg, row, pkg.id, noAgentHold(row.role), "lane", `no-agent:${lane}`);
            continue;
          }
          const admittedHere = admitted(lane, forProject);
          if (admittedHere.length === 0) {
            await holdRun(c, cfg, row, pkg.id, laneHoldReason(lane), "lane", `lane-admission:${lane}`);
            continue;
          }
          await releaseHold(c, cfg, row, "lane");
          // A checkout author is pinned only among checkout-capable runtimes, so another runtime's
          // pin never stands in for theirs (the hold names the real blocker). Grok CLI and OpenCode
          // count here; below, they author only when picked.
          const seatable = row.body.checkout
            ? admittedHere.filter((r) => CHECKOUT_AUTHORS.includes(r) || CHECKOUT_AUTHORS_WHEN_PICKED.includes(r))
            : admittedHere;
          if (!seatable.length) {
            await holdRun(c, cfg, row, pkg.id, CHECKOUT_RUNTIME_HOLD, "sandbox", CHECKOUT_RUNTIME_KEY);
            continue;
          }
          const pinned = await pinnedOffer(c, seatable, row.role, artifacts);
          if (pinned.reason) {
            await holdRun(c, cfg, row, pkg.id, pinned.reason, "runtime-pin", `runtime-pin:${row.role}:${[...seatable].sort().join(",")}`);
            continue;
          }
          await releaseHold(c, cfg, row, "runtime-pin");
          // The sandbox policy (plan task 6.1): network only to the hosts the role names, only where
          // the lane and grade allow it, and only on a runtime that can limit it to those hosts.
          const net = sandboxNetwork(cfg, row.body, pkg.body, lane, pinned.offer);
          if (net.held) {
            await holdRun(c, cfg, row, pkg.id, net.held.slice(0, 300), "sandbox", `sandbox:${row.role}:${lane}`);
            continue;
          }
          // A checkout-runtime hold is decided below, once the author offer is known.
          if (row.body.waiting_key !== CHECKOUT_RUNTIME_KEY) await releaseHold(c, cfg, row, "sandbox");
          const offer = net.offer;
          const project = pkg.body?.project;
          const owner = typeof project === "string" && project ? await ownerOf(c, "package", pkg.id) : null;
          const projPrefs: ProjectRuntimePrefs | null = owner ? await projectRuntimePrefs(c, owner.org_id, project) : null;
          const capText = pkg.capture_id
            ? ((await c.query<{ text: string | null }>("select body->>'text' as text from captures where id = $1", [pkg.capture_id])).rows[0]?.text ?? null)
            : null;
          const capPrefs = parseCaptureRuntimeTags(capText);
          const pkgSpec = await resolveSavedWorkflowSpec(c, { package_id: row.package_id, role: row.role }, pkg.body);
          let runtime: string | null;
          let model: string | undefined;
          let effort: string | undefined;
          let checkerSwitch: { from: string; to: string; reason: "usage-limit" | "unavailable"; until?: string; why?: string } | undefined;
          let authorSwitch: { from: string; to: string; why: string } | undefined;
          // The card's chosen checker: the request's, the workflow's, the column's or the project's pick.
          const preferredChecker =
            capPrefs.checker?.ecosystem ??
            specStageAgent(pkgSpec, "pre-check") ??
            projPrefs?.laneAgents?.["agent-check"] ??
            projPrefs?.checker;
          // What the daemon last said about each agent, read only when a seat changes or a check waits.
          const seatFacts = async (extra: Partial<SeatFacts>): Promise<SeatFacts> => ({
            status: readyNotes((await c.query<{ value: string }>("select value from settings where key = 'runtime_status'")).rows[0]?.value),
            benched,
            offered: offer,
            daemonOffered: runtimes,
            ...extra,
          });
          if (row.role === "pre-check") {
            if (pkg.status !== "in-verification") {
              logWhyWaiting(row, `its package is ${pkg.status}, not in verification`);
              continue;
            }
            const a = await latestAuthorRun(c, pkg.id, pkg.revision);
            const authorRuntime = runtimeName(a?.body.runtime?.provider);
            const samePicked = Boolean(preferredChecker) && runtimeName(preferredChecker) === authorRuntime && (await policySameAgentCheck(c, pkg)) !== null;
            runtime = pickChecker(offer, authorRuntime, verifiedOverride(row.body), preferredChecker, samePicked);
            // Another independent agent only: a spent one is never swapped for the author's own.
            runtime = spareOf(runtime, Boolean(preferredChecker) && runtimeName(preferredChecker) === runtime,
              (left) => pickChecker(left, authorRuntime, false, preferredChecker, samePicked), offer);
            // The chosen checker's limit is used up: another vendor's agent that is not used up takes the
            // check, never the author's runtime, recorded on the run and shown on the card (the owner's
            // choice, Dec 2026, amending ADR 0024 for this one cause). A check that already failed still
            // needs its signed override (preCheckClaimGate), so this never shops for a pass.
            const chosenUntil = runtime ? spent.get(runtime) : undefined;
            if (runtime && chosenUntil) {
              const other = pickChecker(offer.filter((r) => !spent.has(r) && r !== authorRuntime), authorRuntime, false);
              if (other && other !== authorRuntime) {
                checkerSwitch = { from: runtime, to: other, reason: "usage-limit", until: new Date(chosenUntil).toISOString() };
                runtime = other;
              }
            }
            // The chosen checker could not take the check and another independent agent did: said on the card.
            const chosenChecker = preferredChecker ? runtimeName(preferredChecker) : "";
            // An owner-override check on the author's own runtime is not a swap to another agent.
            if (runtime && !checkerSwitch && chosenChecker && runtime !== chosenChecker && runtime !== authorRuntime) {
              const why = whyUnavailable(chosenChecker, await seatFacts({ author: authorRuntime }));
              checkerSwitch = { from: chosenChecker, to: runtime, reason: "unavailable", why: unavailablePhrase(why) };
            }
            if (runtime) {
              model = resolveRunModel(runtime, capPrefs.checker, projPrefs?.checker, projPrefs?.checkerModel);
              effort = resolveRunEffort(runtime, capPrefs.checker, projPrefs?.checker, projPrefs?.checkerReasoning);
            }
            if (!runtime && offer.length > 0) {
              // Held, not skipped silently: say why on the run and in the office, replacing any older hold.
              // This covers an offer of only the author's runtime, and one of runtimes that cannot check.
              const hold = independentCheckHold(chosenChecker || undefined, await seatFacts({ author: authorRuntime }), CHECKER_ORDER, samePicked);
              await holdRun(c, cfg, row, pkg.id, hold.slice(0, 300), "independent-runtime");
            } else if (!runtime) {
              logWhyWaiting(row, `no agent was ready to check it (offered: none; the author ran on ${authorRuntime || "an unknown runtime"})`);
            }
          } else {
            const preferredAuthor =
              capPrefs.author?.ecosystem ??
              specStageAgent(pkgSpec, "author") ??
              projPrefs?.laneAgents?.drafting ??
              projPrefs?.author;
            // A checkout run goes only to a runtime that can author in a checkout: Claude Code or Codex,
            // or Grok CLI or OpenCode when the card picked them.
            const checkoutAuthors = checkoutAuthorsFor(preferredAuthor ? runtimeName(preferredAuthor) : "");
            const authors = row.body.checkout ? offer.filter((r) => checkoutAuthors.includes(r)) : offer;
            if (!authors.length && offer.length) {
              // Held, not skipped silently: say why on the run, replacing any older hold.
              await holdRun(c, cfg, row, pkg.id, CHECKOUT_RUNTIME_HOLD, "sandbox", CHECKOUT_RUNTIME_KEY);
              continue;
            }
            if (row.body.waiting_key === CHECKOUT_RUNTIME_KEY) await releaseHold(c, cfg, row, "sandbox");
            runtime = pickRuntime(authors, preferredAuthor, preferredChecker);
            runtime = spareOf(runtime, Boolean(preferredAuthor) && runtimeName(preferredAuthor) === runtime, (left) => pickRuntime(left, undefined, preferredChecker), authors);
            // The chosen author could not take the card and the next ready agent did (ADR 0024 decision 6):
            // recorded on the run and said on the card, never silent.
            const chosenAuthor = preferredAuthor ? runtimeName(preferredAuthor) : "";
            if (row.role === "author" && runtime && chosenAuthor && runtime !== chosenAuthor) {
              const why = whyUnavailable(chosenAuthor, await seatFacts(row.body.checkout ? { checkoutAuthors } : {}));
              authorSwitch = { from: chosenAuthor, to: runtime, why: unavailablePhrase(why) };
            }
            if (runtime) {
              model = resolveRunModel(runtime, capPrefs.author, projPrefs?.author, projPrefs?.authorModel);
              effort = resolveRunEffort(runtime, capPrefs.author, projPrefs?.author, projPrefs?.authorReasoning);
            }
          }
          if (!runtime) {
            await releaseHold(c, cfg, row, "usage-limit");
            if (row.role !== "pre-check") logWhyWaiting(row, `no agent was ready to run it (offered: ${offer.join(", ") || "none"})`);
            continue;
          }
          const resets = spent.get(runtime);
          if (resets) {
            await holdRun(c, cfg, row, pkg.id, usageHoldReason(runtime, resets, row.role === "pre-check"), "usage-limit", `usage-limit:${runtime}`);
            continue;
          }
          await releaseHold(c, cfg, row, "usage-limit");
          if (row.role === "pre-check") {
            if (!model && countedProvider(runtime)) {
              model = defaultCheckerModel(runtime, needsOf(pkg.body).grade, reportedModels.get(runtime));
              if (!model) {
                await holdRun(c, cfg, row, pkg.id, `No registered checker model is available for ${runtime} and this grade.`, "runtime-pin");
                continue;
              }
            } else if (model && countedProvider(runtime) && !checkerModelAdmitted(runtime, needsOf(pkg.body).grade, model)) {
              // A chosen model (a request tag or the project's pick) passes the same registry and grade
              // filter as the default, never around it.
              await holdRun(c, cfg, row, pkg.id, `The chosen checker model ${model} is not a registered checker model for ${runtime} at this grade.`.slice(0, 300), "runtime-pin");
              continue;
            }
            const gate = await preCheckClaimGate(c, row.package_id, row.package_revision, row.id, null, "claim");
            if (gate !== "ok") {
              await stopQueuedRun(
                c,
                cfg,
                row,
                gate === "drift"
                  ? "Stopped because the deliverable changed after this check was queued."
                  : "Stopped because a fail on this deliverable still stands and this check has no signed override.",
              );
              continue;
            }
          }
          // A Nuclear run without its verified pack fails here, before any budget or claim is taken.
          if (await blockedByNuclearPack(c, cfg, row, pkg.body)) continue;
          // Likewise a pack-workflow run without its verified pack.
          if (await blockedByWorkflowPack(c, cfg, row, pkg.body)) continue;
          const baseline = `${row.role === "pre-check" ? "checker" : "author"}-${runtime}`;
          // Budgets: the run's reservation is taken before anything moves, or a hard cap holds it here
          // and the package stays where it was (plan task 5.2).
          const budget = await reserveForRun(c, row, baseline, ceiling);
          if ("held" in budget) {
            await holdRun(c, cfg, row, pkg.id, budget.held.reason.slice(0, 300), "budget", `budget:${budget.held.budget}`);
            continue;
          }
          await releaseHold(c, cfg, row, "budget");
          if (row.role === "author" && pkg.status === "released") {
            const next = kernel(
              decide({ status: pkg.status, action: "claim", actor_kind: "agent", actor_id: baseline, ...(preparation?{preparation}:{}) }),
              "claim",
            );
            await c.query("update packages set status = $3, updated_at = now() where id = $1 and revision = $2", [pkg.id, pkg.revision, next]);
            await appendEvent(c, "package.claimed", pkg.id, { kind: "agent", id: baseline }, { revision: pkg.revision, status: next });
          }
          if (checkerSwitch) {
            await appendEvent(c, "run.checker-switched", row.id, SYSTEM, { package: pkg.id, role: row.role, revision: pkg.revision, ...checkerSwitch });
          }
          if (authorSwitch) {
            await appendEvent(c, "run.author-switched", row.id, SYSTEM, { package: pkg.id, role: row.role, revision: pkg.revision, ...authorSwitch });
          }
          const started = await startRun(c, cfg, row, runtime, baseline, net.hosts, budget.reservedSeconds, ceiling ? minutesUp(ceiling.runSeconds + ceiling.marginSeconds) : null, model,
            // Only a daemon that said it reads the field is sent it: an older one refuses a job with a field it does not know.
            supportsReasoningEffort ? effort : undefined);
          if (row.role === "pre-check") {
            await pinDispatchedDigest(c, row.package_id, row.package_revision, row.id);
            await consumeClaimedOverride(c, row.package_id, row.package_revision, row.id);
          }
          return started;
        }
        // Intake reads the capture and its attachments: only a runtime its lane admits may.
        // Lock the queued run first so hold/stop decisions serialize with concurrent claims or dismissals.
        const locked=await c.query<typeof row>("select *,created_at::text as created_key from runs where id=$1 and status='queued' for update skip locked",[row.id]);
        if(!locked.rows[0]) continue;row=locked.rows[0];
        if(!legacyRun(row)) continue;
        // The shared marking lock covers marked captures; the row lock also covers an unmarked one.
        const capture = (await c.query<{ body: Json }>("select body from captures where id = $1 for share", [row.package_id])).rows[0]?.body;
        if (!pendingIntake(capture)) {
          await stopQueuedRun(c, cfg, row, "Stopped because the capture is no longer pending.");
          continue;
        }
        const capOwner = await ownerOf(c, "capture", row.package_id);
        const practiceIntake = await isPracticeProject(c, captureProjectId(capture.text), capOwner?.org_id);
        const intakeOffer = practiceOffer(runtimes, practiceIntake, "intake");
        if (practiceIntake && !intakeOffer.length) {
          await holdRun(c, cfg, row, row.package_id, PRACTICE_RUNTIME_HOLD, "runtime-pin", PRACTICE_HOLD_KEY);
          continue;
        }
        if (row.body.waiting_key === PRACTICE_HOLD_KEY) await releaseHold(c, cfg, row, "runtime-pin");
        const capLane = await laneOf(c, "capture", row.package_id, capture.lane);
        const admittedIntake = admitted(capLane, intakeOffer);
        if (capLane && intakeOffer.length === 0) {
          // Nothing is on offer at all: no agent is installed and signed in, whatever the lane.
          await holdRun(c, cfg, row, row.package_id, NO_AGENT_HOLD, "lane", `no-agent:${capLane}`);
          continue;
        }
        if (admittedIntake.length === 0) {
          // An unclassified capture has no lane to be admitted to: its hold is its own.
          await holdRun(c, cfg, row, row.package_id, laneHoldReason(capLane), "lane", capLane ? `lane-admission:${capLane}` : undefined);
          continue;
        }
        const pinnedIntake = await pinnedOffer(c, admittedIntake, "intake", artifacts);
        if (pinnedIntake.reason) {
          await holdRun(c, cfg, row, row.package_id, pinnedIntake.reason, "runtime-pin", `runtime-pin:intake:${[...admittedIntake].sort().join(",")}`);
          continue;
        }
        const netIntake = sandboxNetwork(cfg, row.body, undefined, capLane ?? "restricted", pinnedIntake.offer);
        if (netIntake.held) {
          await holdRun(c, cfg, row, row.package_id, netIntake.held.slice(0, 300), "sandbox", `sandbox:intake:${capLane}`);
          continue;
        }
        const intakeSpec = await resolveSavedWorkflowSpec(c, { package_id: row.package_id, role: "intake" }, undefined);
        const preferredIntake = intakeSpec ? (await intakeStepOf(c, row, intakeSpec, await seatedAuthor(c)))?.info.agent : undefined;
        const runtime = spareOf(pickRuntime(netIntake.offer, preferredIntake), Boolean(preferredIntake), (left) => pickRuntime(left), netIntake.offer);
        if (!runtime) {
          logWhyWaiting(row, `no agent was ready to read it (offered: ${netIntake.offer.join(", ") || "none"})`);
          continue;
        }
        const intakeResets = spent.get(runtime);
        if (intakeResets) {
          await holdRun(c, cfg, row, row.package_id, usageHoldReason(runtime, intakeResets), "usage-limit", `usage-limit:${runtime}`);
          continue;
        }
        await releaseHold(c, cfg, row, "usage-limit");
        // An intake run whose capture is tagged for a workflow needs that pack, or it fails here.
        if (await blockedByWorkflowPack(c, cfg, row, undefined)) continue;
        const budget = await reserveForRun(c, row, `intake-${runtime}`, ceiling);
        if ("held" in budget) {
          await holdRun(c, cfg, row, row.package_id, budget.held.reason.slice(0, 300), "budget", `budget:${budget.held.budget}`);
          continue;
        }
        await releaseHold(c, cfg, row, "budget");
        await releaseHold(c, cfg, row, "sandbox");
        return await startRun(c, cfg, row, runtime, `intake-${runtime}`, netIntake.hosts, budget.reservedSeconds, ceiling ? minutesUp(ceiling.runSeconds + ceiling.marginSeconds) : null);
       } catch (e) {
        // The claim rolls back; the caller fails this run in its own command and claims again.
        if (e instanceof BadQueuedRun || serverFault(e)) throw e;
        throw new BadQueuedRun(candidate.id, e);
       }
      }
    }
    return null;
  });
}

/* ---------- run custody ---------- */

const DEFAULT_LEASE_SECONDS = 90;
const leaseSeconds = (cfg: WorkConfig) => cfg.leaseSeconds ?? DEFAULT_LEASE_SECONDS;
const heartbeatSeconds = (cfg: WorkConfig) => Math.max(1, Math.floor(leaseSeconds(cfg) / 3));
const leaseFromNow = (cfg: WorkConfig) => new Date(Date.now() + leaseSeconds(cfg) * 1000).toISOString();
const tokenHash = (t: string) => createHash("sha256").update(t).digest();

/** Constant-time check that `token` is the claim token this run was handed. */
/** Whether the controller looks to have been absent: no sweep for longer than a lease (the machine slept). */
function controllerAbsent(cfg: WorkConfig): boolean {
  const sup = cfg.supervision;
  return Boolean(sup && sup.sweepSeconds > 0 && sup.lastSweepAt !== undefined
    && Date.now() - sup.lastSweepAt > Math.max(leaseSeconds(cfg), 3 * sup.sweepSeconds) * 1000);
}

/** Whether most active runs look dead at once right now: an apparent outage (see sweepLost). */
async function outageNow(c: Tx): Promise<boolean> {
  const r = await c.query<{ active: number; lapsed: number }>(
    "select count(*)::int as active, count(*) filter (where lease_expires_at <= clock_timestamp())::int as lapsed from runs where status = 'running'");
  const { active = 0, lapsed = 0 } = r.rows[0] ?? {};
  return active >= 3 && lapsed * 2 > active;
}

/**
 * Why a heartbeat or completion that reaches a lapsed lease before the sweep may still count, or
 * null: the lease was granted before this controller started, the controller was absent, or most
 * runs lapsed together (an apparent outage). The sweep applies the same reasons, so whichever comes
 * first, a live daemon is never stopped by the controller's own interruption.
 */
async function leaseGrace(c: Tx, cfg: WorkConfig, runId: string): Promise<string | null> {
  const sup = cfg.supervision;
  if (!sup) return null;
  if ((await c.query("select 1 from runs where id = $1 and body ? 'scram_id'", [runId])).rowCount) return null;
  if (!sup.issued?.has(runId)) return "the lease was granted before the controller restarted";
  if (controllerAbsent(cfg)) return "the controller was not sweeping when the lease lapsed";
  // An outage, once seen, lasts a lease: runs that come back one by one each count, even after
  // the rest have made the lapsed ones a minority again.
  if (sup.outageUntil !== undefined && Date.now() < sup.outageUntil) return "most active runs lapsed at once, which looks like an outage";
  if (await outageNow(c)) {
    const until = Date.now() + leaseSeconds(cfg) * 1000;
    afterCommit(c, () => (sup.outageUntil = until));
    return "most active runs lapsed at once, which looks like an outage";
  }
  return null;
}

/**
 * Renews a lapsed lease without a heartbeat, counting it on the run (grace_renewals) so the bound
 * holds across controller restarts.
 */
async function renewLease(c: Tx, cfg: WorkConfig, row: { id: string; package_id: string; body: Json }, reason: string): Promise<string> {
  const lease = leaseFromNow(cfg);
  issuedLease(c, cfg, row.id);
  const grace = (row.body.grace_renewals ?? 0) + 1;
  await c.query(
    "update runs set lease_expires_at = $2, body = jsonb_set(jsonb_set(body, '{lease_expires_at}', to_jsonb($3::text)), '{grace_renewals}', to_jsonb($4::int)) where id = $1 and status = 'running'",
    [row.id, lease, lease, grace]);
  await appendEvent(c, "run.lease-renewed", row.id, SYSTEM, { package: row.package_id, lease_expires_at: lease, reason, grace_renewals: grace });
  return lease;
}

/** The largest PostgreSQL int (int4), the type of run_events.origin. */
const PG_INT_MAX = 2147483647;

/**
 * Stores a log post's normalized events in order (specification 20). A permission request becomes
 * a run.waiting event naming the tool and the digest of its input (plan task 2.9), and a breaker
 * notice becomes run.breaker, so both reach the office and the stream.
 */
/**
 * Text from a run with every U+0000 replaced by U+FFFD. PostgreSQL stores no U+0000 in text or jsonb,
 * so one in an agent's output would fail every log post after it and the run would lose its lease
 * (review API-10). Applies to strings inside arrays and objects too.
 */
export function withoutNul<T>(v: T): T {
  if (typeof v === "string") return (v.includes("\u0000") ? v.replace(/\u0000/g, "\uFFFD") : v) as T;
  if (Array.isArray(v)) return v.map(withoutNul) as T;
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[withoutNul(k)] = withoutNul(x);
    return out as T;
  }
  return v;
}

/** At most this many raw log lines are kept for a run; past it, the oldest go and a marker says so. */
export const MAX_RUN_LOG_LINES = 5000;
/** One log line keeps at most this many UTF-8 bytes (256 KiB); the rest of the line is cut at a character boundary. */
export const MAX_RUN_LOG_LINE_BYTES = 256 * 1024;
/** A run's stored log (every line, the marker included) holds at most this many UTF-8 bytes (16 MiB); past it, the oldest lines go. */
export const MAX_RUN_LOG_BYTES = 16 * 1024 * 1024;
/** What every marker line starts with. Logs stored before the wording changed start with it too. */
export const LOG_TRIMMED_PREFIX = "[Control Rod kept only the last ";
/** The first line of a run log that went past MAX_RUN_LOG_LINES or MAX_RUN_LOG_BYTES. */
export const LOG_TRIMMED = `${LOG_TRIMMED_PREFIX}part of this log: at most ${MAX_RUN_LOG_LINES - 1} lines and ${MAX_RUN_LOG_BYTES / (1024 * 1024)} MiB, so the earliest lines are gone. The run's events are all kept.]`;

/**
 * A log line cut to MAX_RUN_LOG_LINE_BYTES of UTF-8. The cut falls between characters: it backs up
 * past any continuation bytes, so a multi-byte character or a surrogate pair is kept whole or not at all.
 */
export function cutLogLine(line: string, max = MAX_RUN_LOG_LINE_BYTES): string {
  // A UTF-16 unit is at most 3 bytes, so a line this short cannot be over.
  if (line.length * 3 <= max) return line;
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= max) return line;
  let end = max;
  while (end > 0 && (bytes[end]! & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end).toString("utf8");
}

async function recordRunEvents(c: Tx, cfg: WorkConfig, row: RunRow, raw: unknown, from?: unknown, known?: string[], stored: { seq: number; event: unknown }[] = []): Promise<number | undefined> {
  raw = maskSecretsDeep(withoutNul(raw), { known });
  if (!Array.isArray(raw)) throw new Refusal(400, "invalid", "events must be a list");
  if (raw.length > 500) throw new Refusal(400, "too-many-lines", "Send at most 500 events per batch");
  for (const e of raw) validate(cfg, "NormalizedEvent.json", e);
  if (from !== undefined && !(Number.isInteger(from) && (from as number) >= 0)) throw new Refusal(400, "invalid", "events_from must be a whole number");
  // run_events.origin is a PostgreSQL int (migration 014): every origin this batch writes must fit,
  // or the insert fails inside the command's transaction. Every refusal here comes before any query.
  // events_from itself must fit too: an empty batch can still write a dropped marker at it.
  if (from !== undefined && (from as number) + Math.max(raw.length, 1) - 1 > PG_INT_MAX) throw new Refusal(400, "invalid", "events_from is out of range");
  // Read under the run row lock every time: a value remembered from an earlier batch could be stale
  // when two batches for one run overlap.
  const last = (await c.query<{ n: number; o: number | null }>(
    "select coalesce(max(seq), 0)::int as n, max(origin)::int as o from run_events where run_id = $1", [row.id])).rows[0]!;
  let seq = last.n;
  let lastOrigin = last.o;
  let events = raw as Json[];
  let origin: number | undefined;
  if (from !== undefined) {
    // Keep each daemon event once: drop what an earlier delivery of this batch already recorded.
    const received = last.o === null ? 0 : last.o + 1;
    origin = from as number;
    if (origin < received) {
      events = events.slice(received - origin);
      origin = received;
    } else if (origin > received && seq < MAX_RUN_EVENTS) {
      seq++;
      const dropped = { kind: "dropped", at: now(), dropped: origin - received };
      await c.query("insert into run_events (run_id, seq, body) values ($1, $2, $3)", [row.id, seq, dropped]);
      stored.push({ seq, event: dropped });
    }
  }
  for (const e of events) {
    if (seq >= MAX_RUN_EVENTS) {
      if (seq === MAX_RUN_EVENTS) {
        seq++;
        const notice = { kind: "notice", at: now(), text: `This run produced more than ${MAX_RUN_EVENTS} events; later ones are in the raw log only.` };
        await c.query("insert into run_events (run_id, seq, body) values ($1, $2, $3)", [row.id, seq, notice]);
        stored.push({ seq, event: notice });
      }
      // Past the cap only the ending is still kept, so a run's story never stops short of it.
      if (e.kind !== "exit") {
        if (origin !== undefined) origin++;
        continue;
      }
    }
    seq++;
    await c.query("insert into run_events (run_id, seq, body, origin) values ($1, $2, $3, $4)", [row.id, seq, e, origin ?? null]);
    if (origin !== undefined) lastOrigin = origin;
    stored.push({ seq, event: e });
    if (origin !== undefined) origin++;
    const agent: Actor = { kind: "agent", id: row.body.agent_baseline };
    if (e.kind === "permission_request")
      await appendEvent(c, "run.waiting", row.id, agent, { package: row.package_id, role: row.role, tool: e.tool, summary: e.summary,
        input_digest: e.input_digest, observed: "PermissionRequest hook; print mode refuses the tool, so the run continues without it" });
    if (e.kind === "notice" && typeof e.text === "string" && e.text.startsWith("Breaker"))
      await appendEvent(c, "run.breaker", row.id, agent, { package: row.package_id, role: row.role, text: e.text });
  }
  return seq > last.n ? seq : undefined;
}

/**
 * Whether the stored log ends inside a private key that began in an earlier batch (its BEGIN line
 * is kept, masked, so it is still found). Only the last lines that name a key are read.
 */
async function keyOpenInLog(c: Tx, runId: string): Promise<boolean> {
  const r = await c.query<{ e: string }>(
    `select e from unnest((select log from runs where id = $1)) with ordinality as t(e, ord)
      where e like '%PRIVATE KEY%-----%' order by ord desc limit 1`, [runId]);
  const last = r.rows[0]?.e;
  if (last === undefined || !openKeyAfter([last])) return false;
  // Open only if every line after that BEGIN line could still be key body.
  const after = await c.query<{ e: string }>(
    `with l as (select e, ord from unnest((select log from runs where id = $1)) with ordinality as t(e, ord))
     select e from l where ord > (select max(ord) from l where e like '%PRIVATE KEY%-----%') order by ord`, [runId]);
  return openKeyAfter(after.rows.map((x) => x.e), true);
}

/** At most this many lease renewals without a heartbeat; a heartbeat resets the count. */
const MAX_GRACE_RENEWALS = 1;

/** Notes, once the transaction commits, that this controller process issued or renewed a run's lease. */
function issuedLease(c: Tx, cfg: WorkConfig, runId: string): void {
  const sup = cfg.supervision;
  if (!sup) return;
  afterCommit(c, () => (sup.issued ??= new Set()).add(runId));
}

/**
 * Whether a completion proves every process of the run ended: its scope reported empty (cgroup),
 * or no process was started at all. Process group containment, or no proof, does not.
 */
function provesEnded(row: RunRow, body: Json): boolean {
  if (body?.containment === "none") return true;
  const containment = body?.containment ?? row.body.receipt?.containment;
  return containment === "cgroup" && (row.body.receipt?.containment ?? "cgroup") === "cgroup";
}

/**
 * A run that ended without succeeding and without proof that all its processes ended keeps an
 * unknown outcome, so requeue waits for a person to reconcile (a process that left its group may
 * still run). Only a cgroup, or a run that started no process, proves it.
 */
function holdIfUnproven(row: RunRow, finished: Json, body: Json): void {
  if (finished.status === "succeeded" || provesEnded(row, body)) return;
  finished.outcome_unknown = { since: now(), reason: body?.containment === "process-group"
    ? "process group containment cannot prove every process of the run stopped"
    : "the daemon sent no proof that every process of the run stopped" };
}

/** Records the spawn receipt a completion carries, when no log post recorded it first. */
function takeReceipt(cfg: WorkConfig, row: RunRow, finished: Json, body: Json): void {
  if (body?.receipt === undefined) return;
  validate(cfg, "OwnershipReceipt.json", body.receipt);
  if (body.receipt.generation !== (row.body.generation ?? 1)) throw new Refusal(409, "receipt-mismatch", "The spawn receipt names another attempt of this run");
  if (row.body.receipt && !sameReceipt(row.body.receipt, body.receipt)) throw new Refusal(409, "receipt-mismatch", "This run already has a different spawn receipt on record");
  finished.receipt ??= body.receipt;
}

/** Whether two spawn receipts name the same process of the same attempt. */
function sameReceipt(a: Json, b: Json): boolean {
  return a.pid === b.pid && a.pgid === b.pgid && a.process_start === b.process_start && a.boot_id === b.boot_id && a.generation === b.generation
    && a.containment === b.containment && (a.unit ?? null) === (b.unit ?? null);
}

/** The generation fence: refuses a report from an attempt that a later attempt superseded. */
async function requireCurrentGeneration(c: Tx, row: RunRow): Promise<void> {
  const r = await c.query<{ g: number | null }>(
    "select max((body->>'generation')::int) as g from runs where package_id = $1 and package_revision = $2 and role = $3 and round = $4",
    [row.package_id, row.package_revision, row.role, row.round]);
  const newest = r.rows[0]?.g ?? null;
  if (newest !== null && (row.body.generation ?? 1) < newest)
    throw new Refusal(409, "superseded", "A later attempt of this run has started; this attempt can no longer report");
}

/**
 * Settles a run's unknown outcome with its evidence (specification 22). Only an unreconciled hold is
 * settled; the first reconciliation stands. Returns whether this call settled it.
 */
async function reconcileTx(c: Tx, cfg: WorkConfig, row: RunRow, disposition: "completed-late" | "process-gone" | "abandoned", evidence: string, by: Actor): Promise<boolean> {
  const fresh = (await c.query<{ body: Json; status: string }>("select body, status from runs where id = $1", [row.id])).rows[0];
  if (!fresh?.body.outcome_unknown || fresh.body.reconciliation) return false;
  const reconciliation = { disposition, evidence: evidence.slice(0, 2000), recorded_at: now(), by };
  const body = { ...fresh.body, reconciliation };
  validate(cfg, "Run.json", body);
  await c.query("update runs set body = $2 where id = $1", [row.id, body]);
  await appendEvent(c, "run.reconciled", row.id, by, { package: row.package_id, role: row.role, disposition });
  return true;
}

/**
 * A daemon's restart evidence (runner route): from its retained spawn receipt it found the run's
 * process gone, or stopped it after verifying the receipt. A run still marked running is retired
 * as lost and settled at once; a lost run's unknown outcome is settled.
 */
export async function runEvidence(db: Db, cfg: WorkConfig, runId: string, body: Json) {
  const observation = body?.observation;
  if (observation !== "process-gone" && observation !== "processes-remain") throw new Refusal(400, "invalid", "observation must be process-gone or processes-remain");
  validate(cfg, "OwnershipReceipt.json", body?.receipt);
  return command(db, "run.reconcile-evidence", async (c) => {
    await enterScramGate(c);
    const row = await lockRun(c, runId);
    requireLegacyRun(row);
    if (!holdsClaim(row.claim_token_hash, body.claim_token)) throw new Refusal(403, "stale-claim", "This claim token does not hold the run");
    const r = body.receipt as Json;
    if (r.generation !== (row.body.generation ?? 1)) throw new Refusal(409, "receipt-mismatch", "The receipt names another attempt of this run");
    if (row.body.receipt && !sameReceipt(row.body.receipt, r)) throw new Refusal(409, "receipt-mismatch", "The receipt does not match the one on record for this run");
    const agent: Actor = { kind: "agent", id: row.body.agent_baseline };
    if (observation === "processes-remain") {
      // The daemon could not stop what an earlier daemon left of this run (issue #178): say so on the
      // run, so a person sees it and can end those processes. The outcome stays unknown.
      const said = `Processes of this run are still running after the daemon restarted, and the daemon could not stop them (leader ${r.pid}, process group ${r.pgid}). Stop them yourself, then reconcile the run.`;
      if (row.status === "running" || (row.body.outcome_unknown && !row.body.reconciliation)) {
        const next = { ...row.body, error: said,
          ...(row.status === "running" ? { status: "lost", finished_at: now(), label: "Lost",
            outcome_unknown: { since: now(), reason: "the daemon restarted and could not stop the run's processes" } } : {}) };
        delete next.lease_expires_at;
        validate(cfg, "Run.json", next);
        await c.query("update runs set status = $3, body = $2 where id = $1", [row.id, next, row.status === "running" ? "lost" : row.status]);
        if (row.status === "running") {
          await appendEvent(c, "run.lost", row.id, SYSTEM, { package: row.package_id, role: row.role, round: row.round });
          await recordCheckerAttempt(c, cfg.ajv, { ...row, status: "lost", body: next });
          await scramRunEnded(c, row.id);
        }
      }
      await appendEvent(c, "run.evidence", row.id, agent, { package: row.package_id, observation, containment: r.containment, evidence: said });
      return { run_id: runId, reconciled: false };
    }
    // Only a cgroup proves every process of the run gone; process group evidence cannot see a
    // process that left the group, so it is recorded but leaves the outcome unknown for a person.
    const whole = r.containment === "cgroup";
    const evidence = whole
      ? `After a restart the daemon confirmed scope ${String(r.unit ?? "")} empty (leader ${r.pid}, boot ${r.boot_id}), stopping what it held after verifying its receipt. No completion was reported.`
      : `After a restart the daemon found leader ${r.pid} and its process group gone (boot ${r.boot_id}); process group containment cannot see processes that left the group.`;
    if (row.status === "running") {
      const lost = { ...row.body, status: "lost", finished_at: now(), label: "Lost",
        error: whole || row.role === "pre-check"
          ? "The runner restarted mid-run. Its process is gone and nothing was reported."
          : "The runner restarted mid-run. A stray process could still be changing files, so it waits for you.",
        outcome_unknown: { since: now(), reason: "the daemon restarted before the run's completion was reported" } };
      delete lost.lease_expires_at;
      validate(cfg, "Run.json", lost);
      await c.query("update runs set status = 'lost', body = $2 where id = $1", [row.id, lost]);
      await appendEvent(c, "run.lost", row.id, SYSTEM, { package: row.package_id, role: row.role, round: row.round });
      await recordCheckerAttempt(c, cfg.ajv, { ...row, status: "lost", body: lost });
      await scramRunEnded(c, row.id);
    }
    if (!whole) {
      await appendEvent(c, "run.evidence", row.id, agent, { package: row.package_id, observation: "process-gone", containment: r.containment, evidence });
      // A checker works read-only in its sandbox, so a stray process of it cannot change the work.
      if (row.role === "pre-check") await retryLostRun(c, cfg, row.id, false);
      return { run_id: runId, reconciled: false };
    }
    const reconciled = await reconcileTx(c, cfg, row, "process-gone", evidence, agent);
    await retryLostRun(c, cfg, row.id, true);
    return { run_id: runId, reconciled };
  });
}

/**
 * A run lost when the runner restarted (issue #438) runs again once on its own, where the signing
 * policy lets cards run on their own and the restarted runner accounted for the run: an author only
 * when its scope was proved empty (`proven`), a check also on process group evidence, because a
 * checker works read-only. A process group cannot prove a writing process that left it stopped, so
 * a lost author on process group containment keeps waiting for a person. Once per run chain, never
 * after the owner asked it to stop, and only while the card still waits on this run. Product
 * default (change record lost-run-retry).
 */
async function retryLostRun(c: Tx, cfg: WorkConfig, runId: string, proven: boolean): Promise<void> {
  const row = (await c.query<RunRow>(`select ${RUN_ROW_COLUMNS} from runs where id = $1`, [runId])).rows[0];
  if (!row || row.status !== "lost") return;
  if (row.role !== "pre-check" && !(row.role === "author" && proven)) return;
  if (row.body.requeued_as || row.body.stop_requested_at) return;
  if ((row.body.generation ?? 1) !== 1 || row.body.requeue_of) return;
  const latest = await c.query<{ id: string }>(
    "select id from runs where package_id = $1 and package_revision = $2 and role = $3 order by round desc, created_at desc limit 1",
    [row.package_id, row.package_revision, row.role]);
  if (latest.rows[0]?.id !== row.id) return;
  const pkg = await currentPackage(c, row.package_id);
  const want = row.role === "author" ? ["in-work", "released"] : ["in-verification"];
  if (!pkg || pkg.revision !== row.package_revision || !want.includes(pkg.status)) return;
  const policy = await governingPolicy(c, pkg);
  if (!policy || !(await policyReleasesNow(c, policy))) return;
  const by: Actor = { kind: "system", id: `policy:${policy.id}` };
  try {
    await requeueChecks(c, row, row.package_id, true);
  } catch (e) {
    if (e instanceof Refusal) return;
    throw e;
  }
  if (row.body.outcome_unknown && !row.body.reconciliation) {
    await reconcileTx(c, cfg, row, "abandoned",
      `The runner restarted while this check ran and found its process group gone; a checker works read-only in its sandbox, so Control Rod ran it again once, under signing policy ${policy.id} v${policy.version}.`, by);
  }
  const fresh = (await c.query<RunRow>(`select ${RUN_ROW_COLUMNS} from runs where id = $1`, [runId])).rows[0]!;
  try {
    await requeueTx(c, cfg, by, fresh, row.package_id);
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
  }
}

/** The longest reason a person may sign for an override, a recheck or a reconcile. */
const REASON_MAX = 2000;

/** What a person signs to settle a run's unknown outcome: the run, its attempt and the reason. */
export async function reconcileSubject(db: Db, user: string, packageId: string, runId: string, reason: unknown) {
  const why = typeof reason === "string" ? reason.trim() : "";
  if (!why) throw new Refusal(400, "reason-required", "Say why the run will not report, for example that its machine was replaced");
  if (why.length > REASON_MAX) throw new Refusal(400, "invalid", `The reason must be at most ${REASON_MAX} characters.`);
  const r = await db.query<RunRow>(`select ${RUN_ROW_COLUMNS} from runs where id = $1`, [runId]);
  const row = r.rows[0];
  if (!row || row.package_id !== packageId) throw new Refusal(404, "not-found", "No such run");
  if (!row.body.outcome_unknown || row.body.reconciliation) throw new Refusal(409, "not-unknown", "This run's outcome is not unknown; there is nothing to reconcile");
  await requireAuthority(db, user, "reconcile", needsOf((await currentPackage(db, packageId))?.body ?? {}));
  return { digest: digest({ act: "reconcile", run_id: runId, generation: row.body.generation ?? 1, reason: why }), reason: why };
}

/**
 * The signing policy that lets a person settle this package's unknown run outcome with a press: the
 * one that lets them send the card back with a press (reconciling is the same weight of step, and
 * as reversible: the work only runs again). Null when a passkey is needed: no policy, work the
 * policy does not cover (Nuclear, high consequence, a restricted lane), a policy whose passkey is no
 * longer valid, or one that signs send-backs.
 */
export async function reconcilePressPolicy(c: Tx, pkg: PackageRow | null | undefined): Promise<SigningPolicy | null> {
  if (!pkg) return null;
  const policy = await governingPolicy(c, pkg);
  if (!policy || modeFor(policy, "return") !== "click") return null;
  const cred = await currentCredential(c, policy.assertion.credential_id);
  if (!cred || cred.revoked) return null;
  return (await signingGaps(c, policy.signed_by, "reconcile", needsOf(pkg.body))).length === 0 ? policy : null;
}

/**
 * A person's reconciliation: the run is abandoned, with the reason as evidence. Signed with their
 * passkey, or pressed where the project's signing policy lets them send the card back with a press.
 */
export async function reconcileRun(db: Db, cfg: WorkConfig, user: string, packageId: string, runId: string, reason: unknown,
  signed: { subject_digest: string; assertion: Json } | null) {
  return command(db, "run.reconcile", async (c) => {
    const pkg = await currentPackage(c, packageId);
    const policy = signed ? null : await reconcilePressPolicy(c, pkg);
    if (!signed && !policy) throw new Refusal(403, "unsigned", "This step needs a passkey");
    if (signed) await lockSigner(c, user, String(signed.assertion.id ?? ""));
    const row = await lockRun(c, runId);
    if (row.package_id !== packageId) throw new Refusal(404, "not-found", "No such run");
    const why = typeof reason === "string" ? reason.trim() : "";
    if (!why) throw new Refusal(400, "reason-required", "Say why the run will not report");
    if (why.length > REASON_MAX) throw new Refusal(400, "invalid", `The reason must be at most ${REASON_MAX} characters.`);
    if (!row.body.outcome_unknown || row.body.reconciliation) throw new Refusal(409, "not-unknown", "This run's outcome is not unknown; there is nothing to reconcile");
    await requireAuthority(c, user, "reconcile", needsOf(pkg?.body ?? {}));
    if (signed) {
      const expected = digest({ act: "reconcile", run_id: runId, generation: row.body.generation ?? 1, reason: why });
      if (signed.subject_digest !== expected) throw new Refusal(403, "signature-mismatch", "The signature does not cover this exact reconciliation");
    }
    const evidence = signed
      ? `${user} signed that this run will not report: ${why}`
      : `${user} confirmed that this run will not report, with a press under signing policy ${policy!.id} v${policy!.version}: ${why}`;
    await reconcileTx(c, cfg, row, "abandoned", evidence, { kind: "human", id: user });
    const after = (await c.query<{ body: Json; status: string }>("select body, status from runs where id = $1", [runId])).rows[0]!;
    return { ...after.body, status: after.status };
  });
}

function holdsClaim(storedHash: string | null, token: unknown): boolean {
  if (!storedHash || typeof token !== "string" || token.length === 0) return false;
  const want = Buffer.from(storedHash, "hex");
  const got = tokenHash(token);
  return want.length === got.length && timingSafeEqual(want, got);
}

// Adding a serialized role must never activate it through legacy fallbacks.
const LEGACY_RUN_ROLES = new Set(["intake", "author", "pre-check"]);
function legacyRun(row: { role: string; body: Json }): boolean {
  return LEGACY_RUN_ROLES.has(row.role) && row.body.role === row.role;
}
function requireLegacyRun(row: { role: string; body: Json }): void {
  if (!legacyRun(row)) throw new Refusal(409,"unsupported-run-role","This run needs its own approved execution and custody path; legacy processing is refused");
}

/**
 * What a run's role asks of the network, decided against its lane and grade, and the runtimes left
 * that can hold the answer. `held` says why the run cannot go now, in words.
 */
function sandboxNetwork(cfg: WorkConfig, run: Json, pkgBody: Json | undefined, lane: string, offer: string[]): { hosts: string[]; offer: string[]; held?: string } {
  const decision = networkFor(readRoleTools(roleToolText(cfg, run, pkgBody)), lane, pkgBody?.grade);
  if (decision.refused) return { hosts: [], offer: [], held: decision.refused };
  const able = runtimesForHosts(offer, decision.hosts);
  if (!able.length && offer.length)
    return { hosts: [], offer: [], held: `This role needs network to ${decision.hosts.join(", ")}; only Claude Code can limit an agent's network to named hosts, and it is not available on the daemon here` };
  return { hosts: decision.hosts, offer: able };
}

async function startRun(c: Tx, cfg: WorkConfig, row: Json, runtime: string, baseline: string, hosts: string[], budgetCeilingSeconds: number | null = null,
  reserveMinutes: string | null = null, model?: string, reasoningEffort?: string) {
  requireLegacyRun(row as {role:string;body:Json});
  const token = randomBytes(32).toString("base64url");
  const lease = leaseFromNow(cfg);
  // The policy its agent actions run under, recorded and bound to the run by digest (plan task 6.1).
  const owner = (await c.query<{ org_id: string }>("select org_id from object_owners where object_kind = $1 and object_id = $2",
    [row.role === "intake" ? "capture" : "package", row.package_id])).rows[0];
  if (!owner) throw new Error(`run ${row.id} has no owning organization`);
  // The last word before a practice runtime gets a run: only work on the practice project.
  if (isPracticeRuntime(runtime)) {
    const projectRef = row.role === "intake"
      ? captureProjectId((await c.query<{ text: string | null }>("select body->>'text' as text from captures where id = $1", [row.package_id])).rows[0]?.text)
      : (await c.query<{ project: string | null }>("select body->>'project' as project from packages where id = $1 and revision = $2",
        [row.package_id, row.package_revision])).rows[0]?.project;
    if (!(await isPracticeProject(c, projectRef, owner.org_id))) throw new Error(`run ${row.id} is not practice work, so no practice runtime may take it`);
  }
  const sandbox = await resolveSandboxPolicy(c, owner.org_id, hosts);
  const body = {
    ...row.body,
    sandbox_policy: sandbox.ref,
    // The ceiling its budget reservation was sized from; the sweep stops it once it has run that long.
    ...(budgetCeilingSeconds !== null ? { budget_ceiling_seconds: budgetCeilingSeconds } : {}),
    // What a reservation for it takes, whether or not a budget took one, so a budget set later counts it.
    ...(reserveMinutes !== null ? { reserve_minutes: reserveMinutes } : {}),
    agent_baseline: baseline,
    runtime: runtimeRef(runtime, model),
    ...(row.role === "pre-check" ? { checker_attempt_id: row.body.checker_attempt_id ?? `CA-${randomUUID().slice(0, 8)}` } : {}),
    status: "running",
    started_at: now(),
    label: "Starting",
    lease_expires_at: lease,
    ...(runtime === "claude" ? { permission_waits: "observed" } : runtime === "codex" ? { permission_waits: "not-observable" } : {}),
  };
  delete body.waiting_reason;
  delete body.waiting_cause;
  delete body.waiting_key;
  delete body.retry_after;
  validate(cfg, "Run.json", body);
  await c.query("update runs set status = 'running', body = $2, claim_token_hash = $3, lease_expires_at = $4 where id = $1", [
    row.id,
    body,
    tokenHash(token).toString("hex"),
    lease,
  ]);
  await appendEvent(c, "run.started", row.id, { kind: "agent", id: baseline }, { package: row.package_id, role: row.role, round: row.round, lease_expires_at: lease, ...(body.checkout ? { checkout: body.checkout } : {}) });
  issuedLease(c, cfg, row.id);
  const job = await buildJob(c, cfg, body, runtime, hosts);
  const pin = await activePin(c, runtime, row.role);
  return { ...job, sandbox_policy: sandbox.body, sandbox_policy_digest: sandbox.ref.digest,
    claim: { token, lease_expires_at: lease, heartbeat_seconds: heartbeatSeconds(cfg) },
    ...(pin ? { runtime_pin: { runtime, digest: pin.artifact_digest } } : {}),
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}) };
}

/** Every column of runs but the log, which a run's own code never reads and which can be 16 MiB. */
export const RUN_ROW_COLUMNS = "id, package_id, package_revision, role, round, status, body, created_at, claim_token_hash, lease_expires_at, completion_key, receipt, log_total";

type RunRow = {
  id: string;
  body: Json;
  status: string;
  role: string;
  package_id: string;
  package_revision: number;
  round: number;
  claim_token_hash: string | null;
  completion_key: string | null;
  receipt: Json | null;
  /** Lines ever stored in the log (a bigint, so a string); the cursor of live log views. */
  log_total?: string;
};

async function lockRun(c: Tx, runId: string): Promise<RunRow> {
  const owner=(await c.query<{package_id:string;role:string}>("select package_id,role from runs where id=$1",[runId])).rows[0];
  if(owner && owner.role!=="intake") await currentPackage(c,owner.package_id,true);
  const r = await c.query<RunRow>(`select ${RUN_ROW_COLUMNS} from runs where id = $1 for update`, [runId]);
  const row = r.rows[0];
  if (!row) throw new Refusal(404, "not-found", "No such run");
  return row;
}

/**
 * The hot path of a log batch (about one a second per running agent), in fewer statements than
 * lockRun, requireCurrentGeneration and the lease check one after another: the same locks in the
 * same order (the package row, then the run row), and the newest generation of this attempt and
 * whether its lease lapsed read with the run row. A run's package and role never change, so they
 * are remembered after the first batch.
 */
const runSubjects = new Map<string, { package_id: string; role: string }>();
async function lockRunForLog(c: Tx, runId: string): Promise<RunRow & { lapsed: boolean; newest: number | null }> {
  let owner = runSubjects.get(runId);
  if (!owner) {
    owner = (await c.query<{ package_id: string; role: string }>("select package_id,role from runs where id=$1", [runId])).rows[0];
    if (owner) {
      if (runSubjects.size >= 10_000) runSubjects.delete(runSubjects.keys().next().value!);
      runSubjects.set(runId, owner);
    }
  }
  if (owner && owner.role !== "intake") await currentPackage(c, owner.package_id, true);
  const r = await c.query<RunRow & { lapsed: boolean; newest: number | null }>(
    `select ${RUN_ROW_COLUMNS}, (lease_expires_at is null or lease_expires_at <= clock_timestamp()) as lapsed,
       (select max((g.body->>'generation')::int) from runs g where g.package_id = runs.package_id and g.package_revision = runs.package_revision
         and g.role = runs.role and g.round = runs.round) as newest
     from runs where id = $1 for update`, [runId]);
  const row = r.rows[0];
  if (!row) throw new Refusal(404, "not-found", "No such run");
  return row;
}

const LABEL_MAX = 120;

/**
 * Whether these strings together are at most `max` bytes of UTF-8. A UTF-16 unit is at most three
 * bytes, so text short enough by its length needs no byte count (nearly every batch).
 */
function fitsFrame(parts: string[], max: number): boolean {
  let units = 0;
  for (const p of parts) units += p.length;
  if (units * 3 <= max) return true;
  let bytes = 0;
  for (const p of parts) bytes += Buffer.byteLength(p, "utf8");
  return bytes <= max;
}

/** Which organization may watch a run live: the one that owns the run and its subject (a capture for intake), as run-reads.ts OWNED_RUNS. Ownership is never changed once written, so the answer is kept. */
const runOrgs = new Map<string, string | null>();
async function runViewerOrg(c: Tx, row: RunRow): Promise<string | undefined> {
  if (runOrgs.has(row.id)) return runOrgs.get(row.id) ?? undefined;
  const r = await c.query<{ org_id: string }>(
    `select r_owner.org_id from object_owners r_owner
      join object_owners subject_owner on subject_owner.object_id = $2
        and subject_owner.object_kind = case when $3 = 'intake' then 'capture' else 'package' end
        and subject_owner.org_id = r_owner.org_id
      where r_owner.object_kind = 'run' and r_owner.object_id = $1`, [row.id, row.package_id, row.role]);
  const org = r.rows[0]?.org_id ?? null;
  // A run without an owner yet is not remembered, so the frame is sent once ownership is written.
  if (org !== null) {
    if (runOrgs.size >= 10_000) runOrgs.delete(runOrgs.keys().next().value!);
    runOrgs.set(row.id, org);
  }
  return org ?? undefined;
}

/**
 * A log batch from the daemon, which is also its heartbeat: it renews the lease. The reply tells
 * the daemon whether the owner asked to stop the run.
 */
export async function runLog(db: Db, cfg: WorkConfig, runId: string, token: unknown, lines: string[], label?: string, receipt?: unknown, events?: unknown, eventsFrom?: unknown, egress?: unknown) {
  return command(db, "run.log", async (c) => {
    const row = await lockRunForLog(c, runId);
    requireLegacyRun(row);
    if (!holdsClaim(row.claim_token_hash, token)) throw new Refusal(403, "stale-claim", "This claim token does not hold the run");
    if (row.status !== "running") throw new Refusal(409, "not-running", `The run is ${row.status}`);
    // As requireCurrentGeneration, from the newest generation read with the row.
    if (row.newest !== null && (row.body.generation ?? 1) < row.newest)
      throw new Refusal(409, "superseded", "A later attempt of this run has started; this attempt can no longer report");
    if (row.lapsed) {
      const why = await leaseGrace(c, cfg, runId);
      if (!why) throw new Refusal(409,"run-lost","The run lease expired; a late heartbeat cannot revive it");
      await appendEvent(c, "run.lease-renewed", runId, SYSTEM, { package: row.package_id, reason: `the daemon's heartbeat reached a lapsed lease: ${why}` });
    }
    // Refuse, never truncate: a line the server drops after acknowledging it is lost for good.
    if (lines.length > MAX_LOG_LINES) {
      throw new Refusal(400, "too-many-lines", `Send at most ${MAX_LOG_LINES} lines per batch`);
    }
    const lease = leaseFromNow(cfg);
    const body = { ...row.body, lease_expires_at: lease, ...(label ? { label: withoutNul(label).slice(0, LABEL_MAX) } : {}) };
    issuedLease(c, cfg, runId);
    // A heartbeat proves the run alive: the grace bound starts over.
    delete body.grace_renewals;
    if (receipt !== undefined) {
      validate(cfg, "OwnershipReceipt.json", receipt);
      const r = receipt as Json;
      if (r.generation !== (row.body.generation ?? 1)) throw new Refusal(409, "receipt-mismatch", "The spawn receipt names another attempt of this run");
      if (row.body.receipt && !sameReceipt(row.body.receipt, r)) throw new Refusal(409, "receipt-mismatch", "This run already has a different spawn receipt on record");
      if (!row.body.receipt) {
        body.receipt = r;
        await appendEvent(c, "run.receipt", runId, { kind: "agent", id: row.body.agent_baseline }, { pid: r.pid, boot_id: r.boot_id, generation: r.generation });
      }
    }
    if (egress !== undefined) await recordEgress(c, cfg.ajv, row, egress);
    validate(cfg, "Run.json", body);
    // Secrets an agent printed are hidden before anything is stored, so no screen, export or
    // pull request body built from the log can show them (change record secret-guard).
    const known = environmentSecrets();
    const recorded: { seq: number; event: unknown }[] = [];
    const maxSeq = events !== undefined ? await recordRunEvents(c, cfg, row, events, eventsFrom, known, recorded) : undefined;
    // A heartbeat with no lines leaves the log alone: it is not rewritten, so a long log costs nothing per beat.
    let appended: { lines: string[]; total: number; stored: number; marked: boolean } | undefined;
    if (lines.length > 0) {
      // Read from the stored log under the row lock on every batch, never remembered between batches:
      // a second batch can take the lock before the first one's after-commit work has run.
      const open = await keyOpenInLog(c, runId);
      const masked = maskLines(lines.map((l) => withoutNul(l)), { known, open }).map((l) => cutLogLine(l));
      // Bounded by lines and by bytes: past either, the oldest lines go and the first line says so (review API-10).
      // One statement under the row lock lockRun took, so two beats never interleave; the trim reads
      // the stored lines in the database, so a long log never travels to this process. The same
      // statement renews the lease and counts the lines (log_total), the cursor live views hold.
      const r = await c.query<{ total: string; stored: number; marked: boolean }>(`update runs set log = x.log, log_total = runs.log_total + cardinality($2::text[]), body = $7, lease_expires_at = $8 from (
          with joined as (select e, ord from unnest((select log from runs where id = $1) || $2::text[]) with ordinality as t(e, ord)),
          had as (select coalesce((select left(e, length($5::text)) = $5::text from joined where ord = 1), false) as marked),
          kept_all as (select e, ord, octet_length(e) as n from joined where not (ord = 1 and (select marked from had))),
          total as (select count(*) as lines, coalesce(sum(n), 0) as bytes from kept_all),
          tail as (
            select e, ord from (
              select e, ord, row_number() over (order by ord desc) as rn, sum(n) over (order by ord desc) as acc from kept_all
            ) s where rn <= $3::int - 1 and acc <= $6::bigint - octet_length($4::text)
          )
          select case
            when not (select marked from had) and (select lines from total) <= $3::int and (select bytes from total) <= $6::bigint
              then (select coalesce(array_agg(e order by ord), '{}') from kept_all)
            else array[$4::text] || coalesce((select array_agg(e order by ord) from tail), '{}')
          end as log
        ) x where runs.id = $1
        returning runs.log_total::text as total, cardinality(runs.log) as stored, coalesce(left(runs.log[1], length($5::text)) = $5::text, false) as marked`, [
        runId,
        masked,
        MAX_RUN_LOG_LINES,
        LOG_TRIMMED,
        LOG_TRIMMED_PREFIX,
        MAX_RUN_LOG_BYTES,
        body,
        lease,
      ]);
      const out = r.rows[0]!;
      appended = { lines: masked, total: Number(out.total), stored: out.stored, marked: out.marked };
    } else {
      await c.query("update runs set body = $2, lease_expires_at = $3 where id = $1", [runId, body, lease]);
    }
    if (label && label !== row.body.label) {
      await appendEvent(c, "run.label", runId, { kind: "agent", id: row.body.agent_baseline }, { label: body.label, package: row.body.package_id });
    }
    if (maxSeq !== undefined || appended) {
      // Live frames go only to the organization that owns both the run and its subject, as the reads require.
      const orgId = await runViewerOrg(c, row);
      if (orgId) {
        if (appended) {
          // Masked again as the log read masks on the way out, so a frame never shows more than a read.
          const out = maskLines(appended.lines, { known });
          notifyRunLog(c, {
            orgId, runId: row.id, packageId: row.package_id,
            from: appended.total - appended.lines.length, total: appended.total, stored: appended.stored,
            ...(appended.marked ? { marker: LOG_TRIMMED } : {}),
            ...(fitsFrame(out, RUN_LOG_FRAME_MAX_BYTES) ? { lines: out } : {}),
          });
        }
        if (maxSeq !== undefined) {
          // Masked again as the events read masks on the way out.
          const shown = recorded.map(({ seq, event }) => ({ seq, event: maskSecretsDeep(event, { known }) }));
          const fits = fitsFrame([JSON.stringify(shown)], RUN_EVENTS_FRAME_MAX_BYTES) && shown.at(-1)?.seq === maxSeq;
          notifyRunActivity(c, { orgId, runId: row.id, packageId: row.package_id, maxSeq, ...(fits ? { events: shown } : {}) });
          noteRunEvents(c, orgId, row.id, row.package_id, maxSeq);
        }
      }
    }
    return { stop: Boolean(row.body.stop_requested_at), lease_expires_at: lease };
  });
}

type Supervision = NonNullable<WorkConfig["supervision"]>;

/** What a sweep pass records of itself once it is done: when it looked and, when it decided, whether an outage holds. */
function recordSweepPass(sup: Supervision, at: number, outage?: boolean): void {
  sup.lastSweepAt = Math.max(sup.lastSweepAt ?? 0, at);
  if (outage !== undefined) sup.outage = outage;
}

/**
 * A pass that found nothing lapsed, as the claim's read-only check (sweep-check.ts) finds most of
 * the time: recorded exactly as sweepLost records a pass with nothing lapsed, so a later sweep does
 * not mistake the quiet since for the machine sleeping (controllerAbsent), and an earlier outage is over.
 */
export function recordQuietSweep(cfg: WorkConfig, at = Date.now()): void {
  if (cfg.supervision) recordSweepPass(cfg.supervision, at, false);
}

/**
 * Retires running runs whose lease lapsed: the daemon died, lost its network or was killed. The
 * run becomes lost with an unknown outcome, which holds requeue until it is reconciled
 * (specification 22). Nothing is requeued and nothing is terminated; the sweep records facts.
 *
 * Two rules keep a controller's own absence from looking like dead runs:
 * - a lease this controller process never issued or renewed was granted by an earlier one, so its
 *   lapse may only reflect the restart; it is renewed once instead. So is every lapsed lease after
 *   a gap between sweeps longer than a lease, as when the machine slept;
 * - when more than half of at least three active runs look dead in one pass, that is an outage,
 *   not a fact about the runs: each such run gets one recovery lease and the outage is recorded
 *   once. A run that lapses again after its recovery lease is a fact, so no outage holds a dead
 *   run forever.
 * A heartbeat or completion that reaches a lapsed lease before the sweep does gets the same
 * treatment (leaseGrace), so a live daemon is never stopped by a controller's own restart.
 */
export async function sweepLost(db: Db, cfg: WorkConfig): Promise<string[]> {
  return command(db, "run.sweep-lost", async (c) => {
    // A lost run's unknown outcome blocks a SCRAM restart, so it lands under the gate.
    await enterScramGate(c);
    // The budget lock in the same order a claim takes it, before any event is written here: usage is
    // measured and settled under it (see settleEnded), and no sweep waits on a claim the other way.
    await c.query("select pg_advisory_xact_lock(hashtext('controlrod-budget'))");
    const sup = cfg.supervision;
    const slept = controllerAbsent(cfg);
    const at = Date.now();
    if (sup) afterCommit(c, () => recordSweepPass(sup, at));
    const r = await c.query<RunRow & { expired_at: Date }>(
      "select *, lease_expires_at as expired_at from runs where status = 'running' and lease_expires_at < now() order by created_at,id",
    );
    const lost: string[] = [];
    const definite: typeof r.rows = [];
    const doubtful: typeof r.rows = [];
    for (const row of r.rows) {
      // A run already renewed once without a heartbeat gets no more grace, whatever the reason.
      if ((row.body.grace_renewals ?? 0) >= MAX_GRACE_RENEWALS) { definite.push(row); continue; }
      // A run SCRAM told to stop gets no grace: a daemon out of contact for a whole lease counts as
      // stopped with an unknown outcome, which holds restart until it is reconciled.
      if (row.body.scram_id) { definite.push(row); continue; }
      const inherited = sup !== undefined && !sup.issued?.has(row.id);
      if (slept || inherited) {
        await renewLease(c, cfg, row, slept ? "the controller was not sweeping when this lease lapsed" : "this lease was granted before the controller restarted");
        continue;
      }
      doubtful.push(row);
    }
    const active = (await c.query<{ n: number }>("select count(*)::int as n from runs where status = 'running'")).rows[0]?.n ?? 0;
    let candidates = [...definite, ...doubtful];
    const lookingDead = candidates.length;
    // An outage heartbeats already recognized still holds for the sweep, within its window.
    const recognized = sup?.outageUntil !== undefined && Date.now() < sup.outageUntil;
    if (sup && doubtful.length > 0 && ((active >= 3 && lookingDead * 2 > active) || recognized)) {
      for (const row of doubtful) await renewLease(c, cfg, row, "a recovery lease: most active runs stopped answering at once, which looks like an outage");
      const until = Date.now() + leaseSeconds(cfg) * 1000;
      afterCommit(c, () => (sup.outageUntil = until));
      if (!sup.outage) {
        afterCommit(c, () => (sup.outage = true));
        await appendEvent(c, "runs.sweep-outage", "runs", SYSTEM, { active, looking_dead: lookingDead });
      }
      candidates = definite;
    } else if (sup) {
      afterCommit(c, () => recordSweepPass(sup, at, false));
    }
    if (sup) {
      // Forget runs that are no longer running, so the set stays the size of the live work.
      if (sup.issued?.size) {
        const live = new Set((await c.query<{ id: string }>("select id from runs where status = 'running'")).rows.map((x) => x.id));
        afterCommit(c, () => { for (const id of sup.issued ?? []) if (!live.has(id)) sup.issued?.delete(id); });
      }
    }
    for (const candidate of candidates) {
      const row=await lockRun(c,candidate.id);
      if(row.status!=="running" || !(await c.query("select 1 from runs where id=$1 and lease_expires_at < now()",[row.id])).rowCount) continue;
      const body = {
        ...row.body,
        status: "lost",
        finished_at: now(),
        label: "Lost",
        error: `Runner lost: no heartbeat from the daemon after ${String(row.body.lease_expires_at ?? "its lease")}. ${legacyRun(row) ? "Its outcome is unknown until the daemon reports what happened or a person reconciles it; then it can be requeued." : "This attempt may have retained proposals or receipts. Review its retained evidence; this role cannot be requeued. A retry requires a new authorized attempt."}`,
        outcome_unknown: { since: now(), reason: "the daemon stopped renewing the lease before the run's exit or completion was seen" },
      };
      delete body.lease_expires_at;
      validate(cfg, "Run.json", body);
      await c.query("update runs set status = 'lost', body = $2 where id = $1", [row.id, body]);
      await appendEvent(c, "run.lost", row.id, SYSTEM, { package: row.package_id, role: row.role, round: row.round });
      await recordCheckerAttempt(c, cfg.ajv, { ...row, status: "lost", body });
      await scramRunEnded(c, row.id);
      lost.push(row.id);
    }
    // Budgets (plan task 5.2): a run that has run its reserved ceiling is asked to stop on the graceful
    // path; every finished run gets its usage recorded and its reservations settled; a budget crossing
    // into near or over its limit is recorded once per window. Lost runs stay charged in full.
    // Each run is locked and rechecked as it stands (a run being completed or heartbeating right now is
    // skipped, never waited on, and looked at again next sweep), and only the stop fields are written.
    for (const row of (await c.query<{ id: string; package_id: string; role: string; round: number; body: Json }>(
      `select id, package_id, role, round, body from runs where status = 'running' and body ? 'budget_ceiling_seconds' and not body ? 'stop_requested_at'
         and (body->>'started_at')::timestamptz + make_interval(secs => (body->>'budget_ceiling_seconds')::int) < now() order by id
         for update skip locked`)).rows) {
      const stop = { stop_requested_at: now(), stop_requested_by: "its budget ceiling", label: "Stopping" };
      validate(cfg, "Run.json", { ...row.body, ...stop });
      await c.query("update runs set body = body || $2::jsonb where id = $1", [row.id, stop]);
      await appendEvent(c, "run.stop-requested", row.id, SYSTEM, { package: row.package_id, role: row.role, round: row.round, reason: "budget-ceiling" });
    }
    await settleEnded(c);
    for (const { org_id } of (await c.query<{ org_id: string }>("select distinct org_id from budgets where body->>'status' = 'active' order by org_id")).rows)
      await noteBudgetCrossings(c, org_id);
    return lost;
  });
}

/** The owner queues a new run in place of a lost, failed or stopped one. Repeating is harmless. */
/** Whether the latest check went to another agent than the chosen checker, and why (run.checker-switched). */
async function checkerSwitchOf(db: Db, runId: unknown) {
  if (typeof runId !== "string") return {};
  const e = (await db.query<{ body: Json }>(
    "select body from events where body->>'subject' = $1 and body->>'type' = 'run.checker-switched' order by seq desc limit 1", [runId])).rows[0]?.body;
  if (!e) return {};
  const d = e.data ?? {};
  return {
    checker_switch: {
      from: String(d.from),
      to: String(d.to),
      reason: d.reason === "unavailable" ? ("unavailable" as const) : ("usage-limit" as const),
      ...(d.until ? { until: String(d.until) } : {}),
      ...(d.why ? { why: String(d.why) } : {}),
    },
  };
}

/** Whether the latest author run went to another agent than the chosen author, and why (run.author-switched). */
async function authorSwitchOf(db: Db, runId: unknown) {
  if (typeof runId !== "string") return {};
  const e = (await db.query<{ body: Json }>(
    "select body from events where body->>'subject' = $1 and body->>'type' = 'run.author-switched' order by seq desc limit 1", [runId])).rows[0]?.body;
  return e ? { author_switch: { from: String(e.data.from), to: String(e.data.to), why: String(e.data.why) } } : {};
}

/** The question the card waits on, for the package view. */
async function openQuestionOf(db: Db, pkg: PackageRow, latestRunId: string | undefined) {
  if (pkg.status !== "in-work") return {};
  const q = (await openQuestions(db, [{ id: pkg.id, revision: pkg.revision, latestRunId }])).get(pkg.id);
  return q ? { question: q } : {};
}

/**
 * The person answers the question an author stopped on: the answer goes on the record and the next
 * author run starts at the same round, with the answer and the asking run's work in its brief.
 */
export async function answerQuestion(db: Db, cfg: WorkConfig, user: string, packageId: string, runId: string, body: unknown) {
  return command(db, "run.answer-question", (c) => answerQuestionTx(c, cfg, { kind: "human", id: user }, packageId, runId, body));
}

/**
 * The one answer path, for a person and for Control Rod answering by policy (question-timeout.ts).
 * `byPolicy` runs under the package lock after every other check, and returns what the answer event
 * records about the policy, or null to leave the question for the person.
 */
export async function answerQuestionTx(c: Tx, cfg: WorkConfig, by: Actor, packageId: string, runId: string, body: unknown,
  byPolicy?: (pkg: PackageRow, open: OpenQuestion) => Promise<Json | null>) {
  await enterScramGate(c);
  const pkg = await currentPackage(c, packageId, true);
  if (!pkg) throw new Refusal(404, "not-found", "No such package");
  const latest = (await c.query<{ id: string }>("select id from runs where package_id = $1 and package_revision = $2 order by created_at desc limit 1", [pkg.id, pkg.revision])).rows[0];
  const open = pkg.status === "in-work" ? (await openQuestions(c, [{ id: pkg.id, revision: pkg.revision, latestRunId: latest?.id }])).get(pkg.id) : undefined;
  if (!open || open.run_id !== runId) throw new Refusal(409, "no-question", "This card is not waiting on an answer to that question any more.");
  const answer = readAnswer(open, body);
  if (await scramHolding(c, { kind: "package", id: pkg.id, ...(pkg.body.discipline ? { discipline: String(pkg.body.discipline) } : {}) })) {
    throw new Refusal(409, "scram-stopped", "SCRAM has stopped this work; the answer can be given after a restart.");
  }
  const policy = byPolicy ? await byPolicy(pkg, open) : undefined;
  if (policy === null) return { answered: false };
  await appendEvent(c, "package.answer", pkg.id, by, { revision: pkg.revision, round: open.round, run: runId, ...answer, ...(policy ? { by_policy: policy } : {}) });
  const next = await queueRun(c, cfg, pkg.id, pkg.revision, "author", open.round);
  return { answered: true, run: next };
}

/** The longest note a person may send to a running author. */
export const FOLLOW_UP_MAX = 4000;

/**
 * The owner sends a note to the card's author while it works (issue #383). A run takes one prompt
 * and cannot be steered (ADR 0020), so the note goes to the next run of the same round, started at
 * once: a running author is asked to stop, and when its stopped completion lands the next run is
 * queued with the note (followUpHandoff). A queued run has not read its brief yet, so it simply
 * gets the note when it starts. The same revision continues; a note is direction, not a new plan
 * (board decision K1 named a newly frozen revision; this keeps the revision so the round's work and
 * check rules carry on). Checks never take notes: a checker works on its own.
 */
export async function followUpRun(db: Db, cfg: WorkConfig, user: string, packageId: string, runId: string, text: unknown) {
  const note = typeof text === "string" ? text.trim() : "";
  if (!note) throw new Refusal(400, "invalid", "Write what the agent should know.");
  if (note.length > FOLLOW_UP_MAX) throw new Refusal(400, "invalid", `A note can be up to ${FOLLOW_UP_MAX.toLocaleString("en-US")} characters.`);
  return command(db, "run.follow-up", async (c) => {
    await enterScramGate(c);
    const row = await lockRun(c, runId);
    if (row.package_id !== packageId) throw new Refusal(404, "not-found", "No such run");
    if (row.role !== "author") throw new Refusal(409, "not-author", "Only the agent writing the work takes a note; a check works on its own.");
    if (row.body.preparation_manifest_digest) throw new Refusal(409, "prepared-run", "A prepared run follows its signed plan and takes no notes.");
    if (row.status !== "running" && row.status !== "queued") throw new Refusal(409, "not-running", "This run has ended. Send the work back with a note instead.");
    const pkg = await currentPackage(c, packageId, true);
    if (!pkg || pkg.revision !== row.package_revision || !["in-work", "released"].includes(pkg.status))
      throw new Refusal(409, "wrong-state", "The card has moved on since this run started.");
    const latest = await latestAuthorRun(c, pkg.id, pkg.revision);
    if (latest?.id !== row.id) throw new Refusal(409, "wrong-state", "A newer run is working on this card now.");
    await refuseIfScrammed(c, await runSubject(c, row));
    await appendEvent(c, "package.follow-up", pkg.id, { kind: "human", id: user }, { revision: pkg.revision, round: row.round, run: row.id, text: note });
    if (row.status === "running") await requestRunningStop(c, cfg, user, row);
    const fresh = (await c.query<{ status: string; body: Json }>("select status, body from runs where id = $1", [row.id])).rows[0]!;
    return { run: { ...fresh.body, status: fresh.status }, restarts: row.status === "running" };
  });
}

/** Who sent the newest note to this run, if anyone did. */
async function newestNoteTo(c: Tx, row: RunRow): Promise<{ who: string | null } | undefined> {
  return (await c.query<{ who: string | null }>(
    "select body->'actor'->>'id' as who from events where body->>'type' = 'package.follow-up' and body->>'subject' = $1 and body->'data'->>'run' = $2 order by seq desc limit 1",
    [row.package_id, row.id])).rows[0];
}

/**
 * A run the owner stopped to send a note has landed stopped: the next run of the same round starts
 * now, with the note in its brief. Only while it is still the newest author run of the card's
 * current revision, only when the daemon accounted for the run's processes (a cgroup or no process
 * proves it; a process group is the same footing the restart retry accepts, and the record says so),
 * and never past SCRAM or a standing fail. Otherwise the note waits, and reaches whichever run comes
 * next.
 */
async function followUpHandoff(c: Tx, cfg: WorkConfig, runId: string, containment: string | undefined): Promise<void> {
  const row = (await c.query<RunRow>(`select ${RUN_ROW_COLUMNS} from runs where id = $1`, [runId])).rows[0];
  if (!row || row.role !== "author" || row.status !== "stopped" || row.body.requeued_as) return;
  const note = await newestNoteTo(c, row);
  if (!note) return;
  const pkg = await currentPackage(c, row.package_id);
  if (!pkg || pkg.revision !== row.package_revision || !["in-work", "released"].includes(pkg.status)) return;
  if ((await latestAuthorRun(c, pkg.id, pkg.revision))?.id !== row.id) return;
  // Only a stop the daemon proved complete hands off on its own (change record note-running). A
  // process-group stop cannot prove a process that left the group ended, so a person decides.
  if (containment === undefined || !provesEnded(row, { containment })) return;
  try {
    await requeueChecks(c, row, row.package_id, true);
  } catch (e) {
    if (e instanceof Refusal) return;
    throw e;
  }
  const by: Actor = { kind: "human", id: note.who ?? String(row.body.stop_requested_by ?? "owner") };
  if (row.body.outcome_unknown && !row.body.reconciliation) {
    await reconcileTx(c, cfg, row, "abandoned",
      "The owner sent a note while this run worked, so Control Rod stopped it and started the next run with the note. The daemon proved every process of the run ended.", by);
  }
  const fresh = (await c.query<RunRow>(`select ${RUN_ROW_COLUMNS} from runs where id = $1`, [runId])).rows[0]!;
  try {
    await requeueTx(c, cfg, by, fresh, row.package_id);
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
  }
}

export async function requeueRun(db: Db, cfg: WorkConfig, user: string, packageId: string, runId: string) {
  return command(db, "run.requeue", async (c) => {
    await enterScramGate(c);
    const row = await lockRun(c, runId);
    return requeueTx(c, cfg, { kind: "human", id: user }, row, packageId);
  });
}

/** Queues a run again inside the caller's transaction, which holds the SCRAM gate and the run's lock. */
async function requeueTx(c: Tx, cfg: WorkConfig, by: Actor, row: RunRow, packageId: string): Promise<Json> {
  const runId = row.id;
  const settled = await requeueChecks(c, row, packageId, false);
  if (settled) return settled;
  {
    const next = await queueRun(c, cfg, row.package_id, row.package_revision, row.role, row.round, runId, row.role === "pre-check");
    if (!next) throw new Refusal(409, "sticky-fail", STICKY_FAIL_REASON);
    const old = { ...row.body, status: row.status, requeued_as: next.id };
    validate(cfg, "Run.json", old);
    await c.query("update runs set body = $2 where id = $1", [runId, old]);
    await appendEvent(c, "run.requeued", runId, by, { package: row.package_id, role: row.role, new_run: next.id });
    return next;
  }
}

/**
 * Every refusal a requeue can meet, read before anything is written. Returns the run it was already
 * requeued as, if any. `unknownSettledFirst` leaves out the unknown-outcome refusal, for a caller
 * that settles the outcome itself once everything else passes.
 */
async function requeueChecks(c: Tx, row: RunRow, packageId: string, unknownSettledFirst: boolean): Promise<Json | null> {
  {
    requireLegacyRun(row);
    if (row.package_id !== packageId) throw new Refusal(404, "not-found", "No such run");
    if (row.role === "intake") {
      // Requeue holds the shared marking lock, which serializes the check with capture dismissal.
      const result = await c.query<{ body: Json }>("select body from captures where id = $1", [packageId]);
      if (!pendingIntake(result.rows[0]?.body)) throw new Refusal(409, "wrong-state", "The capture is no longer pending; there is nothing to requeue");
    }
    if (row.body.requeued_as) {
      const again = await c.query<{ body: Json; status: string }>("select body, status from runs where id = $1", [row.body.requeued_as]);
      if (again.rows[0]) return { ...again.rows[0].body, status: again.rows[0].status };
    }
    if (!["lost", "failed", "stopped"].includes(row.status)) {
      throw new Refusal(409, "not-requeueable", `A ${row.status} run cannot be requeued`);
    }
    if (!unknownSettledFirst && row.body.outcome_unknown && !row.body.reconciliation)
      throw new Refusal(409, "outcome-unknown", "This run's outcome is unknown: its process may still be running. Reconcile it first");
    await refuseIfScrammed(c, await runSubject(c, row));
    if (row.role !== "intake") {
      const pkg = await currentPackage(c, packageId, true);
      const want = row.role === "author" ? ["in-work", "released"] : ["in-verification"];
      if (!pkg || pkg.revision !== row.package_revision || !want.includes(pkg.status)) {
        throw new Refusal(409, "wrong-state", "The package has moved on since this run; there is nothing to requeue");
      }
      if (row.role === "pre-check") {
        const current = await currentDeliverable(c, packageId, row.package_revision);
        const latest = await latestAuthorRun(c, packageId, row.package_revision);
        if (latest && latest.round !== row.round) {
          throw new Refusal(409, "wrong-state", "This check is from an earlier round. The current deliverable needs its own check");
        }
        if (current && (await hasStickyFail(c, packageId, row.package_revision, current.digest)) && !(await hasUnconsumedOverride(c, packageId, row.package_revision, current.digest))) {
          throw new Refusal(409, "sticky-fail", STICKY_FAIL_REASON);
        }
        if (latest && latest.status !== "succeeded") {
          throw new Refusal(409, "wrong-state", "The author is revising this package. A new check waits until that revision finishes");
        }
      }
    }
    return null;
  }
}

/**
 * A check that failed without a verdict (the checker crashed, or wrote a file Control Rod could not
 * read) is Control Rod's problem, not the owner's: where the owner's signing policy lets cards start
 * on their own, the first failed attempt is queued again once, by the policy, instead of stopping
 * for a person. A run whose outcome is unknown is settled first, with the policy as the reason: a
 * checker works read-only in its sandbox. A second failure stops for the person as before.
 */
/**
 * The signing policy under which one agent may check work its own vendor wrote: the owner picked it
 * for the column and signed a policy that takes cards through on its own (release "auto"). Never for
 * high-consequence work, which keeps its independent check or a signed per-run override. Only the
 * project's own signed policy counts: the install-wide default is a convenience for press steps and
 * never lets an agent check its own vendor's work.
 */
export async function policySameAgentCheck(c: Tx, pkg: Json): Promise<SigningPolicy | null> {
  if (highConsequence(needsOf(pkg.body ?? pkg))) return null;
  const policy = await governingPolicy(c, pkg, { ownOnly: true });
  return (await policyReleasesNow(c, policy)) ? policy : null;
}

/** The daemon's own words when it stops a run because it is shutting down (daemon/internal/runner errShutdown). */
const DAEMON_SHUTDOWN = "daemon shutdown";

/**
 * Failure kinds after which an author run gets one more try on its own, with what happened in
 * words. Each is usually passing: the agent CLI quit with an error status (a dropped connection, a
 * crash), or the daemon lost contact with the control plane and stopped the run. A timeout, the
 * runaway breaker, a lost run, a failed result and the owner's stop are not retried: running again
 * would likely end the same way, or the person chose it. Product default (change record failure-kinds).
 */
/** The FailureKind enum in spec/work.tsp. */
const FAILURE_KINDS: ReadonlySet<unknown> = new Set(["shutdown", "timeout", "lost", "out-of-contact", "stopped", "breaker", "unfinished-turn", "exited", "env-baseline", "service-outage", "usage-limit"]);

const AUTHOR_RETRY_KINDS: ReadonlyMap<string, string> = new Map([
  ["exited", "quit with an error"],
  ["out-of-contact", "was stopped when the daemon lost contact with Control Rod"],
  ["service-outage", "was cut short by a problem at its vendor's service"],
  // The next try waits for the reset on its own, or goes to a free agent (exhaustedAgents).
  ["usage-limit", "reached its usage limit"],
]);

/**
 * How long a run waits before each try after a service outage, in minutes: three tries, about twenty
 * minutes in all, then it stops for the person. Product default (change record outage-retry).
 */
const OUTAGE_WAITS_MIN = [1, 5, 15] as const;
const OUTAGE_KEY = "service-outage";

/** What a card waiting out a service outage says, in plain words. */
export function outageHoldReason(retryAt: string): string {
  return `The agent's service had a problem on its side. This card tries again on its own at ${new Date(retryAt).toISOString().slice(11, 16)} UTC.`;
}

/** How many runs in a row, ending at this one, a service outage ended. Bounded by the waits. */
async function outagesInARow(c: Tx, runId: string): Promise<number> {
  const r = await c.query<{ n: number }>(
    `with recursive chain as (
       select id, body, 1 as n from runs where id = $1 and body->>'failure_kind' = 'service-outage'
       union all
       select p.id, p.body, chain.n + 1 from chain join runs p on p.id = chain.body->>'requeue_of'
        where p.body->>'failure_kind' = 'service-outage' and chain.n <= $2)
     select coalesce(max(n), 0)::int as n from chain`, [runId, OUTAGE_WAITS_MIN.length]);
  return r.rows[0]?.n ?? 0;
}

async function retryFailedRun(c: Tx, cfg: WorkConfig, runId: string, containment?: string): Promise<void> {
  const row = (await c.query<RunRow>(`select ${RUN_ROW_COLUMNS} from runs where id = $1`, [runId])).rows[0];
  if (!row || row.status !== "failed") return;
  // A check that failed, or any agent run Control Rod stopped itself while restarting (an update):
  // neither is the work's fault, so it runs again once on its own.
  const kind: string | undefined = row.body.failure_kind;
  const shutdown = kind === "shutdown" || String(row.body.error ?? "").startsWith(DAEMON_SHUTDOWN);
  // An author whose agent failed in a way that is usually passing gets one more try too, but only
  // when the daemon accounted for the run's processes (its group or scope is gone, or none started).
  // A cgroup (cross-checked with the receipt on record) or no process proves every process ended. A
  // process group cannot see a process that left it; the retry still runs (macOS has no stronger
  // boundary) and its record says so.
  const proven = provesEnded(row, { containment });
  const grouped = !proven && (containment ?? row.body.receipt?.containment) === "process-group";
  // A service outage gets its own few tries, each after a longer wait, for authors and checks alike.
  const outage = !shutdown && kind === "service-outage";
  const passing = row.role === "author" && !shutdown && kind !== undefined && AUTHOR_RETRY_KINDS.has(kind)
    && containment !== undefined && (proven || grouped);
  if (row.role !== "pre-check" && !(row.role === "author" && (shutdown || passing))) return;
  // Once per run chain for a failure; every time for a restart, which is never the run's doing; as
  // many times as there are waits for an outage.
  if (row.body.requeued_as || row.body.stop_requested_at) return;
  const outages = outage ? await outagesInARow(c, runId) : 0;
  const waitMinutes = outage ? OUTAGE_WAITS_MIN[outages - 1] : undefined;
  if (outage ? waitMinutes === undefined : !shutdown && ((row.body.generation ?? 1) !== 1 || row.body.requeue_of)) return;
  const pkg = await currentPackage(c, row.package_id);
  const want = row.role === "author" ? ["in-work", "released"] : ["in-verification"];
  if (!pkg || pkg.revision !== row.package_revision || !want.includes(pkg.status)) return;
  const policy = await governingPolicy(c, pkg);
  if (!policy || !(await policyReleasesNow(c, policy))) return;
  const by: Actor = { kind: "system", id: `policy:${policy.id}` };
  // Everything that could refuse is read before anything is written: refused (SCRAM, a standing
  // fail, the author revising), the run simply stays for the person.
  try {
    await requeueChecks(c, row, row.package_id, true);
  } catch (e) {
    if (e instanceof Refusal) return;
    throw e;
  }
  if (row.body.outcome_unknown && !row.body.reconciliation) {
    await reconcileTx(c, cfg, row, "abandoned",
      shutdown
        ? `Control Rod stopped this run itself while restarting and ran it again once, under signing policy ${policy.id} v${policy.version}.`
        : passing
          ? `The agent ${AUTHOR_RETRY_KINDS.get(kind!)}, and the daemon ${proven ? "proved every process of the run ended" : "stopped the run's process group (which cannot prove a process that left the group stopped)"}, so Control Rod ran it again${outage ? ` after a wait of ${waitMinutes} min` : " once"}, under signing policy ${policy.id} v${policy.version}.`
          : `Control Rod ran this failed check again once, under signing policy ${policy.id} v${policy.version}; a checker works read-only in its sandbox.`, by);
  }
  const fresh = (await c.query<RunRow>(`select ${RUN_ROW_COLUMNS} from runs where id = $1`, [runId])).rows[0]!;
  try {
    const again = await requeueTx(c, cfg, by, fresh, row.package_id);
    if (waitMinutes !== undefined && again.status === "queued" && again.requeue_of === runId) {
      const retryAt = new Date(Date.now() + waitMinutes * 60_000).toISOString();
      const held = { ...again, retry_after: retryAt };
      validate(cfg, "Run.json", held);
      await c.query("update runs set body = $2 where id = $1 and status = 'queued'", [again.id, held]);
      await holdRun(c, cfg, { id: again.id, role: row.role, body: held }, row.package_id, outageHoldReason(retryAt), "service-outage", OUTAGE_KEY);
    }
  } catch (e) {
    // queueRun found a standing fail after all: nothing was queued, and the settled run waits for the person.
    if (!(e instanceof Refusal)) throw e;
  }
}

/**
 * The owner stops a run. A queued run stops at once. A running run gets the request recorded
 * first; the daemon learns it from its next log reply, ends the process and completes the run
 * as stopped. Until then the run shows as stopping. Repeating is harmless.
 */
export async function stopRun(db: Db, cfg: WorkConfig, user: string, packageId: string, runId: string) {
  return command(db, "run.stop", async (c) => {
    const row = await lockRun(c, runId);
    if (row.package_id !== packageId) throw new Refusal(404, "not-found", "No such run");
    const human: Actor = { kind: "human", id: user };
    if (row.status === "queued") {
      const body = { ...row.body, status: "stopped", finished_at: now(), error: "Stopped by the owner before it started." };
      validate(cfg, "Run.json", body);
      await c.query("update runs set status = 'stopped', body = $2 where id = $1", [runId, body]);
      await appendEvent(c, "run.stopped", runId, human, { package: row.package_id, role: row.role, round: row.round });
      await recordCheckerAttempt(c, cfg.ajv, { ...row, status: "stopped", body });
      return body;
    }
    return requestRunningStop(c, cfg, user, row);
  });
}

async function requestRunningStop(c: Tx, cfg: WorkConfig, user: string, row: RunRow) {
  if (row.status !== "running" || row.body.stop_requested_at) return { ...row.body, status: row.status };
  const body = { ...row.body, stop_requested_at: now(), stop_requested_by: user, label: "Stopping" };
  validate(cfg, "Run.json", body);
  await c.query("update runs set body = $2 where id = $1", [row.id, body]);
  await appendEvent(c, "run.stop-requested", row.id, { kind: "human", id: user }, { package: row.package_id, role: row.role, round: row.round });
  return body;
}

/** The run and package an override would apply to, and the digest the owner signs. */
async function overrideTarget(q: Db | Tx, packageId: string, runId: string, reason: string, lock = false) {
  const r = await q.query<RunRow>(`select ${RUN_ROW_COLUMNS} from runs where id = $1${lock ? " for update" : ""}`, [runId]);
  const row = r.rows[0];
  if (!row || row.package_id !== packageId) throw new Refusal(404, "not-found", "No such run");
  requireLegacyRun(row);
  if (row.role !== "pre-check") throw new Refusal(409, "wrong-state", "Only a pre-check can be overridden");
  const pkg = await currentPackage(q, packageId, lock);
  if (!pkg || pkg.revision !== row.package_revision) throw new Refusal(409, "stale", "That revision is no longer current");
  const subject = { package_id: pkg.id, package_revision: pkg.revision, run_id: row.id, act: "override-independence", reason };
  return { row, pkg, digest: digest(subject) };
}

const overrideReason = (reason: unknown) => {
  const why = typeof reason === "string" ? reason.trim() : "";
  if (!why) throw new Refusal(400, "reason-required", "Say why the pre-check may share the author's runtime");
  // Refused, never cut short: what is signed and recorded is exactly what the person wrote.
  if (why.length > REASON_MAX) throw new Refusal(400, "invalid", `The reason must be at most ${REASON_MAX} characters.`);
  return why;
};

/** Step 1 of the override: the digest to sign. Refused for anything but a held pre-check. */
export async function overrideSubject(db: Db, packageId: string, runId: string, reason: unknown, user?: string) {
  const why = overrideReason(reason);
  const t = await overrideTarget(db, packageId, runId, why);
  // Refused before any passkey prompt when the person could not sign it anyway.
  if (user !== undefined) await requireAuthority(db, user, "override-independence", needsOf(t.pkg.body));
  if (t.row.status !== "queued" || t.pkg.status !== "in-verification") throw new Refusal(409, "wrong-state", `The pre-check is ${t.row.status}`);
  return { digest: t.digest, revision: t.pkg.revision, reason: why };
}

/**
 * Step 2: the owner lets a held pre-check run on the author's provider. The kernel allows it only
 * as a signed human act with a reason, bound to the digest. Recorded with the assertion as an
 * event and on the run; the verification record carries it. Repeating changes nothing.
 */
export async function overrideIndependence(
  db: Db,
  cfg: WorkConfig,
  user: string,
  packageId: string,
  runId: string,
  reason: unknown,
  signed: { subject_digest: string; assertion: Json } | null,
) {
  const why = overrideReason(reason);
  return command(db, "run.override-independence", async (c) => {
    if (signed) await lockSigner(c, user, String(signed.assertion.id ?? ""));
    const { row, pkg, digest: d } = await overrideTarget(c, packageId, runId, why, true);
    await requireAuthority(c, user, "override-independence", needsOf(pkg.body));
    if (signed) await requireHardwareKey(c, String(signed.assertion.id ?? ""), needsOf(pkg.body));
    kernel(
      decide({
        status: pkg.status,
        action: "override-independence",
        actor_kind: "human",
        actor_id: user,
        assertion_verified: signed !== null,
        digest_matches: signed !== null && signed.subject_digest === d,
        reason_given: true,
      }),
      "override",
    );
    if (row.body.independence_override) return { ...row.body, status: row.status };
    if (row.status !== "queued") throw new Refusal(409, "wrong-state", `The pre-check is ${row.status}`);
    const a = signed?.assertion ?? {};
    const assertion = {
      credential_id: String(a.id ?? ""),
      authenticator_data: String(a.response?.authenticatorData ?? ""),
      client_data_json: String(a.response?.clientDataJSON ?? ""),
      signature: String(a.response?.signature ?? ""),
    };
    const override = { by: user, at: now(), reason: why, subject_digest: { algorithm: "sha256", value: d }, assertion };
    const body = { ...row.body, independence_override: override };
    delete body.waiting_reason;
    delete body.waiting_cause;
    delete body.waiting_key;
    validate(cfg, "Run.json", body);
    await c.query("update runs set body = $2 where id = $1", [runId, body]);
    await appendEvent(c, "run.independence-override", runId, { kind: "human", id: user }, {
      package: row.package_id,
      revision: pkg.revision,
      reason: why,
      subject_digest: d,
      assertion,
    });
    return { ...body, status: row.status };
  });
}

/** An override counts only when it was stored after a verified passkey assertion. */
const verifiedOverride = (run: Json) => Boolean(run?.independence_override?.assertion?.signature && run.independence_override.subject_digest);

const recheckReason = (reason: unknown) => {
  const why = typeof reason === "string" ? reason.trim() : "";
  if (!why) throw new Refusal(400, "reason-required", "Say why this deliverable may be checked again after a fail");
  if (why.length > REASON_MAX) throw new Refusal(400, "invalid", `The reason must be at most ${REASON_MAX} characters.`);
  return why;
};

/** Step 1 of a recheck override: the digest of the current deliverable the owner would be signing for. */
export async function recheckSubject(db: Db, packageId: string, reason: unknown, user?: string) {
  const why = recheckReason(reason);
  const pkg = await currentPackage(db, packageId);
  if (!pkg) throw new Refusal(404, "not-found", "No such package");
  if (pkg.status !== "in-work" && pkg.status !== "in-verification") {
    throw new Refusal(409, "wrong-state", "A recheck override applies while the package is in work or in verification");
  }
  const current = await currentDeliverable(db, pkg.id, pkg.revision);
  if (!current) throw new Refusal(409, "output-required", "No author deliverable is available to check");
  if (!(await hasStickyFail(db, pkg.id, pkg.revision, current.digest))) {
    throw new Refusal(409, "wrong-state", "This deliverable has no failed check to override");
  }
  if (await hasLiveRecheck(db, pkg.id, pkg.revision, current.digest)) {
    throw new Refusal(409, "recheck-running", "A recheck of this deliverable is already queued or running.");
  }
  const unused = await db.query(
    `select 1 from checker_recheck_overrides o
      where o.package_id = $1 and o.package_revision = $2 and o.deliverable_digest = $3
        and not exists (select 1 from checker_recheck_uses u where u.override_id = o.id)
      limit 1`,
    [pkg.id, pkg.revision, current.digest],
  );
  if ((unused.rowCount ?? 0) > 0) {
    throw new Refusal(409, "override-unused", "An unused override already covers this deliverable. Use it, or stop the check it pays for, before signing another.");
  }
  if (user !== undefined) await requireAuthority(db, user, "recheck-override", needsOf(pkg.body));
  const subject = { package_id: pkg.id, package_revision: pkg.revision, deliverable_digest: current.digest, act: "recheck-override", reason: why };
  return { digest: digest(subject), revision: pkg.revision, deliverable: current.digest, reason: why, pkg };
}

/**
 * Step 2: the owner allows one more check of the deliverable they were shown. The passkey ceremony
 * is the independence override's. The kernel is not asked: sticky fail is a server rule, and adding
 * a kernel action would be a protected change. One signature pays for one check.
 */
export async function recordRecheckOverride(
  db: Db,
  cfg: WorkConfig,
  user: string,
  packageId: string,
  reason: unknown,
  signed: { subject_digest: string; assertion: Json } | null,
) {
  const why = recheckReason(reason);
  return command(db, "check.recheck-override", async (c) => {
    if (signed) await lockSigner(c, user, String(signed.assertion.id ?? ""));
    const pkg = await currentPackage(c, packageId, true);
    if (!pkg) throw new Refusal(404, "not-found", "No such package");
    if (pkg.status !== "in-work" && pkg.status !== "in-verification") {
      throw new Refusal(409, "wrong-state", "A recheck override applies while the package is in work or in verification");
    }
    await requireAuthority(c, user, "recheck-override", needsOf(pkg.body));
    if (signed) await requireHardwareKey(c, String(signed.assertion.id ?? ""), needsOf(pkg.body));
    // Work that needs an attested hardware key is never decided without one: not by a press while
    // passkeys are off, and not under a signing policy (packageActions refuses the same steps).
    else if (highConsequence(needsOf(pkg.body))) {
      throw new Refusal(403, "hardware-key-required", "This work must be signed with an attested hardware key, so a press is not enough. Add one with controlrod passkey add, then sign this step with it.");
    }
    const current = await currentDeliverable(c, pkg.id, pkg.revision);
    if (!current) throw new Refusal(409, "output-required", "No author deliverable is available to check");
    const subject = { package_id: pkg.id, package_revision: pkg.revision, deliverable_digest: current.digest, act: "recheck-override", reason: why };
    const d = digest(subject);
    if (!signed || signed.subject_digest !== d) {
      throw new Refusal(403, "unsigned", "This step needs a passkey");
    }
    if (!(await hasStickyFail(c, pkg.id, pkg.revision, current.digest))) {
      throw new Refusal(409, "wrong-state", "This deliverable has no failed check to override");
    }
    if (await hasLiveRecheck(c, pkg.id, pkg.revision, current.digest)) {
      throw new Refusal(409, "recheck-running", "A recheck of this deliverable is already queued or running.");
    }
    const a = signed.assertion;
    const assertion = {
      credential_id: String(a.id ?? ""),
      authenticator_data: String(a.response?.authenticatorData ?? ""),
      client_data_json: String(a.response?.clientDataJSON ?? ""),
      signature: String(a.response?.signature ?? ""),
    };
    if (!assertion.signature) throw new Refusal(403, "unsigned", "This step needs a passkey");
    const unused = await c.query(
      `select 1 from checker_recheck_overrides o
        where o.package_id = $1 and o.package_revision = $2 and o.deliverable_digest = $3
          and not exists (select 1 from checker_recheck_uses u where u.override_id = o.id)
        limit 1`,
      [pkg.id, pkg.revision, current.digest],
    );
    if ((unused.rowCount ?? 0) > 0) {
      throw new Refusal(409, "override-unused", "An unused override already covers this deliverable. Use it, or stop the check it pays for, before signing another.");
    }
    const override = { by: user, at: now(), reason: why, subject_digest: { algorithm: "sha256", value: d }, assertion };
    const id = `RO-${randomUUID().slice(0, 8)}`;
    const recorded = await insertRecheckOverride(c, cfg.ajv, { id, packageId: pkg.id, revision: pkg.revision, digest: current.digest, override });
    await appendEvent(c, "package.recheck-override", pkg.id, { kind: "human", id: user }, {
      override: id,
      revision: pkg.revision,
      reason: why,
      deliverable_digest: current.digest,
      subject_digest: d,
      assertion,
    });
    return recorded;
  });
}

/** Asks for a check of the current deliverables. A sticky fail comes back as sticky-fail. */
export async function requestCheck(db: Db, cfg: WorkConfig, packageId: string) {
  return command(db, "check.request", async (c) => {
    await enterScramGate(c);
    const pkg = await currentPackage(c, packageId, true);
    if (!pkg) throw new Refusal(404, "not-found", "No such package");
    await refuseIfScrammed(c, { kind: "package", id: pkg.id, ...(pkg.body.discipline ? { discipline: String(pkg.body.discipline) } : {}) });
    if (pkg.status !== "in-work" && pkg.status !== "in-verification") {
      throw new Refusal(409, "wrong-state", "A check runs while the package is in work or in verification");
    }
    const current = await currentDeliverable(c, pkg.id, pkg.revision);
    if (!current) throw new Refusal(409, "output-required", "No author deliverable is available to check");
    const live = await c.query(
      "select 1 from runs where package_id = $1 and package_revision = $2 and role = 'pre-check' and status in ('queued', 'running') limit 1",
      [pkg.id, pkg.revision],
    );
    if ((live.rowCount ?? 0) > 0) throw new Refusal(409, "check-active", "A check of this package is already queued or running.");
    const latest = await latestAuthorRun(c, pkg.id, pkg.revision);
    // Sticky is the answer even while a revision is in flight: the deliverable on record already failed.
    if ((await hasStickyFail(c, pkg.id, pkg.revision, current.digest)) && !(await hasUnconsumedOverride(c, pkg.id, pkg.revision, current.digest))) {
      throw new Refusal(409, "sticky-fail", STICKY_FAIL_REASON);
    }
    if (latest && latest.status !== "succeeded") {
      throw new Refusal(409, "wrong-state", "The author is revising this package. A new check waits until that revision finishes");
    }
    // A check reads the tests from the author's run, so a new one would meet the same record and
    // could never pass. Running the tests again takes an author run (Send back), which runs them.
    const tests = testsOf(latest?.body);
    if (tests && tests.outcome === "not-run") {
      throw new Refusal(409, "tests-not-run", `${testsSentence(tests)} A new check would see the same result. Send the card back to run the author and the tests again, or accept it with findings.`);
    }
    const run = await queueRun(c, cfg, pkg.id, pkg.revision, "pre-check", current.round, undefined, true);
    if (!run) throw new Refusal(409, "sticky-fail", STICKY_FAIL_REASON);
    return run;
  });
}

export async function checkerAttempts(db: Db, packageId: string, query?: { limit?: string; before?: string }) {
  const pkg = await currentPackage(db, packageId);
  if (!pkg) throw new Refusal(404, "not-found", "No such package");
  const limit = query?.limit === undefined || query.limit === "" ? undefined : Number(query.limit);
  const before = query?.before === undefined || query.before === "" ? undefined : Number(query.before);
  if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
    throw new Refusal(400, "invalid", "limit must be a whole number from 1 to 100");
  }
  if (before !== undefined && (!Number.isInteger(before) || before < 1)) {
    throw new Refusal(400, "invalid", "before must be a checker attempt sequence");
  }
  return listCheckerAttempts(db, packageId, {
    ...(limit !== undefined ? { limit } : {}),
    ...(before !== undefined ? { before } : {}),
  });
}

const SAFE_OUTPUT = /^[A-Za-z0-9._-][A-Za-z0-9._/ ()-]{0,200}$/;

/** A refusal raised while applying a completion; the run is then recorded failed with its reason. */
class ApplyRefusal extends Error {
  constructor(readonly refusal: Refusal) {
    super(refusal.message);
  }
}

/** A completion for a run whose lease already lapsed. */
class LateCompletion extends Error {}

type Output = { name: string; bytes: Buffer };

function receiptOf(runId: string, key: string, status: string, outputs: Output[], refusal?: Refusal) {
  return {
    run_id: runId,
    idempotency_key: key,
    status,
    outputs: outputs.map((o) => ({ path: o.name, digest: { algorithm: "sha256", value: sha256(o.bytes) } })),
    received_at: now(),
    ...(refusal ? { refusal: { code: refusal.code, message: refusal.message } } : {}),
  };
}

/**
 * A run finished. The completion must carry the run's claim token and an idempotency key; a
 * repeat with the same key returns the stored receipt. The server keeps its own digests of every
 * output and asks the kernel to move the package. If applying the completion is refused, the run
 * is recorded failed with the reason instead of being left running.
 */
export async function complete(db: Db, cfg: WorkConfig, runId: string, body: Json) {
  const key = typeof body?.idempotency_key === "string" ? body.idempotency_key : "";
  if (key.length < 8 || key.length > 100) throw new Refusal(400, "invalid", "A completion needs an idempotency key");
  try {
    return await command(db, "run.complete", async (c) => {
      // The SCRAM gate before the row lock (the order pulls use), so a pull and this completion
      // cannot interleave.
      await enterScramGate(c);
      const row = await lockRun(c, runId);
      requireLegacyRun(row);
      if (!holdsClaim(row.claim_token_hash, body.claim_token)) throw new Refusal(403, "stale-claim", "This claim token does not hold the run");
      if (row.completion_key !== null) {
        if (row.completion_key === key) return row.receipt;
        throw new Refusal(409, "already-complete", "This run already has a different completion on record");
      }
      if (row.status === "running") await requireCurrentGeneration(c, row);
      if (row.status === "lost" || (row.status==="running" && (await c.query("select 1 from runs where id=$1 and (lease_expires_at is null or lease_expires_at<=clock_timestamp())",[runId])).rowCount && !(await leaseGrace(c, cfg, runId)))) throw new LateCompletion();
      if (row.status !== "running") throw new Refusal(409, "not-running", `The run is ${row.status}`);
      try {
        return await applyCompletion(c, cfg, row, key, body);
      } catch (e) {
        if (e instanceof Refusal) throw new ApplyRefusal(e);
        throw e;
      }
    });
  } catch (e) {
    if (e instanceof ApplyRefusal || e instanceof LateCompletion) {
      if (e instanceof ApplyRefusal) {
        try {
          return await recordRefused(db, cfg, runId, key, body, e.refusal);
        } catch (r) {
          // The run was marked lost between the refused attempt and its record: keep the report
          // through the late path rather than refusing it unread.
          if (!(r instanceof LateCompletion)) throw r;
        }
      }
      await retainLate(db, cfg, runId, key, body);
      throw new Refusal(409, "run-lost", "The lease expired or the run was marked lost before this completion arrived; its digests are on the record");
    }
    throw e;
  }
}

/** Keeps a completion that arrived after its run was lost: retained with its digests, never applied. */
async function retainLate(db: Db, cfg: WorkConfig, runId: string, key: string, body: Json) {
  await command(db, "run.complete", async c=>{
    await enterScramGate(c);
    const row=await lockRun(c,runId);
    if(!holdsClaim(row.claim_token_hash,body.claim_token)) throw new Refusal(403,"stale-claim","This claim token does not hold the run");
    const enrolled=Boolean((await c.query("select 1 from preparation_heads where package_id=$1",[row.package_id])).rowCount);
    // A completion that beats the sweep to an expired run retires it here, so the evidence it
    // carries settles the hold in the same transaction.
    if (row.status === "running") {
      const lostBody = { ...row.body, status: "lost", finished_at: now(), label: "Lost",
        error: "The daemon's completion arrived after the run's lease lapsed; it is retained with its digests and never applied. The run can be requeued.",
        outcome_unknown: { since: now(), reason: "the lease lapsed before the completion arrived" } };
      delete lostBody.lease_expires_at;
      validate(cfg, "Run.json", lostBody);
      await c.query("update runs set status = 'lost', body = $2 where id = $1", [runId, lostBody]);
      await appendEvent(c, "run.lost", runId, SYSTEM, { package: row.package_id, role: row.role, round: row.round });
      await recordCheckerAttempt(c, cfg.ajv, { ...row, status: "lost", body: lostBody });
      await scramRunEnded(c, row.id);
    }
    if (body.events !== undefined) await recordRunEvents(c, cfg, row, body.events, body.events_from);
    const fresh=await quarantineCompletion(c,runId,key,body,"run-lost");
    if ((await adoptHeldRun(c, row, { evenLifted: true })).associated) await quarantineScramCompletion(c, runId, key, body);
    // A late completion settles the hold only when a cgroup proved the whole run stopped; under
    // process group containment a process that left the group may still run.
    if (provesEnded(row, body))
      await reconcileTx(c, cfg, row, "completed-late", `The daemon's completion (${String(body.status ?? "unknown")}) arrived after the run was marked lost; it is retained with its digests and never applied.`, { kind: "agent", id: row.body.agent_baseline });
    if(!enrolled || fresh) await appendEvent(c,"run.late-completion",runId,SYSTEM,{outputs:(Array.isArray(body.outputs)?body.outputs:[]).slice(0,200).map((o:Json)=>({name:String(o?.name??"").slice(0,200),sha256:sha256(Buffer.from(String(o?.content_base64??""),"base64"))}))});
  });
}

async function applyCompletion(c: Tx, cfg: WorkConfig, row: RunRow, key: string, body: Json) {
  requireLegacyRun(row);
  // A run SCRAM stopped reports into quarantine: retained privately with its digests, never applied.
  if (row.body.scram_id || (await scramHolding(c, await runSubject(c, row)))) throw new Refusal(409, "scram-quarantined", `SCRAM ${String(row.body.scram_id)} stopped this run; what it reported is quarantined for review`);
  // A note can arrive after the author's process has ended, while the project's tests run; the daemon
  // then still reports a success (issue #510). That work never saw the note, so it lands as the
  // stopped attempt it is: its files are kept, and followUpHandoff starts the next run with both.
  // Its evidence is still held to what a success must show, because the next run builds on it.
  const reported = body.status;
  const overtaken = row.role === "author" && Boolean(row.body.stop_requested_at) && reported === "succeeded" && !row.body.preparation_manifest_digest && Boolean(await newestNoteTo(c, row));
  if (overtaken) body = { ...body, status: "stopped" };
  // A pre-check that was asked to stop still reports. Its pass is not admitted; the report and the
  // inconclusive attempt are. Every other role's success is refused, as before.
  if (row.body.stop_requested_at && (body.status === "succeeded" || row.body.preparation_manifest_digest) && !(row.role === "pre-check" && body.status === "succeeded")) {
    throw new Refusal(409, "stopped", "The owner stopped this run; its output cannot advance the package");
  }
  if(row.role!=="intake") {
    const pkg=await currentPackage(c,row.package_id,true);
    if(row.body.preparation_manifest_digest && (!pkg || pkg.revision!==row.package_revision)) throw new Refusal(409,"preparation-stale","Run belongs to a superseded preparation basis");
    if(pkg) await preparedExecutionGuard(c,cfg,pkg,row.body);
  }
  if(row.role!=="pre-check" && body.criterion_results!==undefined) throw new Refusal(403,"criterion-role","Only the assigned checker can submit criterion results");
  const runId = row.id;
  const agent: Actor = { kind: "agent", id: row.body.agent_baseline };
  const outputs: Output[] = [];
  for (const o of body.outputs ?? []) {
    if (typeof o.name !== "string" || !SAFE_OUTPUT.test(o.name) || o.name.includes("..")) {
      throw new Refusal(400, "invalid", "An output name is not a plain relative path");
    }
    if(outputs.some(v=>v.name===o.name)) throw new Refusal(400,"duplicate-output","Output names must be unique");
    outputs.push({ name: o.name, bytes: strictBase64(o.content_base64, `The output ${o.name}`) });
  }
  // A bound run's success is evidence only with the trace that names its checkout.
  if (row.body.checkout && reported === "succeeded" && body.trace === undefined) {
    throw new Refusal(400, "invalid-trace", "A run bound to a checkout must report an execution trace naming that checkout");
  }
  if (body.trace !== undefined) {
    const v = cfg.ajv.getSchema("ExecutionTrace.json");
    if (!v || !v(body.trace)) {
      const first = v?.errors?.[0];
      throw new Refusal(400, "invalid-trace", `The execution trace is invalid: ${first?.instancePath ?? ""} ${first?.message ?? ""}`.trim());
    }
    if (body.trace.run_id !== runId) throw new Refusal(400, "invalid-trace", "The execution trace names another run");
    // The daemon ran in the checkout frozen into the run when it was queued; a trace that names any
    // other checkout (or one where none was frozen) is not evidence of that run.
    if (!isDeepStrictEqual(body.trace.checkout, row.body.checkout)) {
      throw new Refusal(400, "invalid-trace", "The execution trace's checkout does not match the checkout frozen into the run");
    }
    // What the daemon found after the run must agree with the frozen branch; a success needs it.
    if (row.body.checkout && reported === "succeeded") {
      const final = body.trace.checkout_final;
      if (!final) throw new Refusal(400, "invalid-trace", "A succeeded run bound to a checkout must report the checkout it found after the run");
      if (final.branch !== row.body.checkout.branch) {
        throw new Refusal(400, "invalid-trace", "The checkout the daemon found after the run is on a different branch than the one frozen into the run");
      }
      if (final.head !== row.body.checkout.head && cfg.signOff) {
        const signOff = cfg.signOff;
        const packageId = row.package_id;
        const revision = row.package_revision;
        afterCommit(c, () => signOff(packageId, revision, "head", typeof final.head === "string" ? final.head : ""));
      }
    }
  }
  const finished = { ...row.body, status: body.status === "succeeded" ? "succeeded" : "failed", finished_at: now(), label: "Done" };
  delete finished.lease_expires_at;
  if (body.error) finished.error = withoutNul(String(body.error)).slice(0, 2000);
  // The daemon's own placing of the failure (spec FailureKind), never read from agent output.
  // A kind this server does not know (a newer daemon) is dropped, never a reason to refuse the run.
  if (FAILURE_KINDS.has(body.failure_kind) && body.status !== "succeeded") finished.failure_kind = body.failure_kind;
  if (body.status === "stopped") {
    if (row.body.stop_requested_at) {
      finished.status = "stopped";
      finished.label = "Stopped";
      finished.error = `Stopped by ${String(row.body.stop_requested_by ?? "the owner")}.`;
    } else {
      finished.error = "The daemon reported the run stopped, but nobody asked it to stop.";
    }
  }
  // A clean exit is not a deliverable. An author run that wrote nothing fails, and the package
  // stays where it is.
  if (finished.status === "succeeded" && row.role === "author" && outputs.length === 0) {
    finished.status = "failed";
    finished.error = "The author run ended without writing anything to out/, so the package does not move. Requeue the run, or return or reject the package.";
  }
  if (body.trace) finished.trace = body.trace;
  // The daemon's run of the project's tests, after a successful author run in a checkout. Any other
  // run's is dropped: only an author's work is tested. A run a note overtook keeps its record, which
  // moves nothing: only a succeeded run's tests decide where a card goes.
  if (body.tests !== undefined && row.role === "author" && row.body.checkout && (finished.status === "succeeded" || overtaken)) {
    const tests = maskSecretsDeep(withoutNul(body.tests));
    validate(cfg, "TestRun.json", tests);
    finished.tests = tests;
  }
  takeReceipt(cfg, row, finished, body);
  const counting = body.verification != null || body.criterion_results !== undefined;
  if (row.role === "pre-check" && countedProvider(row.body?.runtime?.provider) && counting && !row.body.stop_requested_at) {
    const pkg = await currentPackage(c, row.package_id, true);
    const pinned = (await c.query<{ deliverable_digest: string }>(
      "select deliverable_digest from checker_queued_digests where run_id = $1", [runId])).rows[0]?.deliverable_digest;
    const actual = await currentDeliverable(c, row.package_id, row.package_revision);
    const verdict = await verifyCountedAttestation(c, {
      runId,
      packageRevision: row.package_revision,
      provider: String(row.body?.runtime?.provider ?? ""),
      model: String(row.body?.runtime?.model ?? ""),
      pinModel: typeof row.body?.runtime_pin_model === "string" ? row.body.runtime_pin_model : undefined,
      attemptId: typeof row.body?.checker_attempt_id === "string" ? row.body.checker_attempt_id : undefined,
      grade: pkg ? needsOf(pkg.body).grade : undefined,
      policyDigest: row.body?.sandbox_policy?.digest?.value,
      deliverableDigest: pinned ?? actual?.digest,
      attestation: body.attestation,
      submission: body,
      outputs: outputs.map((o) => ({ name: o.name, bytes: o.bytes })),
    });
    if (!verdict.verified) {
      // A bad attestation is not a check. Drop the verdict so it cannot be
      // admitted, including as a fail that would stick to the deliverable.
      delete body.verification;
      delete body.criterion_results;
      finished.attestation_verified = false;
      finished.attestation_reason = verdict.reason.slice(0, 500);
      if (finished.status === "succeeded") {
        finished.status = "failed";
        finished.label = "Refused";
        finished.error = verdict.reason.slice(0, 2000);
      }
      // recordCheckerAttempt below writes an error attempt. It does not count
      // and it is not a sticky fail, because no verification was admitted.
    } else {
      finished.attestation_verified = true;
      finished.attestation_reason = verdict.reason.slice(0, 500);
    }
  }
  if (row.role === "pre-check" && finished.status === "succeeded") {
    const claimed = typeof body.verification?.output?.digest?.value === "string" ? body.verification.output.digest.value : null;
    const gate = await preCheckClaimGate(c, row.package_id, row.package_revision, row.id, claimed, "admit");
    if (gate !== "ok" || row.body.stop_requested_at) {
      finished.status = "failed";
      finished.label = "Not admitted";
      finished.error = gate === "drift"
        ? "The deliverable changed after this check was queued, so the result was not admitted."
        : gate === "unpinned"
          ? "The deliverable this check was dispatched against was not recorded, so a pass or fail was not admitted."
          : gate === "sticky"
            ? "A fail on this deliverable still stands, and this check had no signed override, so the result was not admitted."
            : "This check was stopped before its result was admitted.";
    }
  }
  holdIfUnproven(row, finished, body);
  validate(cfg, "Run.json", finished);
  // Events the last log post could not deliver arrive with the completion.
  if (body.events !== undefined) await recordRunEvents(c, cfg, row, body.events, body.events_from);
  await c.query("update runs set status = $2, body = $3 where id = $1", [runId, finished.status, finished]);
  for (const o of outputs) {
    await c.query(
      "insert into outputs (run_id, package_id, package_revision, name, sha256, bytes) values ($1, $2, $3, $4, $5, $6)",
      [runId, row.package_id, row.package_revision, o.name, sha256(o.bytes), o.bytes],
    );
  }
  // New author output is content no declassification has seen: any earlier one stops applying.
  if (row.role === "author" && outputs.length > 0) await endOverride(c, "package", row.package_id, `new author output from run ${runId}`);
  await appendEvent(c, `run.${finished.status}`, runId, agent, {
    package: row.package_id,
    role: row.role,
    round: row.round,
    ...(overtaken ? { reported } : {}),
    outputs: outputs.map((o) => ({ name: o.name, sha256: sha256(o.bytes) })),
  });
  const mismatch = modelMismatch(finished.trace);
  if (mismatch) await appendEvent(c, "run.model-mismatch", runId, SYSTEM, { package: row.package_id, ...mismatch });
  if (finished.status === "succeeded") {
    if (row.role === "intake") await finishIntake(c, cfg, row, outputs, body, agent);
    else if (row.role === "author") await finishAuthor(c, cfg, row, agent, outputs, testsOf(finished));
    else if(row.role === "pre-check") await finishPreCheck(c, cfg, row, body, outputs, agent);
    else throw new Refusal(409,"unsupported-run-role","Unsupported completion role");
  }
  await recordCheckerAttempt(c, cfg.ajv, { ...row, status: finished.status, body: finished });
  if (finished.status === "failed") await retryFailedRun(c, cfg, runId, body?.containment);
  if (finished.status === "stopped") await followUpHandoff(c, cfg, runId, body?.containment);
  const receipt = receiptOf(runId, key, finished.status, outputs);
  await c.query("update runs set completion_key = $2, receipt = $3 where id = $1", [runId, key, receipt]);
  return receipt;
}

/** Applying a completion was refused: the run ends failed with the refusal as its reason. */
async function recordRefused(db: Db, cfg: WorkConfig, runId: string, key: string, body: Json, given: Refusal) {
  return command(db, "run.record-refused", async (c) => {
    await enterScramGate(c);
    const row = await lockRun(c, runId);
    // SCRAM may have reached the run after the refused attempt rolled back, or may hold its work
    // although it was lost before the pull: the locked row and the current state decide.
    if (row.status === "lost" && row.completion_key === null && holdsClaim(row.claim_token_hash, body.claim_token)) throw new LateCompletion();
    const adopted = await adoptHeldRun(c, row, { evenLifted: true });
    const scrammed = adopted.held;
    const refusal = scrammed && given.code !== "scram-quarantined"
      ? new Refusal(409, "scram-quarantined", `SCRAM ${String(row.body.scram_id)} stopped this run; what it reported is quarantined for review`)
      : given;
    requireLegacyRun(row);
    if (!holdsClaim(row.claim_token_hash, body.claim_token)) throw new Refusal(403, "stale-claim", "This claim token does not hold the run");
    if (row.completion_key !== null) {
      if (row.completion_key === key) return row.receipt;
      throw new Refusal(409, "already-complete", "This run already has a different completion on record");
    }
    if (row.status !== "running") throw new Refusal(409, "not-running", `The run is ${row.status}`);
    const finished = {
      ...row.body,
      status: "failed",
      finished_at: now(),
      label: "Refused",
      error: `Completion refused (${refusal.code}): ${refusal.message}`.slice(0, 2000),
    };
    delete finished.lease_expires_at;
    validate(cfg, "Run.json", finished);
    const status=refusal.code==="stopped"||refusal.code==="scram-quarantined"?"stopped":"failed";
    finished.status=status;
    if (refusal.code === "scram-quarantined") finished.label = "Quarantined";
    holdIfUnproven(row, finished, body);
    if (body.events !== undefined) {
      try {
        await recordRunEvents(c, cfg, row, body.events, body.events_from);
      } catch (e) {
        // The malformed completion is quarantined below; never let invalid trailing events strand the run running.
        // recordRunEvents refuses before it writes anything, so a refusal leaves the transaction usable. Any other
        // error came from the database, which has aborted the transaction: no write below could succeed, so rethrow.
        if (!(e instanceof Refusal)) throw e;
      }
    }
    await quarantineCompletion(c,runId,key,body,refusal.code);
    if (adopted.associated) await quarantineScramCompletion(c, runId, key, body);
    const receipt = receiptOf(runId, key, status, [], refusal);
    await c.query("update runs set status = $5, body = $2, completion_key = $3, receipt = $4 where id = $1", [
      runId,
      finished,
      key,
      receipt,
      status,
    ]);
    await appendEvent(c, `run.${status}`, runId, SYSTEM, {
      package: row.package_id,
      role: row.role,
      round: row.round,
      refused: refusal.code,
      reason: refusal.message,
    });
    await recordCheckerAttempt(c, cfg.ajv, { ...row, status, body: finished });
    await scramRunEnded(c, row.id);
    return receipt;
  });
}

async function finishIntake(c: Tx, cfg: WorkConfig, row: Json, outputs: { name: string; bytes: Buffer }[], body: Json, agent: Actor) {
  const capRes = await c.query<{ body: Json }>("select body from captures where id = $1 for update", [row.package_id]);
  const capture = capRes.rows[0]?.body;
  if (!pendingIntake(capture)) throw new Refusal(409, "stopped", "The capture is no longer pending; the intake result was not applied");
  // Whether this was the last planning step is read from its launch record, so a workflow edited while
  // it ran cannot turn a step told to write notes into the one that had to draft the cards.
  const planned = (await c.query<{ step: IntakeStep | null }>(
    `select body->'data'->'intake_step' as step from events
      where body->>'type' = 'run.workflow' and body->>'subject' = $1 and not (body->'data' ? 'problem')
      order by seq desc limit 1`, [row.id])).rows[0]?.step;
  if (planned && planned.step < planned.of) {
    if (!outputs.some((o) => o.name === "notes.md" && o.bytes.toString("utf8").trim()))
      throw new Refusal(400, "invalid", `${planned.stages.join(" and ")} wrote nothing to hand on in notes.md. Run it again.`);
    await queueRun(c, cfg, capture.id, 0, "intake", Number(row.round) + 1);
    return;
  }
  const answer = outputs.find((o) => o.name === "answer.md");
  const drafts: Json[] = [];
  const unreadable: string[] = [];
  for (const o of outputs) {
    if (o.name === "package.json" || /^packages\/[^/]+\.json$/.test(o.name)) {
      try {
        drafts.push(JSON.parse(o.bytes.toString("utf8")));
      } catch (e) {
        unreadable.push(`${o.name} (${(e as Error).message.slice(0, 120)})`);
      }
    }
  }
  // A card file that is not JSON is never dropped quietly (review API-15): the whole result is
  // refused with the file named, so the request is not answered with fewer cards than were drafted.
  if (unreadable.length) {
    throw new Refusal(400, "invalid", `Intake wrote a card file that is not valid JSON, so no card was made: ${unreadable.slice(0, 5).join("; ")}. Run the request again.`);
  }
  // The daemon also sends out/package.json as body.package; use it only when no output file
  // already carried a draft, so one draft is never inserted twice.
  if (body.package && drafts.length === 0) drafts.push(body.package);
  if (drafts.length === 0) {
    if (!answer) throw new Refusal(400, "invalid", "Intake produced neither an answer nor a package");
    const updated = { ...capture, disposition: "answered", answer: answer.bytes.toString("utf8").slice(0, 20000) };
    validate(cfg, "Capture.json", updated);
    await c.query("update captures set body = $2 where id = $1", [capture.id, updated]);
    await appendEvent(c, "capture.answered", capture.id, agent);
    return;
  }
  // The whole capture id, so two requests never map a stable local id to the same package.
  const prefix = capture.id.slice(2).toUpperCase();
  const idMap = new Map<string, string>();
  for (const d of drafts) idMap.set(String(d.id), `${prefix}-${String(d.id).replace(/[^A-Za-z0-9-]/g, "").slice(0, 40)}`);
  if (new Set(idMap.values()).size !== drafts.length)
    throw new Refusal(400, "invalid", "Intake package IDs must be distinct after normalization");
  const created: string[] = [];
  // An agent never picks a workflow. Drafts take the workflow this intake run was launched under, as
  // its run.workflow event recorded it then, so a project default changed mid-run cannot relabel
  // tickets shaped for another workflow. A playbook launch records no event; then only the request's
  // own tag, which cannot change, is read.
  const launched = (await c.query<{ workflow: string | null }>(
    `select body->'data'->>'workflow' as workflow from events
      where body->>'type' = 'run.workflow' and body->>'subject' = $1 and not (body->'data' ? 'problem')
      order by seq desc limit 1`, [row.id])).rows[0]?.workflow;
  const taggedWorkflow = (WORKFLOWS as readonly string[]).includes(launched ?? "")
    ? (launched as Workflow)
    : captureWorkflow(capture.text);
  // Packages drafted together may depend on each other: insert each after the ones it waits for.
  const ordered: Json[] = [];
  const placing = new Set<string>();
  const place = (d: Json) => {
    const local = String(d.id);
    if (ordered.includes(d)) return;
    if (placing.has(local)) throw new Refusal(400, "invalid-dependency", "Packages drafted together cannot wait on each other");
    placing.add(local);
    for (const dep of d.depends_on ?? []) {
      const other = drafts.find((x: Json) => String(x.id) === String(dep?.package_id));
      if (other) place(other);
    }
    placing.delete(local);
    ordered.push(d);
  };
  for (const d of drafts) place(d);
  // A workspace ID in the capture header binds the intake result to the owning project's record.
  // Intake's draft can still supply a legacy project name when the capture has no workspace ID.
  // Read from the header's top-level tags, as intake's workflow choice reads them, so the drafts are
  // filed under the same project whose default chose that workflow, whatever the tag order.
  const projectIds = [...new Set((captureTags(capture.text) ?? []).filter((t) => t.key === "project-id").map((t) => t.value.trim()))];
  if (projectIds.length > 1) throw new Refusal(409, "wrong-state", "The capture names more than one workspace project");
  const projectId = projectIds[0] || undefined;
  if (projectId) {
    const owner = await ownerOf(c, "capture", capture.id);
    const project = await c.query(
      "select id from projects where id = $1 and org_id = $2 and coalesce(body->>'status', 'active') = 'active'",
      [projectId, owner?.org_id],
    );
    if (!project.rowCount) throw new Refusal(409, "wrong-state", "The selected workspace project is unavailable for this capture");
  }
  const captureIsNuclear = (captureTags(capture.text) ?? []).some(
    (t) => t.key === "mode" && t.value.toLowerCase() === "nuclear-grade",
  );
  for (const d of ordered) {
    const rawMode = String(d.mode ?? "");
    const isNuclearDraft = rawMode === "nuclear-grade" || captureIsNuclear;
    const normalizedMode = rawMode === "capital-projects" || rawMode === "software" || rawMode === "general" ? rawMode : "software";
    const pkg = {
      ...d,
      schema_version: "0.1.0",
      id: idMap.get(String(d.id)),
      revision: 0,
      status: "draft",
      mode: normalizedMode,
      ...(projectId ? { project: projectId } : {}),
      ...(isNuclearDraft ? { context_profile: "nuclear" } : {}),
      design_inputs: (d.design_inputs ?? []).map((x: Json) => (idMap.has(x.doc) ? { ...x, doc: idMap.get(x.doc) } : x)),
      ...(Array.isArray(d.depends_on)
        ? { depends_on: d.depends_on.map((x: Json) => (idMap.has(String(x?.package_id)) ? { ...x, package_id: idMap.get(String(x.package_id)) } : x)) }
        : {}),
      agent_assignment: [{ role: String(d.agent_assignment?.[0]?.role ?? "general-author").slice(0, 60), agent_baseline: "author", baseline_revision: 0 }],
      verification: {
        method: "agent-pre-check",
        verifier: "checker",
        verifier_receives: ["deliverables", "acceptance criteria", "design inputs"],
        required_custody: { decisive_evidence_generated_by: "verifier", preparer_may_present: false },
      },
    };
    // A playbook launch is recorded too, so a project default set while intake ran cannot move the
    // drafts onto a pack their tickets were not shaped for.
    pkg.workflow = taggedWorkflow ?? "playbook";
    await insertDraftTx(c, cfg, capture, pkg, agent, isNuclearDraft, "drafted by intake");
    created.push(pkg.id as string);
  }
  const updated = { ...capture, disposition: "package", package_id: created[0] };
  validate(cfg, "Capture.json", updated);
  await c.query("update captures set body = $2 where id = $1", [capture.id, updated]);
  // Where the owner's signing policy releases routine cards on its own, they start now. The
  // completion already holds the SCRAM gate; a card the policy, SCRAM or preparation refuses
  // simply stays a draft for a person.
  for (const id of created) await autoDecide(c, cfg, id, 0, "release");
}

/** Files one drafted package from a capture: lane floor, schema, dependencies, marking, event, preparation. */
async function insertDraftTx(c: Tx, cfg: WorkConfig, capture: Json, pkg: Json, agent: Actor, nuclear: boolean, how: string): Promise<void> {
  // An agent never lowers a lane: a package is at least as sensitive as the request it came from.
  const capLane = await laneOf(c, "capture", capture.id, capture.lane);
  if (capLane && isLane(pkg.data_lane) && !covers(pkg.data_lane, capLane)) pkg.data_lane = capLane;
  validate(cfg, "WorkPackage.json", pkg);
  await checkDependsOn(c, String(pkg.id), pkg);
  await c.query("insert into packages (id, revision, status, capture_id, body) values ($1, 0, 'draft', $2, $3)", [pkg.id, capture.id, pkg])
    .catch((e) => { throw dependencyRefusal(e); });
  await markObject(c, "package", String(pkg.id), pkg.data_lane, `${how} from capture ${capture.id}`, await packageInputs(c, pkg, capture.id));
  // Nuclear-grade, as intake judged it, is recorded where no draft edit reaches: the signing floor reads it.
  await appendEvent(c, "package.drafted", pkg.id, agent, { capture: capture.id, nuclear });
  if(cfg.guidedPreparation) await enrollPreparationTx(c,cfg,SYSTEM,pkg.id as string,{package_revision:0,idempotency_key:`intake-${capture.id}-${pkg.id}`});
}

/**
 * A simple ask skips the intake run (issue #376): a classified software request with a repository
 * checkout, in a playbook software project whose signed policy releases routine cards on its own,
 * that reads as exactly one change (direct-start.ts). Its one package is drafted here as intake would
 * draft it and released at once. Every rule that decides the release is checked before the draft is
 * filed; if the release still refuses (SCRAM, an administrative change in flight), the card waits as
 * a draft for a person, exactly as an intake draft would. Returns whether the draft was filed. Three-way
 * on sets release to a press, so it always keeps intake.
 */
async function startWithoutIntake(c: Tx, cfg: WorkConfig, capture: Json, attachments: string[]): Promise<boolean> {
  if (!capture.checkout || cfg.guidedPreparation || !isLane(capture.lane) || !ROUTINE_LANES.has(capture.lane)) return false;
  const text = String(capture.text ?? "");
  const tags = captureTags(text) ?? [];
  if (tags.some((t) => t.key === "mode" && t.value.toLowerCase() !== "software")) return false;
  if (captureNamesWorkflow(text)) return false;
  const projectIds = [...new Set(tags.filter((t) => t.key === "project-id").map((t) => t.value.trim()))];
  if (projectIds.length !== 1) return false;
  const task = taskText(text);
  if (!simpleChange(task)) return false;
  const owner = await ownerOf(c, "capture", capture.id);
  const project = (await c.query<{ body: Json }>(
    "select body from projects where id = $1 and org_id = $2 and coalesce(body->>'status', 'active') = 'active'", [projectIds[0], owner?.org_id])).rows[0]?.body;
  if (!project || project.mode !== "software" || resolveWorkspaceMode(project) === "nuclear-grade") return false;
  if (!(await policyReleasesNow(c, await policyForProject(c, project)))) return false;
  if ((await intakeWorkflow(c, capture.id, text)).workflow !== "playbook") return false;
  if (await resolveSavedWorkflowSpec(c, { package_id: capture.id, role: "intake" }, undefined)) return false;
  const pkg = directPackage(`${capture.id.slice(2).toUpperCase()}-1`, task, projectIds[0]!, capture.lane, attachments);
  await insertDraftTx(c, cfg, capture, pkg, SYSTEM, false, "drafted from the request itself");
  const updated = { ...capture, disposition: "package", package_id: pkg.id };
  validate(cfg, "Capture.json", updated);
  await c.query("update captures set body = $2 where id = $1", [capture.id, updated]);
  await appendEvent(c, "capture.started-directly", capture.id, SYSTEM, { package: pkg.id });
  await autoDecide(c, cfg, String(pkg.id), 0, "release");
  return true;
}

async function finishAuthor(c: Tx, cfg: WorkConfig, row: Json, agent: Actor, outputs: { name: string; bytes: Buffer }[] = [], tests: TestRun | null = null) {
  const pkg = await currentPackage(c, row.package_id, true);
  if (!pkg || pkg.revision !== row.package_revision) return;
  // The author stopped to ask the owner (park and resume): the card stays in work and waits on the
  // person; their answer starts the next author run. A prepared run's path is left as it is.
  const asked = row.body.preparation_manifest_digest ? null : questionIn(outputs);
  if (asked && pkg.status === "in-work") {
    await recordQuestion(c, row, asked, agent);
    return;
  }
  const preparation=await preparedExecutionGuard(c,cfg,pkg,row.body);
  // The claim on this round's work is held by the author run the server dispatched for it: the
  // latest author run of this revision. Any other run, or none, holds no claim.
  const holder = await latestAuthorRun(c, pkg.id, pkg.revision);
  const claimed_by = holder && holder.id === row.id ? String(holder.body.agent_baseline) : undefined;
  const next = kernel(decide({ status: pkg.status, action: "submit-output", actor_kind: "agent", actor_id: agent.id, ...(claimed_by ? { claimed_by } : {}), ...(preparation?{preparation}:{}) }), "submit output");
  await c.query("update packages set status = $3, updated_at = now() where id = $1 and revision = $2", [pkg.id, pkg.revision, next]);
  await appendEvent(c, "package.output", pkg.id, agent, { revision: pkg.revision, round: row.round, status: next });
  const drift = await scopeDrift(c, pkg.id, pkg.revision, Number(row.round), row.id);
  if (drift?.outside.length) await appendEvent(c, "package.scope-drift", pkg.id, agent, { revision: pkg.revision, ...drift });
  if (tests) await appendEvent(c, "package.tests", pkg.id, SYSTEM, { revision: pkg.revision, round: row.round, outcome: tests.outcome, ...(tests.exit_code !== undefined ? { exit_code: tests.exit_code } : {}) });
  // Tests that failed are a failed round with no model check spent on it: the author gets them as a
  // finding, under the same three-round rule as a checker's fail. On the last round the card waits
  // on the person (the office shows it as a dispute).
  if (tests?.outcome === "failed") {
    if (row.round < MAX_ROUNDS) {
      const back = kernel(
        decide({ status: next, action: "revise", actor_kind: "agent", actor_id: agent.id, claimed_by: agent.id, pre_check: "fail", ...(preparation ? { preparation } : {}) }),
        "revise",
      );
      await c.query("update packages set status = $3, updated_at = now() where id = $1 and revision = $2", [pkg.id, pkg.revision, back]);
      await appendEvent(c, "package.revising", pkg.id, SYSTEM, { revision: pkg.revision, round: row.round + 1, reason: "tests-failed" });
      await queueRun(c, cfg, pkg.id, pkg.revision, "author", row.round + 1);
    }
    return;
  }
  await queueRun(c, cfg, pkg.id, pkg.revision, "pre-check", row.round);
}

async function finishPreCheck(c: Tx, cfg: WorkConfig, row: Json, body: Json, outputs: { name: string; bytes: Buffer }[], agent: Actor) {
  const pkg = await currentPackage(c, row.package_id, true);
  if (!pkg || pkg.revision !== row.package_revision) return;
  const author = await latestAuthorRun(c, pkg.id, pkg.revision);
  let raw = body.verification;
  if (!raw) {
    const f = outputs.find((o) => o.name === "verification.json");
    if (f) {
      try {
        raw = JSON.parse(f.bytes.toString("utf8"));
      } catch {
        throw new Refusal(400, "invalid", "verification.json is not valid JSON");
      }
    }
  }
  if (!raw || !["pass", "fail", "inconclusive"].includes(raw.outcome)) {
    throw new Refusal(400, "invalid", "Pre-check produced no outcome");
  }
  const preparation=await preparedExecutionGuard(c,cfg,pkg,row.body);
  const suppliedEvidence = raw.evidence;
  if (suppliedEvidence !== undefined && !Array.isArray(suppliedEvidence)) {
    throw new Refusal(400, "invalid", "Pre-check evidence must be an array");
  }
  if (Array.isArray(suppliedEvidence)) {
    for (const item of suppliedEvidence) validate(cfg, "EvidenceItem.json", item);
  }
  const authorOutputs = author ? await outputsOf(c, author.id) : [];
  const authorRuntime = identityOf(author?.body, author?.body.trace);
  const checkerRuntime = identityOf(row.body, body.trace);
  const sharedRuntime = sharesRuntime(authorRuntime, checkerRuntime);
  const override = verifiedOverride(row.body) ? row.body.independence_override : undefined;
  // One agent checking its own vendor's work stands only where the owner's signed policy covers the
  // card; the record still says the runtime was shared, and names the policy.
  const samePolicy = sharedRuntime && !override ? await policySameAgentCheck(c, pkg) : null;
  const asRef = (r: Json, id: RuntimeIdentity): NonNullable<VerificationRecord["independence"]>["author_runtime"] => {
    const kind=String(r?.runtime?.kind ?? "local");
    if(kind!=="local" && kind!=="subscription" && kind!=="account") throw new Refusal(400,"invalid-runtime","Unknown runtime kind");
    return {kind,provider:id.provider || "unknown",model:id.model};
  };
  const record: VerificationRecord = {
    schema_version: "0.1.0",
    package_id: pkg.id,
    package_revision: pkg.revision,
    output: {
      path: authorOutputs.map((o) => o.name).join(", ") || "(none)",
      digest: { algorithm: "sha256", value: digest(authorOutputs.map((o) => ({ name: o.name, sha256: o.sha256 }))) },
    },
    method: "agent-pre-check",
    verifier: agent.id,
    evidence: suppliedEvidence?.length ? suppliedEvidence : [
      {
        claim: "Deliverables checked against the acceptance criteria",
        status: raw.outcome === "pass" ? "pass" : "open",
        custody: {
          generated_by: agent.id,
          selected_by: agent.id,
          presented_by: "control-plane",
          coupling: {
            actor: "independent",
            context: "independent",
            mechanism: sharedRuntime ? "shared" : "independent",
            authority: "independent",
            resource: "shared",
          },
        },
      },
    ],
    findings: (Array.isArray(raw.findings) ? raw.findings : []).slice(0, 200).map((f: Json, i: number) => ({
      id: String(f.id ?? `F-${String(i + 1).padStart(3, "0")}`).slice(0, 20),
      severity: ["info", "minor", "major", "critical"].includes(f.severity) ? f.severity : "major",
      text: String(f.text ?? "").slice(0, 4000) || "(no text)",
      ...(f && typeof f === "object" ? findingDetail(f) : {}),
    })),
    outcome: raw.outcome,
    independence: {
      runtime: sharedRuntime ? "shared" : "independent",
      author_runtime: asRef(author?.body, authorRuntime),
      checker_runtime: asRef(row.body, checkerRuntime),
      ...(sharedRuntime && override ? { owner_override: override } : {}),
    },
  };
  if (row.body.attestation_verified === true) record.attestation_verified = true;
  // Tests that did not run can never make a pass: the card waits on the person with the reason as
  // its first finding, instead of going to Ready to accept.
  const tests = testsOf(author?.body);
  if (tests && tests.outcome !== "passed") {
    record.findings = [testsFinding(tests), ...record.findings].slice(0, 200);
    if (record.outcome === "pass") record.outcome = "inconclusive";
  }
  // A change to how the tests run is a note on the card, and never changes the verdict.
  const edits = testChanges(author ? await outputsOf(c, author.id) : []);
  if (edits.length) record.findings = [...record.findings.slice(0, 199), testChangesFinding(edits)];
  const admitted=preparation?await prepareCriterionResults(c,cfg,row,record,body,outputs,sharedRuntime):null;
  if(admitted) record.evidence=admitted.evidence;
  validate(cfg, "VerificationRecord.json", record);
  kernel(
    decide({
      status: pkg.status,
      action: "submit-pre-check",
      actor_kind: "agent",
      actor_id: agent.id,
      author_baseline: author?.body.agent_baseline,
      checker_baseline: agent.id,
      author_runtime: authorRuntime,
      checker_runtime: checkerRuntime,
      vendor_families: vendorFamilies(),
      owner_override_verified: Boolean(override) || samePolicy !== null,
      ...(preparation?{preparation}:{}),
    }),
    "pre-check",
  );
  await c.query(
    "insert into verifications (run_id, package_id, package_revision, round, body) values ($1, $2, $3, $4, $5)",
    [row.id, pkg.id, pkg.revision, row.round, record],
  );
  if(admitted) await persistCriterionResults(c,cfg,row,admitted.submission,record);
  await appendEvent(c, "package.pre-checked", pkg.id, agent, {
    revision: pkg.revision,
    round: row.round,
    outcome: record.outcome,
    findings: record.findings.length,
    shared_runtime: sharedRuntime,
    owner_override: Boolean(sharedRuntime && override),
    ...(samePolicy ? { shared_runtime_policy: policyRef(samePolicy) } : {}),
  });
  // Only a fail goes back to the author by itself. An inconclusive check means the checker could not
  // tell, and another author round cannot change that, so the card waits for the person.
  if (record.outcome === "fail" && row.round < MAX_ROUNDS) {
    const next = kernel(
      decide({ status: pkg.status, action: "revise", actor_kind: "agent", actor_id: author?.body.agent_baseline ?? "author", claimed_by: author?.body.agent_baseline, pre_check: record.outcome, ...(preparation?{preparation}:{}) }),
      "revise",
    );
    await c.query("update packages set status = $3, updated_at = now() where id = $1 and revision = $2", [pkg.id, pkg.revision, next]);
    await appendEvent(c, "package.revising", pkg.id, agent, { revision: pkg.revision, round: row.round + 1 });
    await queueRun(c, cfg, pkg.id, pkg.revision, "author", row.round + 1);
  }
  // A pass is accepted at once where the owner's signing policy says so.
  if (record.outcome === "pass") await autoDecide(c, cfg, pkg.id, pkg.revision, "accept");
}

/* ---------- decisions ---------- */

const HUMAN_ACTIONS: Record<string, Action> = {
  release: "release",
  accept: "accept",
  "accept-with-findings": "accept-with-findings",
  return: "return",
  reject: "reject",
};

export async function decisionSubject(db: Db, id: string, kind: string, revision: number, cfg?: WorkConfig, user?: string) {
  if (!(kind in HUMAN_ACTIONS)) throw new Refusal(400, "invalid", "Unknown decision");
  const pkg = await currentPackage(db, id);
  if (!pkg) throw new Refusal(404, "not-found", "No such package");
  if (pkg.revision !== revision) throw new Refusal(409, "stale", "That revision is no longer current");
  if (user !== undefined) await requireAuthority(db, user, kind as SignerAction, needsOf(pkg.body));
  const s=await subjectOf(db,pkg);
  if(kind==="release" && s.preparation) {
    if(!cfg) throw new Refusal(409,"prepared-release-disabled","Prepared release is disabled");
    await preparedReleaseGuard(db,cfg,pkg,s.preparation);
  }
  if(s.preparation && (kind==="accept" || kind==="accept-with-findings") && cfg) await readTx(db,c=>preparedAcceptanceGuard(c,cfg,pkg,s.author,s.verification,false));
  return {pkg,...s};
}

/** The preparation facts the kernel weighs for a decision on a prepared package; undefined for a legacy one. */
async function decisionPreparation(c: Tx, cfg: WorkConfig, pkg: PackageRow, s: Awaited<ReturnType<typeof subjectOf>>, kind: string, lock: boolean) {
  if (!s.preparation) return undefined;
  if (kind === "release") return preparedReleaseGuard(c, cfg, pkg, s.preparation);
  if (kind === "accept" || kind === "accept-with-findings") return preparedAcceptanceGuard(c, cfg, pkg, s.author, s.verification, lock);
  return { requirements_confirmed: Boolean(s.preparation.confirmation), ready_for_release: false, basis_current: false, manifest_matches: false,
    results_complete: false, required_checks_complete: false, results_pass: false };
}

const DECISION_LABELS: Record<string, string> = {
  release: "Release", accept: "Accept", "accept-with-findings": "Accept with findings", return: "Return for revision", reject: "Reject",
};

/**
 * What the viewing person can do with a package now (specification 5.7 ActionDescriptor; plan task
 * 1.11): each decision allowed or refused, with the reason in words, what would change it, how it is
 * signed and the qualifications it needs. The kernel is asked as if the person had signed, so the
 * answer is exactly what a signed request would get; nothing is written.
 */
export async function packageActions(db: Db, cfg: WorkConfig, user: string, id: string) {
  return readTx(db, async (c) => {
    const pkg = await currentPackage(c, id);
    if (!pkg) throw new Refusal(404, "not-found", "No such package");
    const s = await subjectOf(c, pkg);
    const out: Json[] = [];
    const refused = (base: Json, code: string, message?: string) => {
      const t = teach(code);
      return { ...base, allowed: false, reason_code: code, reason: message ?? t.sentence, change: t.change, ...(t.floor ? { floor: true } : {}) };
    };
    const preparing = (await c.query("select 1 from preparation_heads where package_id = $1", [id])).rowCount;
    const edit = { command: "draft.edit", label: "Edit draft", signature: "none" };
    out.push(pkg.status !== "draft" ? refused(edit, "wrong-state", "Only a draft can be edited")
      : preparing ? refused(edit, "preparation-edit-required") : { ...edit, allowed: true });
    // While SCRAM holds the package, release is refused exactly as submitting it would be.
    const scram = await scramHolding(c, { kind: "package", id: pkg.id, ...(pkg.body.discipline ? { discipline: String(pkg.body.discipline) } : {}) });
    // The owner's signing policy decides which of these need a passkey; work it does not cover
    // (nuclear, high consequence, a restricted lane, or no policy yet) is signed every time.
    const stored = await governingPolicy(c, pkg);
    // Offer a press only where the decision would take it: the policy's passkey still valid.
    const policyCred = stored ? await currentCredential(c, stored.assertion.credential_id) : null;
    const policy = stored && policyCred && !policyCred.revoked ? stored : null;
    // Safety and Material work is signed with an attested key even when passkeys are off (decideTx
    // refuses a press), so its buttons ask for a signature.
    const mustSign = highConsequence(needsOf(pkg.body));
    for (const kind of Object.keys(HUMAN_ACTIONS)) {
      // ...and its signer still holding the authority for this step; otherwise this step is signed.
      const signerCovers = policy !== null && (await signingGaps(c, policy.signed_by, kind as SignerAction, needsOf(pkg.body))).length === 0;
      const mode = signerCovers ? modeFor(policy, kind) : "passkey";
      const base = {
        command: kind, label: DECISION_LABELS[kind], signature: (mode === "passkey" && passkeysOn()) || mustSign ? "direct" : "none", authority: ACTION_ROLES[kind as SignerAction],
        step_mode: mode, ...(stored ? { signing_preset: stored.preset } : {}),
      };
      if (kind === "release" && scram) {
        out.push(refused(base, "scram-stopped", `SCRAM ${scram.id} has stopped this work: ${scram.reason}`));
        continue;
      }
      const missing = await signingGaps(c, user, kind as SignerAction, needsOf(pkg.body));
      if (missing.length) {
        out.push({ ...refused(base, "qualification-missing", `This needs ${missing.join(" and ")}, which your qualification does not include`), missing });
        continue;
      }
      if (highConsequence(needsOf(pkg.body)) && !(await holdsHardwareKey(c, user))) {
        out.push({ ...refused(base, "hardware-key-required"), missing: ["an attested hardware key"] });
        continue;
      }
      let preparation;
      try {
        preparation = await decisionPreparation(c, cfg, pkg, s, kind, false);
      } catch (e) {
        if (e instanceof Refusal) { out.push(refused(base, e.code, e.message)); continue; }
        throw e;
      }
      const outcome = decide({
        status: pkg.status, action: HUMAN_ACTIONS[kind]!, actor_kind: "human", actor_id: user, author_baseline: s.author?.body.agent_baseline,
        pre_check: s.verification?.outcome, assertion_verified: true, digest_matches: true, reason_given: true, ...(preparation ? { preparation } : {}),
      });
      out.push(outcome.allowed ? { ...base, allowed: true } : refused(base, outcome.reason));
    }
    return out;
  });
}

/** Applies a person's decision. The assertion was verified by the caller against the stored challenge. */
export async function applyDecision(
  db: Db,
  cfg: WorkConfig,
  user: string,
  id: string,
  req: { kind: string; package_revision: number; reason?: string; expected_digest?: string; assertion_rejected?: boolean },
  signed: { subject_digest: string; assertion: Json; nonce?: string } | null,
) {
  return command(db, "decision.apply", async (c) => {
    // Lock order everywhere: marking (the executor), administration, the SCRAM gate, then rows.
    if (signed) await lockSigner(c, user, String(signed.assertion.id ?? ""));
    // A press under the signing policy relies on the policy's passkey and its signer's authority,
    // so it is serialized with the administrative changes that could revoke either.
    else await lockOrgOf(c, user);
    if (req.kind === "release") await enterScramGate(c);
    return decideTx(c, cfg, { kind: "human", id: user }, id, req, signed);
  });
}

/**
 * Control Rod takes a step itself because the owner's signing policy says it may (release, or
 * accept of a pass). Runs inside the caller's transaction. Every check that can refuse (the policy,
 * authority, SCRAM, preparation, the kernel) runs before anything is written, so a refusal leaves
 * the transaction as it was: the card waits for a person and the work that triggered this (an
 * intake or a pre-check completing) still lands. A refusal after writing began is not swallowed.
 * The SCRAM gate must already be held by the caller when kind is "release".
 */
export async function autoDecide(c: Tx, cfg: WorkConfig, pkgId: string, revision: number, kind: "release" | "accept"): Promise<boolean> {
  const pkg = await currentPackage(c, pkgId);
  if (!pkg || pkg.revision !== revision) return false;
  const policy = await governingPolicy(c, pkg);
  if (!policy || modeFor(policy, kind) !== "auto") return false;
  // Serialize with administrative changes (a revoked passkey, a withdrawn qualification) without
  // waiting: the caller already holds row locks, so blocking here could deadlock. While an
  // administrative change is in flight, the card waits for a person instead.
  const owner = await c.query<{ org_id: string }>("select org_id from projects where id = $1", [pkg.body.project]);
  let got = false;
  // A short wait covers a signed decision or an admin command that is finishing.
  for (let i = 0; owner.rows[0] && !got && i < 5; i++) {
    if (i > 0) await c.query("select pg_sleep(0.05)");
    got = Boolean((await c.query<{ ok: boolean }>("select pg_try_advisory_xact_lock(hashtext('controlrod-admin:' || $1)) as ok", [owner.rows[0].org_id])).rows[0]?.ok);
  }
  if (!got) {
    await appendEvent(c, "decision.auto-skipped", pkgId, SYSTEM, { kind, revision, policy: policy.id, reason: "busy", detail: "An administrative change was in progress; the card waits for a person." });
    return false;
  }
  if (kind === "accept") {
    // Control Rod took the agent's own suggestion for a question nobody answered (question-timeout.ts):
    // a person sees that answer, and can send the card back with another one, before it is accepted.
    if (await hasPolicyAnswer(c, pkgId, revision)) {
      await appendEvent(c, "decision.auto-skipped", pkgId, SYSTEM, { kind, revision, policy: policy.id, reason: "policy-answer",
        detail: "Control Rod answered the agent's question with its own suggestion, so a person accepts the change or sends it back with another answer." });
      return false;
    }
    // The deliverable on record is the latest author run that finished (subjectOf).
    const basis = (await c.query<{ id: string }>(
      `select id from runs where package_id = $1 and package_revision = $2 and role = 'author' and status = 'succeeded'
        order by round desc, created_at desc limit 1`,
      [pkgId, revision],
    )).rows[0];
    const files = await instructionFilesOf(c, basis?.id);
    if (files.length) {
      await appendEvent(c, "decision.auto-skipped", pkgId, SYSTEM, { kind, revision, policy: policy.id, reason: "instruction-files",
        detail: `The change edits agent instruction files (${files.slice(0, 5).join(", ")}${files.length > 5 ? ", ..." : ""}), so a person accepts it.` });
      return false;
    }
  }
  const stage = { writing: false };
  try {
    await decideTx(c, cfg, { kind: "system", id: `policy:${policy.id}` }, pkgId, { kind, package_revision: revision }, null, stage);
    return true;
  } catch (e) {
    if (!(e instanceof Refusal) || stage.writing) throw e;
    await appendEvent(c, "decision.auto-skipped", pkgId, SYSTEM, { kind, revision, policy: policy.id, reason: e.code, detail: e.message.slice(0, 300) });
    return false;
  }
}

/** One decision on a package, by a person (signed, or covered by the signing policy) or by the policy itself. */
async function decideTx(
  c: Tx,
  cfg: WorkConfig,
  who: { kind: "human" | "system"; id: string },
  id: string,
  req: { kind: string; package_revision: number; reason?: string; expected_digest?: string; assertion_rejected?: boolean },
  signed: { subject_digest: string; assertion: Json; nonce?: string } | null,
  stage: { writing: boolean } = { writing: false },
) {
    const pkg = await currentPackage(c, id, true);
    if (!pkg) throw new Refusal(404, "not-found", "No such package");
    if (pkg.revision !== req.package_revision) throw new Refusal(409, "stale", "That revision is no longer current");
    if (!(req.kind in HUMAN_ACTIONS)) throw new Refusal(400, "invalid", "Unknown decision");
    if (req.kind === "release") await refuseIfScrammed(c, { kind: "package", id: pkg.id, ...(pkg.body.discipline ? { discipline: String(pkg.body.discipline) } : {}) });
    // The signing policy, read inside the writer transaction so a change made a moment ago holds.
    // It covers this step only when it does not ask for a passkey here and no passkey came with it.
    const policy = signed || req.assertion_rejected ? null : await governingPolicy(c, pkg);
    const mode = modeFor(policy, req.kind);
    const byPolicy = policy !== null && (who.kind === "system" ? mode === "auto" : mode !== "passkey");
    // Passkeys deferred (passkeys.ts): a person's press stands in for the passkey this step would ask for.
    const pressed = !passkeysOn() && who.kind === "human" && !signed && !req.assertion_rejected && !byPolicy;
    if (who.kind === "system" && !byPolicy) throw new Refusal(403, "policy-required", "Control Rod takes this step only when your signing policy lets it");
    if (byPolicy) {
      // The policy is only as good as the passkey that signed it and the authority of its signer.
      if (!(await policySignerValid(c, policy!))) throw new Refusal(403, "policy-signature-revoked", "The passkey that signed your signing policy is no longer valid. Choose your signing settings again.");
    }
    // Authority is read inside the writer transaction, so a revocation that lands first is honored.
    // Under the policy the signer's authority is what counts; a person acting under it needs their own too.
    if (who.kind === "human") await requireAuthority(c, who.id, req.kind as SignerAction, needsOf(pkg.body));
    if (byPolicy) await requireAuthority(c, policy!.signed_by, req.kind as SignerAction, needsOf(pkg.body));
    if (signed) await requireHardwareKey(c, String(signed.assertion.id ?? ""), needsOf(pkg.body));
    // Work that needs an attested hardware key is never decided without one: not by a press while
    // passkeys are off, and not under a signing policy (packageActions refuses the same steps).
    else if (highConsequence(needsOf(pkg.body))) {
      throw new Refusal(403, "hardware-key-required", "This work must be signed with an attested hardware key, so a press is not enough. Add one with controlrod passkey add, then sign this step with it.");
    }
    const s = await subjectOf(c, pkg);
    // A press with no passkey still binds to what the person saw: the digest they were shown.
    if (who.kind === "human" && (byPolicy || pressed) && req.expected_digest === undefined) {
      throw new Refusal(400, "invalid", "A decision without a passkey must say which version you saw (expected_subject_digest)");
    }
    if (who.kind === "human" && !signed && req.expected_digest !== undefined && req.expected_digest !== s.digest) {
      throw new Refusal(409, "changed", "This package changed since you opened it. Reload and review the current version.");
    }
    const preparation = await decisionPreparation(c, cfg, pkg, s, req.kind, true);
    const reason = (req.reason ?? "").trim();
    const outcome = decide({
      status: pkg.status,
      action: HUMAN_ACTIONS[req.kind] ?? "reject",
      actor_kind: who.kind,
      actor_id: who.id,
      author_baseline: s.author?.body.agent_baseline,
      pre_check: s.verification?.outcome,
      assertion_verified: signed !== null,
      digest_matches: signed !== null && signed.subject_digest === s.digest,
      policy_signed: byPolicy || pressed,
      reason_given: reason.length > 0,
      ...(preparation?{preparation}:{}),
    });
    const next = kernel(outcome, req.kind);
    // A decision under the policy carries the policy's own passkey assertion and a copy of the
    // policy, so the record shows which signed choice let it through.
    const assertion = signed
      ? {
          credential_id: String(signed.assertion.id ?? ""),
          authenticator_data: String(signed.assertion.response?.authenticatorData ?? ""),
          client_data_json: String(signed.assertion.response?.clientDataJSON ?? ""),
          signature: String(signed.assertion.response?.signature ?? ""),
        }
      : byPolicy ? policy!.assertion : { credential_id: "", authenticator_data: "", client_data_json: "", signature: "" };
    const decision = {
      schema_version: "0.1.0",
      id: `D-${randomUUID().slice(0, 8)}`,
      package_id: pkg.id,
      package_revision: pkg.revision,
      kind: req.kind,
      actor: { kind: who.kind, id: who.id },
      subject_digest: { algorithm: "sha256", value: s.digest },
      ...(reason ? { reason: reason.slice(0, 4000) } : {}),
      assertion,
      ...(signed?.nonce ? { challenge_nonce: signed.nonce } : {}),
      ...(byPolicy ? { signing_policy: policyRef(policy!) } : {}),
      decided_at: now(),
    };
    validate(cfg, "Decision.json", decision);
    stage.writing = true;
    await c.query("insert into decisions (id, package_id, package_revision, kind, body) values ($1, $2, $3, $4, $5)", [
      decision.id,
      pkg.id,
      pkg.revision,
      req.kind,
      decision,
    ]);
    if(req.kind==="release" && s.preparation) await persistReleaseManifest(c,cfg,s.preparation,decision.id);
    const actor: Actor = { kind: who.kind, id: who.id };
    if (req.kind === "return") {
      await c.query("update packages set status = 'closed', updated_at = now() where id = $1 and revision = $2", [pkg.id, pkg.revision]);
      const body = { ...pkg.body, revision: pkg.revision + 1, status: "draft" };
      validate(cfg, "WorkPackage.json", body);
      await c.query("insert into packages (id, revision, status, capture_id, body) values ($1, $2, 'draft', $3, $4)", [
        pkg.id,
        pkg.revision + 1,
        pkg.capture_id,
        body,
      ]);
      await advancePreparationRevision(c,cfg,who.id,pkg,body);
      await stopQueuedRuns(c, cfg, pkg.id, pkg.revision, "Stopped because the package was returned.");
    } else {
      await c.query("update packages set status = $3, updated_at = now() where id = $1 and revision = $2", [pkg.id, pkg.revision, next]);
      if (req.kind === "release") await queueRun(c, cfg, pkg.id, pkg.revision, "author", 1);
      // Accepted work with a repository checkout goes out as a draft pull request once this commits.
      if ((req.kind === "accept" || req.kind === "accept-with-findings") && cfg.publish) {
        const publish = cfg.publish;
        afterCommit(c, () => publish(pkg.id, pkg.revision));
      }
      if (req.kind === "reject") {
        await stopQueuedRuns(c, cfg, pkg.id, undefined, "Stopped because the package was rejected.");
      }
    }
    if (cfg.signOff && (req.kind === "reject" || req.kind === "return")) {
      const signOff = cfg.signOff;
      const reason = req.kind;
      afterCommit(c, () => signOff(pkg.id, pkg.revision, reason, ""));
    }
    await appendEvent(c, `decision.${req.kind}`, pkg.id, actor, {
      revision: pkg.revision,
      decision: decision.id,
      subject_digest: s.digest,
      status: req.kind === "return" ? "draft" : next,
      ...(byPolicy ? { signing_policy: policy!.id, policy_version: policy!.version } : {}),
    });
    return decision;
}

/* ---------- office and metrics ---------- */

/**
 * What waits on a person in the organization's work. Only packages the organization owns are read:
 * the items carry titles and pre-check results, so another organization's work must not appear.
 */
export async function office(db: Db, orgId: string) {
  const items: Json[] = [];
  const owned = "join object_owners o on o.object_kind = 'package' and o.object_id = p.id and o.org_id = $1";
  const pk = await db.query<PackageRow>(`select distinct on (p.id) p.* from packages p ${owned} order by p.id, p.revision desc`, [orgId]);
  // Everything the loop needs about runs and pre-checks at each current revision, read once for all
  // packages (the same rows the per-package queries returned), so the cost does not grow with them.
  const current = `(select distinct on (p.id) p.id, p.revision from packages p ${owned} order by p.id, p.revision desc)`;
  const byPackage = <T extends { package_id: string }>(rows: T[]) => new Map(rows.map((r) => [r.package_id, r]));
  const latestRuns = byPackage((await db.query<{ id: string; package_id: string; status: string; body: Json; created_at: Date }>(
    `select distinct on (r.package_id) r.id, r.package_id, r.status, r.body, r.created_at from runs r join ${current} c on c.id = r.package_id and c.revision = r.package_revision
      order by r.package_id, r.created_at desc`, [orgId])).rows);
  // A stopped or lost run can be saved without finished_at. Its Inbox time is then a stored one: the
  // earliest run.stopped or run.lost event for that run, else when the run row was created. It never
  // comes from the read, so the same run gives the same item and the same notification key. The
  // events are read only for such runs, all of them in one pass, and only when there are any.
  const unfinished = [...latestRuns.values()].filter((r) => (r.status === "stopped" || r.status === "lost") && r.body.finished_at == null).map((r) => r.id);
  const endedEvents = new Map(unfinished.length === 0 ? [] : (await db.query<{ subject: string; at: Date }>(
    `select e.body->>'subject' as subject, min(e.at) as at from events e
      where e.body->>'type' in ('run.stopped', 'run.lost') and e.body->>'subject' = any($1::text[])
      group by e.body->>'subject'`, [unfinished])).rows.map((e) => [e.subject, e.at]));
  const endedAt = (run: { id: string; body: Json; created_at: Date }) =>
    String(run.body.finished_at ?? new Date(endedEvents.get(run.id) ?? run.created_at).toISOString());
  const latestFailed = byPackage((await db.query<{ package_id: string; body: Json }>(
    `select distinct on (r.package_id) r.package_id, r.body from runs r join ${current} c on c.id = r.package_id and c.revision = r.package_revision
      where r.status = 'failed' order by r.package_id, r.created_at desc`, [orgId])).rows);
  const latestAuthors = byPackage((await db.query<{ package_id: string; round: number; tests: Json }>(
    `select distinct on (r.package_id) r.package_id, r.round, r.body->'tests' as tests from runs r join ${current} c on c.id = r.package_id and c.revision = r.package_revision
      where r.role = 'author' order by r.package_id, r.round desc, r.created_at desc`, [orgId])).rows);
  // A later inconclusive check does not replace a pass or fail of the same round, as the package view has it.
  const verifications = new Map((await db.query<{ package_id: string; round: number; body: Json; created_at: Date }>(
    `select distinct on (v.package_id, v.round) v.package_id, v.round, v.body, v.created_at from verifications v join ${current} c on c.id = v.package_id and c.revision = v.package_revision
      order by v.package_id, v.round, (v.body->>'outcome' = 'inconclusive'), v.created_at desc`, [orgId])).rows.map((v) => [`${v.package_id}#${v.round}`, v]));
  // Questions an author stopped to ask, still waiting on the person.
  const questions = await openQuestions(db, pk.rows.filter((p) => p.status === "in-work").map((p) => ({ id: p.id, revision: p.revision, latestRunId: latestRuns.get(p.id)?.id })));
  for (const p of pk.rows) {
    const title = String(p.body.title ?? p.id);
    const since = new Date(p.updated_at).toISOString();
    const asked = questions.get(p.id);
    if (asked) {
      items.push({ kind: "question", package_id: p.id, package_revision: p.revision, title, detail: asked.question, question: asked, since: asked.asked_at });
      continue;
    }
    if (p.status === "draft") {
      items.push({ kind: "release", package_id: p.id, package_revision: p.revision, title, detail: "Draft ready to review and release", since });
      continue;
    }
    if (p.status === "in-verification") {
      const author = latestAuthors.get(p.id) ?? null;
      const last = latestRuns.get(p.id);
      const ver = author ? verifications.get(`${p.id}#${author.round}`) ?? null : null;
      const tests = testsOf({ tests: author?.tests });
      if (!ver && tests?.outcome === "failed" && author && author.round >= MAX_ROUNDS && last?.body.role === "author" && last.status === "succeeded") {
        // The last round's tests failed, so no check was spent on it: only the person can move it.
        items.push({
          kind: "dispute",
          package_id: p.id,
          package_revision: p.revision,
          title,
          detail: `${testsSentence(tests)} That was round ${author.round} of ${MAX_ROUNDS}, so no agent check ran and no new round started. Look at the test output under Agent runs, then Return it or check it again.`,
          since,
        });
      } else if (!ver) {
        // No pre-check yet: nothing to accept, but a held, lost or failed pre-check still shows below.
      } else if (ver.body.outcome === "pass") {
        items.push({ kind: "accept", package_id: p.id, package_revision: p.revision, title, detail: "Pre-check passed. Review and accept.", since: ver.created_at.toISOString() });
      } else if (ver.body.outcome === "inconclusive" && last?.status === "succeeded") {
        // The checker could not tell and nothing else is queued or running: only the person can move it.
        items.push({
          kind: "dispute",
          package_id: p.id,
          package_revision: p.revision,
          title,
          detail: inconclusiveDetail(ver.body),
          since: ver.created_at.toISOString(),
        });
      } else if (author && author.round >= MAX_ROUNDS) {
        items.push({
          kind: "dispute",
          package_id: p.id,
          package_revision: p.revision,
          title,
          detail: `Pre-check ${ver.body.outcome} after ${author.round} rounds with ${ver.body.findings.length} findings. Three failed rounds usually mean the plan needs another look: Return sends it back to planning.`,
          since: ver.created_at.toISOString(),
        });
      }
    }
    if (p.status === "in-work" || p.status === "in-verification" || p.status === "released") {
      const failedRun = latestFailed.get(p.id);
      const failed = { rows: failedRun ? [failedRun] : [] };
      const last = latestRuns.get(p.id);
      if (last?.status === "queued" && last.body.waiting_reason) {
        items.push({
          kind: "permission",
          package_id: p.id,
          package_revision: p.revision,
          title,
          detail: String(last.body.waiting_reason),
          since: String(last.body.queued_at ?? new Date().toISOString()),
          ...scramOfHold(last.body),
          ...budgetOfHold(last.body),
        });
      } else if (last?.status === "stopped") {
        // A run that ended before it finished is not a disagreement about the work: it is "unfinished".
        items.push({
          kind: "unfinished",
          package_id: p.id,
          package_revision: p.revision,
          title,
          detail: `${last.body.role === "pre-check" ? "Pre-check" : "Author"} run stopped. Requeue it, or return or reject the package.`,
          since: endedAt(last),
        });
      } else if (last?.status === "lost") {
        items.push({
          kind: "lost",
          package_id: p.id,
          package_revision: p.revision,
          title,
          detail: last.body.outcome_unknown && !last.body.reconciliation
            ? `${last.body.role === "pre-check" ? "Pre-check" : "Author"} run lost: the daemon stopped answering and its outcome is unknown. Restart the daemon so it can report, or reconcile the run; then requeue it.`
            : `${last.body.role === "pre-check" ? "Pre-check" : "Author"} run lost: the daemon stopped answering. Requeue it, or return or reject the package.`,
          since: endedAt(last),
        });
      } else if (failed.rows[0] && last?.status === "failed") {
        items.push({
          kind: "unfinished",
          package_id: p.id,
          package_revision: p.revision,
          title,
          detail: `Run failed: ${String(failed.rows[0].body.error ?? "no detail").slice(0, 200)}`,
          since: String(failed.rows[0].body.finished_at ?? new Date().toISOString()),
        });
      }
    }
  }
  const rank: Record<string, number> = { lost: 0, dispute: 0, unfinished: 0, question: 1, accept: 1, release: 2, permission: 3 };
  return noteSameCause(items).sort((a, b) => (rank[a.kind] ?? 9) - (rank[b.kind] ?? 9) || a.since.localeCompare(b.since));
}

const median = (xs: number[]) => {
  if (xs.length === 0) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  const hi = s[m] ?? 0;
  const lo = s[m - 1] ?? hi;
  return (s.length % 2 ? hi : (lo + hi) / 2).toFixed(1);
};

export async function metrics(db: Db, orgId: string) {
  const accepted = await db.query<{ id: string; revision: number; capture_id: string | null; decided: Date }>(
    `select p.id, p.revision, p.capture_id, d.created_at as decided from packages p
     join object_owners o on o.object_kind = 'package' and o.object_id = p.id and o.org_id = $1
     join decisions d on d.package_id = p.id and d.package_revision = p.revision and d.kind in ('accept', 'accept-with-findings')
     where p.status = 'accepted'`, [orgId],
  );
  let firstPass = 0;
  let caught = 0;
  const review: number[] = [];
  const done: number[] = [];
  for (const a of accepted.rows) {
    const vers = await db.query<{ body: Json; created_at: Date }>(
      "select body, created_at from verifications where package_id = $1 and package_revision = $2 order by round",
      [a.id, a.revision],
    );
    if (a.revision === 0 && vers.rows.length === 1 && vers.rows[0]?.body.outcome === "pass") firstPass++;
    for (const v of vers.rows.slice(0, -1)) caught += v.body.findings.length;
    const last = vers.rows.at(-1);
    if (last) review.push((a.decided.getTime() - last.created_at.getTime()) / 60000);
    if (a.capture_id) {
      const cap = await db.query<{ created_at: Date }>(
        `select c.created_at from captures c
           join object_owners o on o.object_kind = 'capture' and o.object_id = c.id and o.org_id = $2
          where c.id = $1`, [a.capture_id, orgId]);
      if (cap.rows[0]) done.push((a.decided.getTime() - cap.rows[0].created_at.getTime()) / 60000);
    }
  }
  const answered = await db.query<{ n: string }>(
    `select count(*) as n from captures c
       join object_owners o on o.object_kind = 'capture' and o.object_id = c.id and o.org_id = $1
      where c.body->>'disposition' = 'answered'`, [orgId]);
  const out: Json = {
    packages_accepted: accepted.rows.length,
    first_pass_accepted: firstPass,
    findings_caught_before_review: caught,
    quick_answers: Number(answered.rows[0]?.n ?? 0),
  };
  const mr = median(review);
  const md = median(done);
  if (mr !== undefined) out.median_review_minutes = mr;
  if (md !== undefined) out.median_minutes_to_done = md;
  return out;
}

export async function listCaptures(db: Db, orgId: string) {
  const r = await db.query<{ body: Json; run_id: string | null; run_status: string | null; run_body: Json | null }>(
    `select c.body, r.id as run_id, r.status as run_status, r.body as run_body
       from captures c
       join object_owners o on o.object_kind = 'capture' and o.object_id = c.id and o.org_id = $1
       left join lateral (
         select r.id, r.status, r.body from runs r
           join object_owners ro on ro.object_kind = 'run' and ro.object_id = r.id and ro.org_id = $1
          where r.package_id = c.id and r.role = 'intake'
          order by r.created_at desc, r.id desc limit 1
       ) r on true
      order by c.created_at desc limit 200`, [orgId],
  );
  const links = await db.query<{ capture_id: string; id: string }>(
    `select distinct p.capture_id, p.id from packages p
       join object_owners o on o.object_kind = 'package' and o.object_id = p.id and o.org_id = $2
      where p.capture_id = any($1::text[]) order by p.id`, [r.rows.map((x) => x.body.id), orgId]);
  const marked = await db.query<{ id: string; lane: DataLane }>(
    `select distinct on (object_id) object_id as id, coalesce(body->>'effective_lane', body->>'lane') as lane
       from object_markings where object_kind = 'capture' and object_id = any($1::text[]) order by object_id, version desc`,
    [r.rows.map((x) => x.body.id)]);
  const lanes = new Map<string, DataLane>(marked.rows.map((m) => [m.id, m.lane]));
  for (const x of r.rows) if (!lanes.has(x.body.id) && isLane(x.body.lane)) lanes.set(x.body.id, x.body.lane);
  // Cards brought in from a GitHub issue (issues.ts): the board says Start instead of Classify.
  const issues = await db.query<{ id: string; n: string }>(
    `select body->>'subject' as id, body->'data'->>'number' as n from events where body->>'type' = 'capture.from-issue' and body->>'subject' = any($1::text[])`,
    [r.rows.map((x) => x.body.id)]);
  const fromIssue = new Map(issues.rows.map((i) => [i.id, Number(i.n)]));
  return r.rows.map((x) => {
    const package_ids=links.rows.filter(p=>p.capture_id===x.body.id).map(p=>p.id);
    const lane = lanes.get(x.body.id);
    const issue = fromIssue.get(x.body.id);
    const base={...x.body,...(package_ids.length?{package_ids}:{}),...(lane?{effective_lane:lane}:{}),...(issue?{from_issue:issue}:{})};
    // Only a pending capture carries its intake state; an answered or packaged one is done.
    if (x.body.disposition !== "pending" || !x.run_id || !x.run_status) return base;
    const error = typeof x.run_body?.error === "string" ? x.run_body.error : undefined;
    return { ...base, intake: { run_id: x.run_id, status: x.run_status, ...(error ? { error } : {}) } };
  });
}

/* ---------- runtime readiness ---------- */

/** Why intake waits when the daemon offers no agent for this work: one cause, one next step. */
export const NO_AGENT_HOLD = "No agent is ready, so intake can't start. Open Setup to install or sign in to one.";

/** The same for a card's author or checker run, which starts by itself once an agent is ready. */
export const noAgentHold = (role: string): string =>
  `No agent is ready to ${role === "pre-check" ? "check this" : "do this"}. Open Setup to install or sign in to one; it then starts on its own.`;

// The practice runtimes are reported too: without them the board could not tell that practice cards can run.
const KNOWN_RUNTIMES = [...RUNNABLE, "fake", PRACTICE_AUTHOR, PRACTICE_CHECKER];

export interface RuntimeStatus {
  runtime: string;
  ready: boolean;
  version?: string;
  reason?: string;
  login_checked: boolean;
  artifact?: ProbeArtifact;
  models?: string[];
}

function validArtifact(a: Json): boolean {
  return Boolean(a && typeof a.path === "string" && a.digest?.algorithm === "sha256" && /^[0-9a-f]{64}$/.test(String(a.digest?.value)));
}

function cleanModels(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw.slice(0, 50)) {
    if (typeof item !== "string") continue;
    const m = item.trim();
    if (!m || m.length > 100 || !/^[a-zA-Z0-9._:/@-]+$/.test(m) || seen.has(m)) continue;
    seen.add(m);
    out.push(m);
  }
  return out.length > 0 ? out : undefined;
}

/** Keeps the daemon's latest probe of each runtime, cleaned to plain short fields. */
/**
 * The daemon reports its runtimes with every claim, every 2 s. The report is stored when it changes,
 * and otherwise at most every RUNTIME_STATUS_STORE_MS so a restarted server still knows when the
 * daemon last spoke; between stores, when it last reported is kept in memory and runtimeStatus
 * answers with it, so GET /runtimes' reported_at is exactly as fresh as before.
 */
export const RUNTIME_STATUS_STORE_MS = 30_000;
let runtimeReport: { print: string; storedAt: number; reportedAt: string } | undefined;
/** Forget the remembered report (tests that write the setting themselves). */
export function forgetRuntimeReport(): void {
  runtimeReport = undefined;
}

export async function recordRuntimeStatus(db: Db, raw: unknown): Promise<RuntimeStatus[]> {
  const list = parseRuntimeStatus(raw);
  const at = now();
  const print = JSON.stringify(list);
  const held = runtimeReport;
  if (held && held.print === print && Date.now() - held.storedAt < RUNTIME_STATUS_STORE_MS) {
    held.reportedAt = at;
    return list;
  }
  const value = JSON.stringify({ reported_at: at, runtimes: list });
  await command(db, "runtime.report-status", async (c) => {
    await c.query("insert into settings (key, value) values ('runtime_status', $1) on conflict (key) do update set value = excluded.value", [value]);
    await recordProbes(c, list);
  });
  runtimeReport = { print, storedAt: Date.now(), reportedAt: at };
  return list;
}

/** The runtime status a daemon reported, read and bounded, without storing it. */
export function parseRuntimeStatus(raw: unknown): RuntimeStatus[] {
  if (!Array.isArray(raw)) return [];
  const list: RuntimeStatus[] = [];
  for (const r of raw.slice(0, 10)) {
    if (!r || typeof r !== "object" || !KNOWN_RUNTIMES.includes(String((r as Json).runtime))) continue;
    const x = r as Json;
    const models = cleanModels(x.models);
    list.push({
      runtime: String(x.runtime),
      ready: x.ready === true,
      ...(typeof x.version === "string" && x.version ? { version: x.version.slice(0, 200) } : {}),
      ...(typeof x.reason === "string" && x.reason ? { reason: x.reason.slice(0, 300) } : {}),
      login_checked: x.login_checked === true,
      ...(validArtifact(x.artifact) ? { artifact: { path: String(x.artifact.path).slice(0, 4096), digest: { algorithm: "sha256" as const, value: x.artifact.digest.value } } } : {}),
      ...(models ? { models } : {}),
    });
  }
  return list;
}

export async function runtimeStatus(db: Db, orgId: string): Promise<{ reported_at?: string; runtimes: RuntimeStatus[]; pins: Json[] }> {
  const r = await db.query<{ value: string }>("select value from settings where key = 'runtime_status'");
  // The viewer's organization's active pins beside what the daemon found, so the roster shows both.
  const pins = (await db.query<{ body: Json }>(
    "select body from runtime_pins where body->>'status' = 'active' and body->>'org_id' = $1 order by body->>'runtime', body->>'role'", [orgId])).rows.map((x) => x.body);
  if (!r.rows[0]) return { runtimes: [], pins };
  const stored = JSON.parse(r.rows[0].value) as { reported_at?: string; runtimes: RuntimeStatus[] };
  // The same report, received again since it was stored: it was reported then (recordRuntimeStatus).
  const held = runtimeReport;
  if (held && held.print === JSON.stringify(stored.runtimes) && stored.reported_at !== undefined && held.reportedAt > stored.reported_at) stored.reported_at = held.reportedAt;
  return { ...stored, pins };
}

/* ---------- pull request out ---------- */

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

/** The checkouts queued and running runs are bound to, so a worktree a run holds is not removed (review API-11). */
export async function checkoutsHeld(db: Db): Promise<{ run: string; path: string }[]> {
  const r = await db.query<{ id: string; path: string }>(
    `select id, body->'checkout'->>'path' as path from runs
      where status in ('queued', 'running') and body->'checkout'->>'path' is not null`);
  return r.rows.map((row) => ({ run: row.id, path: row.path }));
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
async function pullRequestOf(db: Db, id: string, revision: number) {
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

/** When the card's worktree folder was removed (tidy.ts), for the package view. */
async function worktreeRemovedOf(db: Db, id: string): Promise<{ worktree_removed_at?: string }> {
  const at = await worktreeRemovedAt(db, id);
  return at ? { worktree_removed_at: at } : {};
}

/** Takes the organization's administrative lock for a person, the lock admin commands hold. */
async function lockOrgOf(c: Tx, user: string): Promise<void> {
  const m = await c.query<{ org_id: string }>("select org_id from members where user_name = $1", [user]);
  if (m.rows[0]) await c.query("select pg_advisory_xact_lock(hashtext('controlrod-admin:' || $1))", [m.rows[0].org_id]);
}

/** The request a card came from, in the person's words: the capture's text without its leading [tag] header. */
async function ideaOf(db: Db, captureId: unknown): Promise<string> {
  if (typeof captureId !== "string") return "";
  const text = (await db.query<{ text: string | null }>("select body->>'text' as text from captures where id = $1", [captureId])).rows[0]?.text ?? "";
  return text.replace(/^\s*(?:\[[a-z-]+:[^\]\n]*\]\s*)+/, "").trim();
}
