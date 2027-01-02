import { chatRoutes, type ChatOptions } from "./chat/routes.js";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { environmentSecrets, maskLines } from "./secret-mask.js";
import { passkeysOn } from "./passkeys.js";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { type MapTileSource, indexSender, parseMapTileUrl } from "./mapTile.js";
import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import {
  type AuthConfig,
  assertionOptions,
  checkAssertion,
  endSession,
  isDaemon,
  isCli,
  terminalOwner,
  issueTerminalCode,
  takeTerminalCode,
  endPasskeyCodes,
  usableCredentialOf,
  SIGN_IN_LINK_SECONDS,
  PASSKEY_CODE_SECONDS,
  cliUser,
  isRegistered,
  anyUsablePasskey,
  holdsNoPasskey,
  NO_PASSKEY,
  setupFirstPerson,
  startSessionWithoutPasskey,
  registrationOptions,
  passkeyRefused,
  registrationVerify,
  requireAssertion,
  sessionUser,
  endAllSessions,
  refreshSessionCookie,
  signatureMismatch,
  startSession,
  isSshCredential,
} from "./auth.js";
import { SSHSIG_NAMESPACE } from "./sshsig.js";
import type { Db } from "./db/index.js";
import { enrollFirstDaemonKey } from "./run-attestation.js";
import { CardTerminals, boundGitDir, cardFolder, repoKey, repoShellFolder, requireGitLink, requireNoHiddenAgentConfig, shellEnv, terminalSize, worktreeGitDir } from "./card-terminals.js";
import websocket from "@fastify/websocket";
import { serveTerminalSocket, socketOptions } from "./terminal-socket.js";
import { terminalStatus } from "./terminal-status.js";
import { readFolderFile } from "./folder-files.js";
import { folderDiff } from "./folder-diff.js";
import { extractAllowedHosts, isAllowedHostHeader, permittedOrigins } from "./host-guard.js";
import { command } from "./commands/executor.js";
import { RUN_LOG_EVENT, RUN_LOG_TOTAL_HEADER, RUNTIMES_EVENT, type RunLogNotice, daemonSeenAt, liveRunCursors, noteDaemonClaim, notifyRuntimes } from "./live-frames.js";
import { RUN_ACTIVITY_EVENT, type RunActivityNotice, STREAM_MAX, bus, eventPosition, listEvents, listEventsBefore, verifyOrganizationEvents } from "./events.js";
import { verificationEvidence } from "./preparation/results.js";
import { grantRoutes } from "./preparation/grant-routes.js";
import { preparationRoutes } from "./preparation/routes.js";
import { repoRoutes } from "./repos.js";
import { validateRawJson } from "./kernel.js";
import { loadValidator } from "./schemas.js";
import { agentUpdateRequestView, agentUpdateView, cancelAgentUpdate, pendingAgentUpdate, recordAgentUpdateResult, recordAgentUpdates, requestAgentUpdate, takeAgentUpdate } from "./agent-updates.js";
import { REASONS, teach } from "./refusals.js";
import { listPersonVerifications, originatorsInOrder, personVerificationSubject, recordPersonVerification, requireOwnPackage } from "./person-verification.js";
import { inbox } from "./inbox.js";
import { officeFigures } from "./figures.js";
import { activeScramsFor, scramPreview, scramView } from "./scram.js";
import { roster } from "./roster.js";
import { adminRegistry, isAdministrator } from "./registry.js";
import { usageView } from "./budgets.js";
import { recordSubscriptionReport, subscriptionView } from "./subscriptions.js";
import { RUNNABLE, withFake } from "./runtimes.js";
import { sweepNeeded } from "./sweep-check.js";
import { DEFAULT_QUESTION_TIMEOUT_SECONDS, QuestionWatch, answerOverdueQuestions } from "./question-timeout.js";
import { PRACTICE_RUNTIMES, practiceCardText, startPracticeProject, activePracticeProject, defaultPracticeDir } from "./practice.js";
import { controlRoomSummary, pauseUsageProvider, recordUsageLimits, unpauseUsageProvider, usageLimitsHistory, usageLimitsView } from "./usage-limits.js";
import { recordSeat, recordSetup, setupView } from "./setup.js";
import { firstPromptProject, listLocalRepos, submitPrompt, ProjectNeedsPasskey } from "./prompt.js";
import { cloneGithubRepo, githubRepoChoices } from "./github-clone.js";
import { putOnGithub, whereWorkLands } from "./put-on-github.js";
import { startCheckFix, startRedo, startReviewFix } from "./fixup.js";
import { removeCardWorktree } from "./tidy.js";
import { importIssue, listIssues } from "./issues.js";
import { pullRequestWatcher } from "./pr-watch.js";
import { loadRepoFolders, repoFolders, syncRepoFoldersFile } from "./repo-folders.js";
import { listArchivedProjects, listWorkspaceProjects, projectRepairs } from "./workspace-projects.js";
import { defaultPolicyOf, policySummary } from "./signing-policy.js";
import { workflowRoutes } from "./workflow-routes.js";
import { chainHead, inclusionProof, verifyRecords, windowExport } from "./seals.js";
import { governanceMatrixView, governanceOntologyView, governanceOversightView, packageAibomView } from "./governance.js";
import { ADMIN_COMMANDS, adminActions, adminCatalog, adminSubject, authorizeInstallSetting, callerFor, needsBootstrap, runAdmin } from "./admin.js";
import { DEFAULT_HARDWARE_FORMATS, currentPolicySet, currentQualification } from "./tenancy.js";
import { registerTerminalSigning } from "./terminal-signing.js";
import { Refusal } from "./refusal.js";
import type { WorkConfig } from "./work-types.js";
import {
  applyDecision,
  claim,
  complete,
  classifyCapture,
  captureRequest,
  createCapture,
  dismissCapture,
  decisionSubject,
  listCaptures,
  listPackages,
  listReplaced,
  metrics,
  office,
  overrideIndependence,
  overrideSubject,
  checkerAttempts,
  recheckSubject,
  recordRecheckOverride,
  requestCheck,
  packageActions,
  packageLane,
  packageOutput,
  currentPackage,
  packageView,
  recordRuntimeStatus,
  parseRuntimeStatus,
  claimProtocolRefusal,
  requeueRun,
  answerQuestion,
  followUpRun,
  runLog,
  runtimeStatus,
  stopRun,
  sweepLost,
  recordQuietSweep,
  runEvidence,
  reconcileSubject,
  reconcileRun,
  updateDraft,
  checkoutsHeld,
} from "./work.js";
import { publishAccepted, resumePublishing, undoLanded } from "./work-publish.js";
import { decisionChallenge, overrideChallenge, recheckChallenge } from "./work-contracts.js";
import { notifySignOff } from "./sign-off-status.js";
import { activeRuns, activeRunSummaries, ifNoneMatchTags, requireOwnedRun, runDetail, runEgress, runEvents, runLogRead, type RunEventQuery } from "./run-reads.js";
import { runOutputPreview, runOutputs } from "./run-outputs.js";
import type { updateNoticeFor } from "./update-notice.js";

export const VERSION = "0.1.0";

/** The most missed events the stream replays on reconnect; further behind gets a loss frame. */
export const STREAM_REPLAY_MAX = 5000;

/**
 * How often the event stream sends its heartbeat, which carries when the daemon last claimed. The
 * web app calls the daemon silent after 20 s without a claim; a 10 s beat keeps that margin wide.
 */
export const STREAM_HEARTBEAT_MS = 10_000;

export interface AppOptions {
  chat?: ChatOptions;
  db: Db;
  /** Where unhandled errors are reported. Default: one line on standard error with the stack. */
  onError?: (err: unknown) => void;
  auth: AuthConfig;
  root: string;
  updateNotice?: ReturnType<typeof updateNoticeFor>;
  /** Built web app to serve at /, if present. */
  webDir?: string;
  /** Seconds a run claim lasts without a heartbeat. Default 90. */
  leaseSeconds?: number;
  /** Enables new enrollment; existing companions stay controlled when off. */
  guidedPreparation?: boolean;
  preparedRelease?: boolean;
  preparationSources?: WorkConfig["preparationSources"];
  preparationRepositories?: WorkConfig["preparationRepositories"];
  preparationLanes?: WorkConfig["preparationLanes"];
  /** Seconds between sweeps for lost runs. Default 15; 0 turns the timer off. */
  sweepSeconds?: number;
  /**
   * Seconds an agent's question with a recommended option waits for a person before Control Rod takes
   * the recommendation (question-timeout.ts). Default 600; 0 turns policy answers off. Checked on the
   * lost-run sweep's timer.
   */
  questionTimeoutSeconds?: number;
  /** The most missed events the stream replays on reconnect. Default STREAM_REPLAY_MAX. */
  streamReplayMax?: number;
  /** How often the event stream sends its heartbeat (and the cursors it carries). Default STREAM_HEARTBEAT_MS; tests shorten it. */
  heartbeatMs?: number;
  /** The most event streams open at once. Default STREAM_MAX. */
  streamMax?: number;
  /** Open a draft pull request when work bound to a repository checkout is accepted. Default on; CONTROLROD_PUBLISH_PULL_REQUESTS=0 turns it off. */
  publishPullRequests?: boolean;
  /**
   * A one-time code the very first passkey registration must carry. The server prints it and writes it
   * to a file only the owner can read, so someone else who can reach the port (another account on the
   * machine, or a proxy or tunnel in front of it) cannot claim the installation first. Unset, the
   * first registration needs no code (tests).
   */
  setupCode?: string;
  /** Called once the first passkey is registered, so the code's file can be removed. */
  onSetupDone?: () => void;
  /** Control Rod's own folder for the practice project's sample copy. Default ~/.controlrod/practice. */
  practiceDir?: string;
  /** The card terminals (tests pass one with a stand-in for the daemon's pty helper). */
  cardTerminals?: CardTerminals;
  /** The map tile URL template (the installation setting CONTROLROD_MAP_TILE_URL). Unset or empty: no tiles, no outside host. */
  mapTileUrl?: string;
}

/** Whether a typed setup code matches, ignoring case, spaces and dashes, compared in constant time. */
export function setupCodeMatches(expected: string, typed: unknown): boolean {
  const norm = (v: string) => createHash("sha256").update(v.replace(/[\s-]/g, "").toUpperCase()).digest();
  return typeof typed === "string" && timingSafeEqual(norm(expected), norm(typed));
}

const OUTPUT_PATH = /^\/packages\/[^/?#]+\/(?:outputs\/|verification-evidence\/[^/?#]+\/)/;

/** Policy for agent outputs: sandboxed, no script, images and inline styles only. */
/**
 * The Content-Security-Policy on the app's own HTML. Only scripts from this server run (no inline
 * script, no eval), nothing is embedded as an object, the page cannot be framed, and it fetches only
 * from this server. Styles may be inline: the DOCX viewer (docx-preview) writes a <style> element
 * for a document's styles and the code viewer writes style attributes, so style-src allows
 * 'unsafe-inline'. That only styles; script-src stays 'self', which is what stops injected code.
 * Fonts may be data: URLs: a DOCX with embedded fonts is drawn with useBase64URL, so docx-preview
 * writes them into @font-face rules as data: URLs. Map tiles load from the installation's
 * configured tile source only (images only); with none set, no outside host is allowed. Frames may
 * show web pages: the side panel's browser (BrowserPanel.tsx) puts a page the person opened in a
 * sandboxed frame. A framed page runs in its own origin, never this one (the browser refuses this
 * app's own address), and cannot navigate the app.
 */
export const appCsp = (tileSource?: MapTileSource) => [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob:${tileSource ? ` ${tileSource.cspSource}` : ""}`,
  "font-src 'self' data:",
  "connect-src 'self'",
  "frame-src 'self' http: https:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

export const OUTPUT_CSP = "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'";

const MIME: Record<string, string> = {
  ".md": "text/markdown; charset=utf-8",
  ".json": "application/json",
  ".geojson": "application/geo+json",
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".dxf": "application/dxf",
  ".dwg": "application/acad",
  ".csv": "text/csv; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

/** Every route reads at most this much body unless it raises its own limit (API-6). */
export const DEFAULT_BODY_LIMIT = 1024 * 1024;
/** A capture: up to 30,000,000 characters of text and attachment fences (spec CaptureRequest), plus JSON. */
export const CAPTURE_BODY_LIMIT = 32 * 1024 * 1024;
/** A draft package or preparation edit by a signed-in person. */
export const EDIT_BODY_LIMIT = 8 * 1024 * 1024;
/** The daemon's reports: run outputs up to 100 MB, base64 encoded, and log lines up to 16 MB each. */
export const DAEMON_BODY_LIMIT = 150 * 1024 * 1024;

const megabytes = (bytes: number) => `${Math.round(bytes / (1024 * 1024))} MB`;

/**
 * What the kernel's canonical JSON check refused, in words. The kernel reports
 * NumberNotAllowed("/path"), DuplicateKey("/path"), TooDeep("/path") or InvalidJson("..."); the
 * path is a JSON pointer, and "" is the whole body.
 */
export function canonicalJsonProblem(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  const m = /^(\w+)\("((?:[^"\\]|\\.)*)"\)$/.exec(text.trim());
  const at = (escaped: string) => {
    const pointer = escaped.replace(/\\(.)/g, "$1");
    return pointer ? `at ${pointer.length > 120 ? pointer.slice(0, 120) + "..." : pointer}` : "in the body";
  };
  switch (m?.[1]) {
    case "NumberNotAllowed":
      return `The number ${at(m[2]!)} is not allowed: Control Rod takes only whole numbers up to 9007199254740991 in JSON. Send a fraction or a larger number as a string, for example "37.5"`;
    case "DuplicateKey":
      return `The JSON names the same key twice ${at(m[2]!)}. Send each key once`;
    case "TooDeep":
      return `The JSON nests too deeply ${at(m[2]!)}. Send at most 64 levels of objects and lists`;
    default:
      return "The request body is not valid JSON";
  }
}

/**
 * People use a passkey session; the daemon uses its token; grant brokers use narrow
 * per-grant credentials. Package lifecycle decisions still require the kernel.
 * Grant admission does not confer human decision rights or activate a runtime.
 */
export function buildApp(opts: AppOptions): FastifyInstance {
  const ajv = loadValidator();
  const cfg: WorkConfig = { root: opts.root, ajv, guidedPreparation: opts.guidedPreparation ?? false, preparedRelease: opts.preparedRelease ?? false, ...(opts.preparationSources?{preparationSources:opts.preparationSources}:{}), ...(opts.preparationRepositories?{preparationRepositories:opts.preparationRepositories}:{}), ...(opts.preparationLanes?{preparationLanes:opts.preparationLanes}:{}), ...(opts.leaseSeconds ? { leaseSeconds: opts.leaseSeconds } : {}), practiceDir: opts.practiceDir ?? defaultPracticeDir() };
  // Accepted work bound to a repository checkout opens its draft pull request after the accept commits.
  const resumePullRequests = opts.publishPullRequests ?? process.env.CONTROLROD_PUBLISH_PULL_REQUESTS !== "0";
  if (resumePullRequests) cfg.publish = (id, revision) => void publishAccepted(db, id, revision).catch((e) => console.error("[control-rod] pull request:", e));
  cfg.signOff = (id, revision, reason, sha) => void notifySignOff(db, id, revision, reason, sha).catch((e) => console.error("[control-rod] sign-off status:", e instanceof Error ? e.message : "failed"));
  const { db } = opts;
  const tiles = parseMapTileUrl(opts.mapTileUrl ?? process.env.CONTROLROD_MAP_TILE_URL);
  if (tiles.invalid) console.warn("[control-rod] CONTROLROD_MAP_TILE_URL is not a usable tile URL (https, or http on localhost, with {z}, {x} and {y}); map tiles stay off.");
  const appPolicy = appCsp(tiles.source);
  // The Vite dev origin is dropped outside development here, so the write check and WebAuthn agree.
  const auth: AuthConfig = { ...opts.auth, origins: permittedOrigins(opts.auth.origins, process.env) };
  // A small body limit everywhere, so a request nobody signed in for is never read past 1 MB. The
  // few routes that take large bodies raise it for themselves and check who is asking in onRequest,
  // before the body is read (the pattern preparation/grant-routes.ts uses).
  const app = Fastify({ logger: false, bodyLimit: DEFAULT_BODY_LIMIT });
  // Accepted work whose pull request never got an outcome is picked up once at start, not on a timer.
  if (resumePullRequests) app.addHook("onReady", async () => { void resumePublishing(db).catch((e) => console.error("[control-rod] pull request:", e)); });
  // A drive that is not connected leaves its folder listed as unavailable; it never stops the API starting.
  app.addHook("onReady", async () => { await loadRepoFolders(db).then(syncRepoFoldersFile).catch((e) => console.error("[control-rod] repo folders:", e instanceof Error ? e.message : "failed")); });
  const parseJson = app.getDefaultJsonParser("error", "error");
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser("application/json", { parseAs: "buffer" }, (req, body, done) => {
    let raw: string;
    try {
      raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body as Buffer);
    } catch {
      done(Object.assign(new Error("The request body is not valid UTF-8 text"), { statusCode: 400, refusalCode: "not-json" }));
      return;
    }
    // A POST that says JSON but sends nothing is a request with no body, not a malformed one.
    if (raw.trim() === "") {
      done(null, undefined);
      return;
    }
    // Telemetry reports on /runner/claim carry non-integer measurements (float64 percentages, USD,
    // tok/s, ratios) from external tools like CodexBar and oMLX.
    if (req.url !== "/runner/claim") {
      try {
        validateRawJson(raw);
      } catch (e) {
        done(Object.assign(new Error(canonicalJsonProblem(e)), { statusCode: 400, refusalCode: "not-json" }));
        return;
      }
    }
    parseJson(req, raw, done);
  });
  app.register(cookie);
  const terminals = opts.cardTerminals ?? new CardTerminals();
  app.register(websocket, socketOptions(terminals));
  app.setValidatorCompiler(({ schema }) => ajv.compile(schema));

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof Refusal) {
      const taught = teach(err.code);
      return reply.code(err.status).send({ code: err.code, message: err.message, change: taught.change, ...(taught.floor ? { floor: true } : {}) });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 413) {
      const limit = reply.request.routeOptions?.bodyLimit ?? DEFAULT_BODY_LIMIT;
      const taught = teach("too-large");
      return reply.code(413).send({ code: "too-large", message: `This request is larger than this route accepts (${megabytes(limit)})`, change: taught.change });
    }
    if (status && status < 500) {
      const code = (err as { refusalCode?: string }).refusalCode ?? "invalid";
      return reply.code(status).send({ code, message: (err as Error).message, change: teach(code).change });
    }
    // PostgreSQL stores no U+0000 in text or jsonb. Text that carries one (a paste from a terminal or a
    // binary file) is the sender's to fix, not a server failure.
    const pgCode = (err as { code?: unknown }).code;
    if (pgCode === "22P05" || pgCode === "22021") {
      return reply.code(400).send({ code: "invalid", message: "The text contains a null character (U+0000), which cannot be stored. Remove it and try again." });
    }
    // A short reference ties what the person sees to the one line in the log that explains it.
    const ref = randomBytes(4).toString("hex");
    (opts.onError ?? ((e) => console.error(`[control-rod] unhandled error (reference ${ref}):`, e)))(err);
    return reply.code(500).send({
      code: "error",
      message: `Something went wrong on the server. Its log has the details under reference ${ref} (run controlrod logs to see it).`,
    });
  });

  // Cookies ride along on requests other pages make, including pages on other localhost ports
  // (same-site), so every state-changing request must show it came from this app. Runner routes
  // use the daemon's bearer token, which a browser never sends on its own, and skip the check.
  const allowedOrigins = new Set(auth.origins);
  const allowedHosts = extractAllowedHosts(allowedOrigins, process.env.CONTROLROD_ALLOWED_HOSTS);
  const secureSessionCookie = auth.origins.some((o) => {
    try {
      const u = new URL(o);
      return u.protocol === "https:" && u.hostname !== "localhost" && u.hostname !== "127.0.0.1";
    } catch {
      return false;
    }
  });
  app.addHook("onSend", async (req, reply) => {
    refreshSessionCookie(req, reply, secureSessionCookie);
    if (!reply.hasHeader("x-content-type-options")) reply.header("x-content-type-options", "nosniff");
    if (!reply.hasHeader("x-frame-options")) reply.header("x-frame-options", "DENY");
    if (!reply.hasHeader("referrer-policy")) reply.header("referrer-policy", "no-referrer");
    // The app's pages. Output files set their own, stricter policy before this runs.
    if (!reply.hasHeader("content-security-policy") && String(reply.getHeader("content-type") ?? "").startsWith("text/html")) {
      reply.header("content-security-policy", appPolicy);
    }
  });
  app.addHook("onRequest", async (req) => {
    const rawHost = req.headers.host;
    const hostHeader = Array.isArray(rawHost) ? undefined : rawHost;
    if (!isAllowedHostHeader(hostHeader, allowedHosts)) {
      throw new Refusal(403, "invalid-host", "Refused: the Host header is not allowed for this Control Rod server");
    }
  });
  app.addHook("onRequest", async (req) => {
    if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return;
    if (req.url.startsWith("/runner/")) return;
    // The command line's bearer token, like the daemon's, is never sent by a browser on its own.
    if (isCli(auth, req)) return;
    const origin = req.headers.origin;
    if (origin !== undefined) {
      if (allowedOrigins.has(origin)) return;
    } else {
      const site = req.headers["sec-fetch-site"];
      if (site === "same-origin" || site === "none") return;
    }
    throw new Refusal(403, "cross-origin", "Refused: this request did not come from the Control Rod app");
  });

  const person = async (req: FastifyRequest): Promise<string> => {
    if (isDaemon(auth, req)) throw new Refusal(403, "forbidden", "The daemon cannot act for a person");
    if (isCli(auth, req)) {
      const owner = await cliUser(db);
      if (!owner) throw new Refusal(401, "signed-out", "Set up Control Rod in the browser first");
      return owner;
    }
    const user = await sessionUser(db, req);
    if (!user) throw new Refusal(401, "signed-out", passkeysOn() ? "Sign in with your passkey" : "Sign in to Control Rod: run controlrod open in a terminal");
    return user;
  };
  const packageUser = async (req: FastifyRequest, id: string) => {
    const user = await person(req);
    await requireOwnPackage(db, (await callerFor(db, user)).orgId, id);
    return user;
  };
  const runUser = async (req: FastifyRequest, id: string, runId: string) => {
    const user = await person(req);
    const { orgId } = await callerFor(db, user);
    await requireOwnedRun(db, orgId, id, runId);
    return user;
  };
  const daemon = (req: FastifyRequest) => {
    if (!isDaemon(auth, req)) throw new Refusal(401, "unauthorized", "Daemon token required");
  };
  // Routes that take large bodies check who is asking before the body is read (API-6).
  const asPerson = { onRequest: async (req: FastifyRequest) => void (await person(req)) };
  const asDaemon = { bodyLimit: DAEMON_BODY_LIMIT, onRequest: async (req: FastifyRequest) => daemon(req) };

  // Runs whose daemon stopped renewing its lease are retired as lost: on a timer, and before the
  // office or a claim is read so neither ever shows a dead run as working.
  // A failed sweep is logged, never silent: runs it missed are swept on the next pass.
  const sweep = () => sweepLost(db, cfg).catch((e) => (opts.onError ?? ((err) => console.error("[control-rod] sweep failed:", err)))(e));
  // A page read sweeps only when the sweep has something to do (a read-only check), and page reads
  // that arrive together share one sweep, so reads do not queue on the sweep's locks (API-16).
  let sharedSweep: Promise<unknown> | null = null;
  const sweepForRead = async () => {
    if (!(await sweepNeeded(db).catch(() => true))) return;
    sharedSweep ??= sweep().finally(() => (sharedSweep = null));
    await sharedSweep;
  };
  // Questions with a recommended option that nobody answered in time are answered with it, on the
  // same timer (question-timeout.ts). A failed pass is logged; the next one tries again.
  const questionTimeout = opts.questionTimeoutSeconds ?? DEFAULT_QUESTION_TIMEOUT_SECONDS;
  // Passes that overlap (a slow pass still running when the timer fires again) share one pass.
  let sharedAnswer: Promise<unknown> | null = null;
  const sweepEvery = opts.sweepSeconds ?? 15;
  // The wait counts only time this process was up and awake to see an answer come in, so a restart
  // or a wake from sleep never answers a pile of old questions at once (question-timeout.ts).
  const watch = new QuestionWatch(Date.now(), sweepEvery * 1000);
  const refusedQuestions = new Map<string, string>();
  const answerOverdue = () => (sharedAnswer ??= answerOverdueQuestions(db, cfg, questionTimeout, Date.now(), refusedQuestions, watch)
    .catch((e) => (opts.onError ?? ((err) => console.error("[control-rod] question sweep failed:", err)))(e))
    .finally(() => (sharedAnswer = null)));
  // The Inbox is the costliest page read, and one change on the stream asks for it twice at once
  // (the Inbox badge, and the control-room summary that counts it). Requests for the same person
  // that arrive while it is being worked out share that one answer; nothing is kept once it is
  // given, so a later change is always read afresh (and is announced on the stream, which asks again).
  const inboxInFlight = new Map<string, ReturnType<typeof inbox>>();
  const inboxShared = (user: string): ReturnType<typeof inbox> => {
    let p = inboxInFlight.get(user);
    if (!p) {
      p = inbox(db, cfg, user).finally(() => inboxInFlight.delete(user));
      inboxInFlight.set(user, p);
    }
    return p;
  };
  cfg.supervision = { startedAt: Date.now(), sweepSeconds: sweepEvery };
  if (sweepEvery > 0) {
    const timer = setInterval(() => {
      watch.tick();
      void sweep();
      void answerOverdue();
    }, sweepEvery * 1000);
    timer.unref();
    app.addHook("onClose", async () => clearInterval(timer));
  }

  app.get("/health", async () => ({ status: "ok" as const, version: VERSION }));

  /* ---- auth ---- */
  app.get("/auth/session", async (req) => {
    const user = await sessionUser(db, req);
    const registered = await isRegistered(db);
    return { registered, signed_in: user !== null, ...(user ? { user } : {}), ...(!registered && opts.setupCode ? { setup_code_required: true } : {}), passkeys: passkeysOn() ? "on" : "off",
      // Whether anyone here can sign in with a passkey: the page chooses its sign-in screen from it.
      ...(registered ? { has_passkey: await anyUsablePasskey(db) } : {}) };
  });
  /** Proves a signed-in person holds one of their passkeys right now, before they add another. */
  app.post("/auth/step-up/options", async (req) => {
    const user = await sessionUser(db, req);
    if (!user) throw new Refusal(401, "unauthorized", "Sign in first");
    return { options: await assertionOptions(db, auth, "step-up", { user }, undefined, user) };
  });
  /**
   * Three ways to register a passkey: the very first one (bootstrap); a new person with an
   * administrator's invitation; or a signed-in Member adding one to their own account, signed with
   * a passkey they already hold. Nothing else registers.
   */
  /**
   * First run with passkeys off: a name and the setup code, nothing else. The first person is set up
   * with the founding authorities a first passkey brings, and signed in. Refused while passkeys are on
   * (the first person then registers a passkey) and once anyone is set up. The code is checked exactly
   * as strictly as for the first passkey.
   */
  app.post<{ Body: { name?: string; setup_code?: string } }>("/auth/setup", async (req, reply) => {
    if (passkeysOn()) throw new Refusal(409, "passkey-required", "Passkeys are on, so the first person registers a passkey");
    if (await isRegistered(db)) throw new Refusal(409, "already-set-up", "Control Rod is already set up");
    if (opts.setupCode && !setupCodeMatches(opts.setupCode, req.body?.setup_code))
      throw new Refusal(403, "setup-code", "That setup code doesn't match");
    const name = String(req.body?.name ?? "owner").slice(0, 60) || "owner";
    await setupFirstPerson(db, name);
    opts.onSetupDone?.();
    await startSessionWithoutPasskey(db, reply, name, secureSessionCookie).catch(() => { throw new Refusal(403, "member-inactive", "This membership is not active"); });
    return { registered: true, signed_in: true, user: name };
  });
  app.post<{ Body: { name?: string; invitation?: string; step_up?: Record<string, unknown>; setup_code?: string } }>("/auth/register/options", async (req) => {
    if (!(await isRegistered(db))) {
      if (opts.setupCode && !setupCodeMatches(opts.setupCode, req.body?.setup_code))
        throw new Refusal(403, "setup-code", "That setup code doesn't match");
      const name = String(req.body?.name ?? "owner").slice(0, 60) || "owner";
      return { options: await registrationOptions(db, auth, name, { kind: "first" }) };
    }
    // A code from `controlrod passkey add` arrives through the same invitation link: it adds a passkey for the owner.
    const terminalUser = takeTerminalCode(req.body?.invitation, "passkey");
    if (terminalUser) return { options: await registrationOptions(db, auth, terminalUser, { kind: "terminal" }) };
    if (typeof req.body?.invitation === "string") {
      const hash = createHash("sha256").update(req.body.invitation).digest("hex");
      const r = await db.query<{ user_name: string }>(
        `select m.user_name from member_invitations i join members m on m.id = i.member_id
          where i.token_hash = $1 and i.used_at is null and i.expires_at > now() and m.body->>'status' = 'active'`, [hash]);
      if (!r.rows[0]) throw new Refusal(403, "invitation-invalid", "This invitation is not valid; ask an administrator for a new one");
      return { options: await registrationOptions(db, auth, r.rows[0].user_name, { kind: "invitation", invitation_hash: hash }) };
    }
    const user = await sessionUser(db, req);
    if (!user) throw new Refusal(403, "forbidden", "A passkey exists; sign in to add another, or use an invitation");
    if (req.body?.name !== undefined && req.body.name !== user)
      throw new Refusal(403, "own-account-only", "You can add a passkey only to your own account; an administrator invites new people");
    if (!req.body?.step_up) throw new Refusal(403, "step-up-required", "Sign with a passkey you already hold to add another");
    const ok = await checkAssertion(db, auth, "step-up", req.body.step_up as never);
    // A passkey from another account says so; any other refusal says why.
    if (!ok.ok && ok.reason !== "other-person") throw passkeyRefused(ok.reason);
    if (!ok.ok || ok.user !== user || ok.data.user !== user) throw new Refusal(403, "step-up-failed", "That signature did not come from your account");
    return { options: await registrationOptions(db, auth, user, { kind: "additional", via: ok.credentialId }) };
  });
  app.post("/auth/register/verify", async (req, reply) => {
    let registered: { user: string; credentialId: string } | null;
    try {
      registered = await registrationVerify(db, auth, req.body as never);
    } catch (e) {
      if ((e as { code?: string }).code) throw e;
      throw new Refusal(403, "registration-refused", (e as Error).message);
    }
    if (!registered) throw new Refusal(400, "invalid", "Passkey registration failed");
    const { user, credentialId } = registered;
    endPasskeyCodes(user);
    opts.onSetupDone?.();
    await startSession(db, reply, user, credentialId, secureSessionCookie).catch(() => { throw new Refusal(403, "member-inactive", "This membership is not active"); });
    return { registered: true, signed_in: true, user };
  });
  app.post("/auth/login/options", async () => {
    if (!(await isRegistered(db))) throw new Refusal(409, "not-registered", "Register a passkey first");
    return { options: await assertionOptions(db, auth, "login", {}) };
  });
  app.post("/auth/login/verify", async (req, reply) => {
    const ok = await requireAssertion(db, auth, "login", req.body, 401);
    await startSession(db, reply, ok.user, ok.credentialId, secureSessionCookie).catch(() => { throw new Refusal(401, "invalid", "Passkey sign-in failed"); });
    return { registered: true, signed_in: true, user: ok.user };
  });
  app.post("/auth/logout-all", async (req, reply) => {
    await endAllSessions(db, req, await person(req), reply);
    return { registered: await isRegistered(db), signed_in: false };
  });
  /**
   * From the terminal (`controlrod open`, `controlrod passkey add`): a one-time link for this Mac's
   * browser. The code travels in the address's fragment, which the browser never sends to a server.
   */
  const terminalLink = async (req: FastifyRequest, purpose: "sign-in" | "passkey") => {
    if (!isCli(auth, req)) throw new Refusal(401, "unauthorized", "Only the controlrod command on this Mac can ask for this");
    const base = (auth.origins[0] ?? "http://localhost:7300").replace(/\/+$/, "");
    // Nobody is set up yet: the sign-in link lands on the setup page with the setup code filled in. Only
    // the holder of the command-line token gets here, and the code travels in the fragment (never sent to a server).
    if (purpose === "sign-in" && opts.setupCode && !(await isRegistered(db)))
      return { url: `${base}/#setup=${opts.setupCode}`, expires_in_seconds: SIGN_IN_LINK_SECONDS };
    const user = await terminalOwner(db);
    if (!user) throw new Refusal(409, "not-registered", "Set up Control Rod in the browser first, as its owner");
    const code = issueTerminalCode(user, purpose);
    return { url: `${base}/#${purpose === "sign-in" ? "signin" : "invitation"}=${code}`, expires_in_seconds: purpose === "sign-in" ? SIGN_IN_LINK_SECONDS : PASSKEY_CODE_SECONDS };
  };
  app.post("/auth/cli/sign-in-link", async (req) => terminalLink(req, "sign-in"));
  app.post("/auth/cli/passkey-code", async (req) => terminalLink(req, "passkey"));
  // A security key signs from the terminal wherever a passkey signs (terminal-signing.ts).
  registerTerminalSigning(app, db, auth);
  /** The browser turns a terminal sign-in code into a session. */
  app.post<{ Body: { code?: string } }>("/auth/sign-in-link", async (req, reply) => {
    const user = takeTerminalCode(req.body?.code, "sign-in");
    if (!user) throw new Refusal(401, "sign-in-link-expired", "This sign-in link has expired or was already used. Run controlrod open again.");
    const credentialId = await usableCredentialOf(db, user);
    // The owner holds no passkey and passkeys are off: the link signs them in without one.
    const bare = !credentialId && !passkeysOn() && (await holdsNoPasskey(db, user));
    if (!credentialId && !bare) throw new Refusal(409, "no-passkey", NO_PASSKEY);
    await (credentialId ? startSession(db, reply, user, credentialId, secureSessionCookie) : startSessionWithoutPasskey(db, reply, user, secureSessionCookie))
      .catch(() => { throw new Refusal(403, "member-inactive", "This membership is not active"); });
    return { registered: true, signed_in: true, user };
  });
  app.post("/auth/logout", async (req, reply) => {
    await endSession(db, req, reply);
    return { registered: await isRegistered(db), signed_in: false };
  });

  /* ---- administration (specification 10.2) ---- */
  app.get("/admin", async (req) => {
    const caller = await callerFor(db, await person(req));
    const q = await db.query<{ body: unknown }>("select body from members where org_id = $1 order by body->>'user_name'", [caller.orgId]);
    const projects = await db.query<{ body: unknown }>("select body from projects where org_id = $1 order by body->>'name'", [caller.orgId]);
    const defaultPolicy = await defaultPolicyOf(db, caller.orgId);
    const defaultSigning = defaultPolicy ? (policySummary({ signing_policy: defaultPolicy }).signing ?? null) : null;
    return {
      me: caller,
      bootstrap: await needsBootstrap(db, caller.orgId),
      qualification: await currentQualification(db, caller.memberId),
      members: q.rows.map((r) => r.body),
      projects: projects.rows.map((r) => r.body),
      policy: (await currentPolicySet(db, caller.orgId))?.record ?? null,
      // The owner's signed default for what needs a passkey: the choice, never the assertion.
      default_signing_policy: defaultSigning,
      hardware_formats_in_force: [...((await currentPolicySet(db, caller.orgId))?.record.hardware_attestation_formats ?? DEFAULT_HARDWARE_FORMATS)],
      commands: adminCatalog(),
      actions: await adminActions(db, caller),
      // The floors (specification 11.2): no person, decision or setting lifts them.
      floors: Object.entries(REASONS).filter(([, r]) => r.floor).map(([code, r]) => ({ code, sentence: r.sentence, change: r.change })),
      // The records the administrative forms choose from (plan task 5.4).
      registry: await adminRegistry(db, { ...caller, administrator: isAdministrator(await currentQualification(db, caller.memberId)) }),
    };
  });
  app.post<{ Params: { name: string }; Body: { payload?: Record<string, unknown> } }>("/admin/commands/:name/options", async (req) => {
    const caller = await callerFor(db, await person(req));
    if (!ADMIN_COMMANDS[req.params.name]) throw new Refusal(404, "not-found", "No such administrative command");
    const payload = req.body?.payload ?? {};
    const subject = adminSubject(req.params.name, caller, payload);
    const nonce = randomBytes(16).toString("hex");
    const challenge = new Uint8Array(createHash("sha256").update(`admin|${subject}|${nonce}`).digest());
    const options = await assertionOptions(db, auth, "admin", { command: req.params.name, member: caller.memberId, subject_digest: subject, nonce }, challenge, caller.userName);
    return { subject_digest: { algorithm: "sha256", value: subject }, options };
  });
  type AdminCommandBody = { payload?: Record<string, unknown>; assertion?: Record<string, unknown> };
  async function executeAdminCommand(req: FastifyRequest<{ Body: AdminCommandBody }>, name: string, projectId?: string) {
    const user = await person(req);
    const caller = await callerFor(db, user);
    const payload = req.body?.payload ?? {};
    if (projectId !== undefined && payload.project_id !== projectId) {
      throw new Refusal(400, "invalid", "The project ID in the request must match the path");
    }
    let signed: { subject: string; credentialId: string; nonce: string; assertion: Record<string, unknown> } | null = null;
    // Presence, not truthiness: a null or false assertion is a malformed signature, never a press.
    // A signature that came and did not verify is refused with its reason, never taken as a press.
    if (req.body !== null && typeof req.body === "object" && "assertion" in req.body) {
      if (!req.body.assertion) throw passkeyRefused("bad-signature");
      const ok = await requireAssertion(db, auth, "admin", req.body.assertion);
      if (ok.user !== user || ok.data.command !== name || ok.data.member !== caller.memberId) throw signatureMismatch();
      signed = { subject: String(ok.data.subject_digest), credentialId: ok.credentialId, nonce: String(ok.data.nonce), assertion: req.body.assertion };
    }
    return runAdmin(db, { root: cfg.root, work: cfg, ...(cfg.preparationLanes ? { preparationLanes: cfg.preparationLanes } : {}) }, name, caller, payload, signed);
  }
  app.post<{ Params: { name: string }; Body: AdminCommandBody }>("/admin/commands/:name", async (req) =>
    executeAdminCommand(req, req.params.name));

  preparationRoutes(app, db, cfg, (req) => packageUser(req, (req.params as { id: string }).id), auth);
  repoRoutes(app, person, () => checkoutsHeld(db));
  grantRoutes(app, db, cfg, (req) => packageUser(req, (req.params as { packageId: string }).packageId));
  // Chat may show its owner what is running and read the repositories they pick.
  const chat = opts.chat && { work: { inbox: inboxShared, repos: (org: string) => listLocalRepos(db, org) }, ...opts.chat };
  if (chat) app.register(async scoped => chatRoutes(scoped, db, chat, ajv), { prefix: "/chat" });
  else app.get("/chat/capabilities", async () => ({enabled:false,model:"",challenge:false}));
  workflowRoutes(app, db, cfg.root, async (req) => callerFor(db, await person(req)));

  /* ---- workspace projects (audited project defaults & soft-archive) ---- */
  app.get("/workspace/projects", async (req) => {
    const caller = await callerFor(db, await person(req));
    return listWorkspaceProjects(db, caller.orgId);
  });
  /** Projects whose repository folder is missing, with the same-named repo found under a Repo folder. */
  app.get("/workspace/projects/repairs", async (req) => {
    const caller = await callerFor(db, await person(req));
    return projectRepairs(db, caller.orgId);
  });
  app.post<{ Body: AdminCommandBody }>("/workspace/projects", async (req, reply) => {
    const proj = await executeAdminCommand(req, "project.workspace-create");
    return reply.code(201).send(proj);
  });
  app.patch<{ Params: { id: string }; Body: AdminCommandBody }>("/workspace/projects/:id", async (req) =>
    executeAdminCommand(req, "project.workspace-update", req.params.id));
  app.post<{ Params: { id: string }; Body: AdminCommandBody }>("/workspace/projects/:id/archive", async (req) =>
    executeAdminCommand(req, "project.workspace-archive", req.params.id));
  app.get("/workspace/projects/archived", async (req) => {
    const caller = await callerFor(db, await person(req));
    return listArchivedProjects(db, caller.orgId);
  });
  app.post<{ Params: { id: string }; Body: AdminCommandBody }>("/workspace/projects/:id/restore", async (req) =>
    executeAdminCommand(req, "project.workspace-restore", req.params.id));

  /* ---- practice (change record practice-agent) ---- */
  // A new practice card on the practice project: the fixed request, with the sample's files attached.
  // The project itself is made by the project.practice-start command, which takes a press.
  app.post("/practice/cards", async (req, reply) => {
    const user = await person(req);
    const caller = await callerFor(db, user);
    const projectId = await activePracticeProject(db, caller.orgId);
    if (!projectId) throw new Refusal(409, "practice-not-started", "Start the practice project first. It takes one press.");
    const { text, sample_dir } = practiceCardText(cfg.root, cfg.practiceDir ?? defaultPracticeDir(), projectId);
    const capture = await createCapture(db, cfg, user, text, "web", "public");
    return reply.code(201).send({ project_id: projectId, sample_dir, capture });
  });

  /** The repositories under the Repo folders, most recently used first. */
  app.get("/repos/local", async (req) => {
    const caller = await callerFor(db, await person(req));
    return listLocalRepos(db, caller.orgId);
  });
  /** The person's GitHub repositories not on this computer yet. */
  app.get("/repos/github", async (req) => {
    await person(req);
    return githubRepoChoices();
  });
  /** Gets a GitHub repository onto this computer (into the first Repo folder) and returns it as a local repository. */
  app.post<{ Body: Record<string, unknown> }>("/repos/clone", asPerson, async (req) => {
    const caller = await callerFor(db, await person(req));
    const made = await cloneGithubRepo(req.body);
    const listed = (await listLocalRepos(db, caller.orgId)).find((r) => r.path === made.path);
    if (!listed) throw new Refusal(409, "repo-not-in-folders", `${made.name} is now in ${made.folder}, but it is not listed there. Check Repo folders in Setup.`);
    return listed;
  });
  /** Where a project's accepted work lands now: its folder, a local Git repository, or GitHub. */
  app.get<{ Params: { id: string } }>("/workspace/projects/:id/where-work-lands", asPerson, async (req) => {
    const caller = await callerFor(db, await person(req));
    return whereWorkLands(db, caller.orgId, req.params.id);
  });
  /** Makes a GitHub repository for a project's folder or local repository and sends its work there. */
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/workspace/projects/:id/put-on-github", asPerson, async (req) => {
    const caller = await callerFor(db, await person(req));
    return putOnGithub(db, caller.orgId, req.params.id, req.body ?? {});
  });
  /** One task in one repository: its project's card in its own worktree. A repo with no project gets one in the same request (a press); 409 only when the caller may not make projects. */
  app.post<{ Body: Record<string, unknown> }>("/prompt", { ...asPerson, bodyLimit: CAPTURE_BODY_LIMIT }, async (req, reply) => {
    const user = await person(req);
    const caller = await callerFor(db, user);
    try {
      const deps = { db, cfg, user, orgId: caller.orgId, source: isCli(auth, req) ? "cli" as const : "web" as const, held: () => checkoutsHeld(db) };
      try {
        return reply.code(201).send(await submitPrompt(deps, req.body));
      } catch (first) {
        // A repo in the owner's Repo folders with no project yet: make it here, as the press would, and
        // add the card in the same request. Someone who may not make projects still gets the 409.
        if (!(first instanceof ProjectNeedsPasskey)) throw first;
        const payload = firstPromptProject(first.detail, req.body);
        try {
          await runAdmin(db, { root: cfg.root, work: cfg, ...(cfg.preparationLanes ? { preparationLanes: cfg.preparationLanes } : {}), ...(deps.source === "cli" ? { via: "cli" as const } : {}) }, "project.workspace-create", caller, payload, null);
        } catch (e) {
          if (e instanceof Refusal && e.status === 403) throw first;
          throw e;
        }
        return reply.code(201).send({ ...(await submitPrompt(deps, req.body)), project_created: true });
      }
    } catch (e) {
      if (e instanceof ProjectNeedsPasskey) {
        return reply.code(409).send({ code: e.code, message: e.message, change: teach(e.code).change, ...e.detail });
      }
      throw e;
    }
  });

  /* ---- captures ---- */
  app.get("/captures", async (req) => {
    const caller = await callerFor(db, await person(req));
    return listCaptures(db, caller.orgId);
  });
  app.post<{ Body: Record<string, unknown> }>("/captures", { ...asPerson, bodyLimit: CAPTURE_BODY_LIMIT }, async (req, reply) => {
    const user = await person(req);
    const request = captureRequest(cfg, req.body, isCli(auth, req));
    const capture = await createCapture(db, cfg, user, request.text, request.source, request.lane, request.checkout);
    return reply.code(201).send(capture);
  });
  /** A repository's open issues, for a person to pick which to bring in (issues.ts). Read on the press only. */
  app.get<{ Querystring: { repo?: string } }>("/captures/github-issues", async (req) => {
    await person(req);
    return listIssues({ db }, req.query.repo);
  });
  /** One issue in as one card, bound to the worktree the page prepared; it waits unclassified for Start. */
  app.post<{ Body: { repo?: unknown; number?: unknown; header?: unknown; checkout?: unknown } }>("/captures/from-issue", async (req, reply) => {
    const user = await person(req);
    const header = typeof req.body?.header === "string" ? req.body.header.trim() : "";
    if (header.length > 600 || !/^(\[[a-z-]+:[^\]\n]*\]\s*)*$/.test(header)) throw new Refusal(400, "invalid", "The card header is not valid.");
    const done = await importIssue({
      db, actor: { kind: "human", id: user },
      create: (text) => createCapture(db, cfg, user, text, "web", undefined, req.body?.checkout),
    }, req.body?.repo, req.body?.number, header ? `${header}\n\n` : "");
    return reply.code(201).send(done);
  });
  app.post<{ Params: { id: string }; Body: { lane?: string } }>("/captures/:id/classify", async (req) => {
    const caller = await callerFor(db, await person(req));
    return classifyCapture(db, cfg, caller, req.params.id, req.body?.lane);
  });
  app.post<{ Params: { id: string } }>("/captures/:id/dismiss", async (req) => {
    const caller = await callerFor(db, await person(req));
    return dismissCapture(db, cfg, caller, req.params.id);
  });

  /* ---- packages ---- */
  app.get("/packages", async (req) => {
    // Scoped to the caller's organization, like the package view and its person verifications.
    const caller = await callerFor(db, await person(req));
    return listPackages(db, caller.orgId);
  });
  app.get("/packages/replaced", async (req) => listReplaced(db, (await callerFor(db, await person(req))).orgId));
  app.get<{ Params: { id: string } }>("/packages/:id", async (req) => {
    // Gated by the caller's organization, as the person verifications route is, since the view names
    // originators (M1 ruling 14).
    const caller = await callerFor(db, await person(req));
    await requireOwnPackage(db, caller.orgId, req.params.id);
    const view = await packageView(db, req.params.id, cfg);
    const row = await currentPackage(db, req.params.id);
    const who = row ? await originatorsInOrder(db, row) : [];
    return { ...view, originators: who, preparation_enabled: cfg.guidedPreparation };
  });
  app.put<{ Params: { id: string } }>("/packages/:id", { ...asPerson, bodyLimit: EDIT_BODY_LIMIT }, async (req, reply) => {
    const user = await packageUser(req, req.params.id);
    const ifMatch = typeof req.headers["if-match"] === "string" ? req.headers["if-match"] : undefined;
    const saved = await updateDraft(db, cfg, user, req.params.id, req.body, ifMatch);
    return reply.header("ETag", saved.etag).header("Cache-Control", "no-store").send(saved.body);
  });
  app.get<{ Params: { id: string } }>("/packages/:id/actions", async (req) => {
    const user = await packageUser(req, req.params.id);
    return packageActions(db, cfg, user, req.params.id);
  });
  app.get<{ Params: { id: string; "*": string } }>("/packages/:id/outputs/*", async (req, reply: FastifyReply) => {
    await packageUser(req, req.params.id);
    const name = req.params["*"];
    const bytes = await packageOutput(db, req.params.id, name);
    const dot = name.lastIndexOf(".");
    const ext = dot > 0 ? name.slice(dot).toLowerCase() : "";
    const type = MIME[ext];
    reply.header("content-type", type ?? "application/octet-stream").header("x-content-type-options", "nosniff");
    const lane = await packageLane(db, req.params.id, cfg);
    if (lane) reply.header("x-controlrod-lane", lane);
    // Agent outputs are untrusted. Anything a browser could run as a document (SVG, HTML, XML)
    // is served in a sandbox with an opaque origin and no script, so it can never act with the
    // owner's session. PDFs open in the browser's own viewer, which has no access to this origin.
    if (ext !== ".pdf") reply.header("content-security-policy", OUTPUT_CSP);
    if (type === undefined) reply.header("content-disposition", "attachment");
    return reply.send(bytes);
  });
  app.get<{Params:{id:string;runId:string;"*":string}}>("/packages/:id/verification-evidence/:runId/*",async(req,reply)=>{
    await runUser(req, req.params.id, req.params.runId);
    const name=req.params["*"],bytes=await verificationEvidence(db,req.params.id,req.params.runId,name);
    const dot=name.lastIndexOf("."),ext=dot>0?name.slice(dot).toLowerCase():"",type=MIME[ext];
    reply.header("content-type",type??"application/octet-stream").header("x-content-type-options","nosniff").header("content-security-policy",OUTPUT_CSP);
    if(!type)reply.header("content-disposition","attachment");return reply.send(bytes);
  });
  app.get<{ Params: { id: string; runId: string } }>("/packages/:id/runs/:runId", async (req) => {
    const caller = await callerFor(db, await person(req));
    return runDetail(db, caller.orgId, req.params.id, req.params.runId);
  });
  app.get<{ Params: { id: string; runId: string } }>("/packages/:id/runs/:runId/egress", async (req) => {
    const caller = await callerFor(db, await person(req));
    return runEgress(db, caller.orgId, req.params.id, req.params.runId);
  });
  app.get<{ Params: { id: string; runId: string }; Querystring: RunEventQuery }>("/packages/:id/runs/:runId/events", async (req) => {
    const caller = await callerFor(db, await person(req));
    return runEvents(db, caller.orgId, req.params.id, req.params.runId, req.query);
  });
  app.get<{ Params: { id: string; runId: string }; Querystring: { after?: string } }>("/packages/:id/runs/:runId/outputs", async (req, reply) => {
    const caller = await callerFor(db, await person(req));
    reply.header("cache-control", "private, no-store");
    return runOutputs(db, caller.orgId, req.params.id, req.params.runId, req.query.after);
  });
  app.get<{ Params: { id: string; runId: string }; Querystring: { path?: string } }>("/packages/:id/runs/:runId/outputs/preview", async (req, reply) => {
    const caller = await callerFor(db, await person(req));
    reply.header("cache-control", "private, no-store");
    return runOutputPreview(db, caller.orgId, req.params.id, req.params.runId, req.query.path);
  });
  app.get<{ Params: { id: string; runId: string } }>("/packages/:id/runs/:runId/log", async (req, reply) => {
    const caller = await callerFor(db, await person(req));
    // A log can hold secrets from a repository, so, like every private route, it is never stored by
    // the browser. The tag still lets a client that holds the last answer in memory ask "changed?".
    reply.header("cache-control", "private, no-store");
    const asked = ifNoneMatchTags(req.headers["if-none-match"]);
    const { etag, lines, total } = await runLogRead(db, caller.orgId, req.params.id, req.params.runId, asked.tags);
    reply.header("etag", etag);
    // How many lines this run has ever stored, as of this read: the cursor the stream's run-log
    // frames continue from (live-frames.ts). Not part of the body, which spec/ fixes.
    reply.header(RUN_LOG_TOTAL_HEADER, String(total));
    if (lines === null || asked.any) return reply.code(304).send();
    // Logs are masked as they arrive; masking again on the way out covers logs stored before that.
    const known = environmentSecrets();
    return { lines: maskLines(lines, { known }) };
  });

  interface DecisionBody {
    kind: string;
    package_revision: number;
    reason?: string;
    assertion?: Record<string, unknown>;
    expected_subject_digest?: { algorithm: string; value: string };
  }
  app.post<{ Params: { id: string }; Body: DecisionBody }>("/packages/:id/decisions/options", async (req) => {
    const issuedTo = await packageUser(req, req.params.id);
    const { kind, package_revision: revision } = req.body ?? ({} as DecisionBody);
    const s = await decisionSubject(db, req.params.id, String(kind), Number(revision), cfg, issuedTo);
    const shown = req.body?.expected_subject_digest?.value;
    if (shown !== undefined && shown !== s.digest) {
      throw new Refusal(409, "changed", "This package changed since you opened it. Reload and review the current version.");
    }
    const nonce = randomBytes(16).toString("hex");
    const options = await assertionOptions(
      db,
      auth,
      "decision",
      { package_id: req.params.id, kind, revision, subject_digest: s.digest, nonce },
      decisionChallenge(s.digest, String(kind), Number(revision), nonce),
      issuedTo,
    );
    // The terminal room signs only with a security key added from the terminal (plan step 14).
    if (isCli(auth, req) && !options.controlrod.terminal_key)
      throw new Refusal(409, "no-terminal-key", "Add your security key first, in a terminal: controlrod key add. Or decide in the app.");
    return { subject_digest: { algorithm: "sha256", value: s.digest }, options, namespace: SSHSIG_NAMESPACE };
  });
  app.post<{ Params: { id: string }; Body: DecisionBody }>("/packages/:id/decisions", async (req, reply) => {
    const user = await packageUser(req, req.params.id);
    const body = req.body ?? ({} as DecisionBody);
    let signed: { subject_digest: string; assertion: Record<string, unknown>; nonce?: string } | null = null;
    const assertionSent = body !== null && typeof body === "object" && "assertion" in body;
    // From the terminal, a decision that approves or ends work is signed with the person's security
    // key, whatever the signing policy allows: the command line's token alone (which a program on this
    // computer could read) never releases, accepts or rejects anything. Sending work back approves
    // nothing and only starts another revision, so it follows the board's rule: a press is enough
    // where the signing policy says so, and applyDecision refuses it where it does not.
    const pressedReturn = body?.kind === "return" && !assertionSent;
    if (isCli(auth, req) && !pressedReturn && !(assertionSent && isSshCredential((body.assertion as { id?: unknown } | undefined)?.id)))
      throw new Refusal(403, "terminal-needs-key", "From the terminal, a decision is signed with your security key.");
    // A passkey that came and did not verify is refused with its reason, never taken as a press.
    if (assertionSent) {
      if (!body.assertion) throw passkeyRefused("bad-signature");
      const ok = await requireAssertion(db, auth, "decision", body.assertion);
      if (
        ok.user !== user ||
        ok.data.package_id !== req.params.id ||
        ok.data.kind !== body.kind ||
        Number(ok.data.revision) !== Number(body.package_revision)
      ) throw signatureMismatch();
      signed = {
        subject_digest: String(ok.data.subject_digest), assertion: body.assertion as Record<string, unknown>,
        ...(typeof ok.data.nonce === "string" ? { nonce: ok.data.nonce } : {}),
      };
    }
    const decision = await applyDecision(db, cfg, user, req.params.id, {
      kind: String(body.kind),
      package_revision: Number(body.package_revision),
      ...(body.reason ? { reason: String(body.reason) } : {}),
      ...(typeof body.expected_subject_digest?.value === "string" ? { expected_digest: body.expected_subject_digest.value } : {}),
    }, signed);
    return reply.code(201).send(decision);
  });

  /* ---- person verification (specification 11.5) ---- */
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>("/packages/:id/person-verifications/options", async (req) => {
    const issuedTo = await packageUser(req, req.params.id);
    const s = await personVerificationSubject(db, issuedTo, req.params.id, req.body);
    const nonce = randomBytes(16).toString("hex");
    const options = await assertionOptions(db, auth, "person-verification",
      { package_id: req.params.id, revision: s.req.package_revision, subject_digest: s.digest, nonce },
      new Uint8Array(createHash("sha256").update(`${s.digest}|person-verification|${nonce}`).digest()), issuedTo);
    return { subject_digest: { algorithm: "sha256", value: s.digest }, options };
  });
  app.post<{ Params: { id: string }; Body: Record<string, unknown> & { assertion?: Record<string, unknown> } }>("/packages/:id/person-verifications", async (req, reply) => {
    const user = await packageUser(req, req.params.id);
    const { assertion, ...body } = req.body ?? {};
    let signed: { subject_digest: string; assertion: Record<string, unknown> } | null = null;
    if (assertion) {
      const ok = await requireAssertion(db, auth, "person-verification", assertion);
      if (ok.user !== user || ok.data.package_id !== req.params.id || Number(ok.data.revision) !== Number(body.package_revision)) throw signatureMismatch();
      signed = { subject_digest: String(ok.data.subject_digest), assertion, ...(typeof ok.data.nonce === "string" ? { nonce: ok.data.nonce } : {}) };
    }
    return reply.code(201).send(await recordPersonVerification(db, user, req.params.id, body, signed));
  });

  app.post<{ Params: { id: string; runId: string } }>("/packages/:id/runs/:runId/stop", async (req) => {
    const user = await runUser(req, req.params.id, req.params.runId);
    return stopRun(db, cfg, user, req.params.id, req.params.runId);
  });
  app.post<{ Params: { id: string; runId: string }; Body: { reason?: string } }>(
    "/packages/:id/runs/:runId/override-independence/options",
    async (req) => {
      const issuedTo = await runUser(req, req.params.id, req.params.runId);
      const s = await overrideSubject(db, req.params.id, req.params.runId, req.body?.reason, issuedTo);
      const nonce = randomBytes(16).toString("hex");
      const options = await assertionOptions(
        db,
        auth,
        "override",
        { package_id: req.params.id, run_id: req.params.runId, revision: s.revision, reason: s.reason, subject_digest: s.digest },
        overrideChallenge(s.digest, s.revision, req.params.runId, nonce),
        issuedTo,
      );
      return { subject_digest: { algorithm: "sha256", value: s.digest }, options };
    },
  );
  app.post<{ Params: { id: string; runId: string }; Body: { reason?: string; assertion?: Record<string, unknown> } }>(
    "/packages/:id/runs/:runId/override-independence",
    async (req) => {
      const user = await runUser(req, req.params.id, req.params.runId);
      const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
      let signed: { subject_digest: string; assertion: Record<string, unknown> } | null = null;
      if (req.body?.assertion) {
        const ok = await requireAssertion(db, auth, "override", req.body.assertion);
        if (ok.user !== user || ok.data.package_id !== req.params.id || ok.data.run_id !== req.params.runId || ok.data.reason !== reason) throw signatureMismatch();
        signed = { subject_digest: String(ok.data.subject_digest), assertion: req.body.assertion };
      }
      return overrideIndependence(db, cfg, user, req.params.id, req.params.runId, reason, signed);
    },
  );
  app.get<{ Params: { id: string }; Querystring: { limit?: string; before?: string } }>("/packages/:id/checker-attempts", async (req) => {
    const caller = await callerFor(db, await person(req));
    await requireOwnPackage(db, caller.orgId, req.params.id);
    return checkerAttempts(db, req.params.id, req.query);
  });
  app.post<{ Params: { id: string } }>("/packages/:id/checks", async (req, reply) => {
    const caller = await callerFor(db, await person(req));
    await requireOwnPackage(db, caller.orgId, req.params.id);
    return reply.code(201).send(await requestCheck(db, cfg, req.params.id));
  });
  app.post<{ Params: { id: string }; Body: { reason?: string } }>("/packages/:id/recheck-overrides/options", async (req) => {
    const caller = await callerFor(db, await person(req));
    await requireOwnPackage(db, caller.orgId, req.params.id);
    const s = await recheckSubject(db, req.params.id, req.body?.reason, caller.userName);
    const nonce = randomBytes(16).toString("hex");
    const options = await assertionOptions(
      db,
      auth,
      "recheck-override",
      { package_id: req.params.id, revision: s.revision, reason: s.reason, subject_digest: s.digest, deliverable_digest: s.deliverable },
      recheckChallenge(s.digest, s.revision, s.deliverable, nonce),
      caller.userName,
    );
    return {
      subject_digest: { algorithm: "sha256", value: s.digest },
      deliverable_digest: { algorithm: "sha256", value: s.deliverable },
      options,
    };
  });
  app.post<{ Params: { id: string }; Body: { reason?: string; assertion?: Record<string, unknown> } }>("/packages/:id/recheck-overrides", async (req) => {
    const user = await person(req);
    const caller = await callerFor(db, user);
    await requireOwnPackage(db, caller.orgId, req.params.id);
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
    let signed: { subject_digest: string; assertion: Record<string, unknown> } | null = null;
    if (req.body?.assertion) {
      const ok = await requireAssertion(db, auth, "recheck-override", req.body.assertion);
      if (ok.user !== user || ok.data.package_id !== req.params.id || ok.data.reason !== reason) throw signatureMismatch();
      signed = { subject_digest: String(ok.data.subject_digest), assertion: req.body.assertion };
    }
    return recordRecheckOverride(db, cfg, user, req.params.id, reason, signed);
  });
  /* ---- reconcile an unknown outcome (specification 22) ---- */
  app.post<{ Params: { id: string; runId: string }; Body: { reason?: string } }>("/packages/:id/runs/:runId/reconcile/options", async (req) => {
    const issuedTo = await runUser(req, req.params.id, req.params.runId);
    const s = await reconcileSubject(db, issuedTo, req.params.id, req.params.runId, req.body?.reason);
    const nonce = randomBytes(16).toString("hex");
    const options = await assertionOptions(db, auth, "reconcile", { package_id: req.params.id, run_id: req.params.runId, subject_digest: s.digest, nonce },
      new Uint8Array(createHash("sha256").update(`${s.digest}|reconcile|${nonce}`).digest()), issuedTo);
    return { subject_digest: { algorithm: "sha256", value: s.digest }, options };
  });
  app.post<{ Params: { id: string; runId: string }; Body: { reason?: string; assertion?: Record<string, unknown> } }>("/packages/:id/runs/:runId/reconcile", async (req) => {
    const user = await runUser(req, req.params.id, req.params.runId);
    let signed: { subject_digest: string; assertion: Record<string, unknown> } | null = null;
    if (req.body?.assertion) {
      const ok = await requireAssertion(db, auth, "reconcile", req.body.assertion);
      if (ok.user !== user || ok.data.package_id !== req.params.id || ok.data.run_id !== req.params.runId) throw signatureMismatch();
      signed = { subject_digest: String(ok.data.subject_digest), assertion: req.body.assertion };
    }
    return reconcileRun(db, cfg, user, req.params.id, req.params.runId, req.body?.reason, signed);
  });

  /** Answers the question an author run stopped on; the next author run starts with the answer. */
  app.post<{ Params: { id: string; runId: string } }>("/packages/:id/runs/:runId/answer", async (req, reply) => {
    const user = await runUser(req, req.params.id, req.params.runId);
    return reply.code(201).send(await answerQuestion(db, cfg, user, req.params.id, req.params.runId, req.body));
  });

  /** A note to the card's running author: the run stops and the next one starts with it (work.ts followUpRun). Not in spec/. */
  app.post<{ Params: { id: string; runId: string }; Body: { text?: unknown } | undefined }>("/packages/:id/runs/:runId/follow-up", async (req, reply) => {
    const user = await runUser(req, req.params.id, req.params.runId);
    return reply.code(201).send(await followUpRun(db, cfg, user, req.params.id, req.params.runId, req.body?.text));
  });

  /** One press on an accepted card with failing checks or review comments: a follow-up card fixes them on that branch; on a conflicting one, a card redoes it on the latest code (fixup.ts). */
  for (const [path, start] of [["fix-checks", startCheckFix], ["fix-review", startReviewFix], ["redo", startRedo]] as const) {
    app.post<{ Params: { id: string } }>(`/packages/:id/${path}`, async (req, reply) => {
      const user = await packageUser(req, req.params.id);
      const done = await start({
        db, user, actor: { kind: "human", id: user }, held: () => checkoutsHeld(db),
        createCapture: (text, lane, checkout) => createCapture(db, cfg, user, text, "web", lane, checkout),
      }, req.params.id);
      return reply.code(201).send(done);
    });
  }

  /** One press: accepted work that landed on the person's own branch is taken back out with a new commit (repo-land.ts). */
  app.post<{ Params: { id: string } }>("/packages/:id/undo-landing", async (req, reply) => {
    const user = await packageUser(req, req.params.id);
    return reply.code(201).send(await undoLanded(db, user, req.params.id));
  });

  /** One press on a finished card: its worktree folder is saved as a checkpoint, then removed (tidy.ts). */
  app.post<{ Params: { id: string } }>("/packages/:id/remove-folder", async (req, reply) => {
    const user = await packageUser(req, req.params.id);
    const done = await removeCardWorktree({
      db, actor: { kind: "human", id: user }, held: () => checkoutsHeld(db), watch: (url) => pullRequestWatcher.forCleanup(url),
    }, req.params.id);
    return reply.code(201).send(done);
  });

  app.post<{ Params: { id: string; runId: string } }>("/packages/:id/runs/:runId/requeue", async (req, reply) => {
    const user = await runUser(req, req.params.id, req.params.runId);
    return reply.code(201).send(await requeueRun(db, cfg, user, req.params.id, req.params.runId));
  });

  /** The Inbox: what waits on the viewer by gate risk then age, what waits on others, and the digest since a sequence. */
  app.get<{ Querystring: { since?: string } }>("/inbox", async (req) => {
    const user = await person(req);
    await sweepForRead();
    const raw = req.query.since;
    if (raw === undefined || raw === "") return inboxShared(user);
    return inbox(db, cfg, user, Number(raw));
  });
  app.get("/office", async (req) => {
    // Scoped to the caller's organization, like the package list and views.
    const caller = await callerFor(db, await person(req));
    await sweepForRead();
    return office(db, caller.orgId);
  });
  /** The office floor for the viewer: one AgentFigure per agent, from recorded data only (plan task 4.6). */
  app.get<{ Querystring: { presenting?: string } }>("/office/figures", async (req) => {
    const user = await person(req);
    await sweepForRead();
    return officeFigures(db, cfg, user, req.query.presenting === "true");
  });
  /** A SCRAM, its stopped runs and every quarantine batch with digests, for the people reviewing it. */
  app.get<{ Querystring: { presenting?: string } }>("/scrams", async (req) => {
    const caller = await callerFor(db, await person(req));
    return activeScramsFor(db, caller.orgId, req.query.presenting === "true");
  });
  /** What pulling SCRAM with a scope would stop now, by the pull's own selection (OV-12). */
  app.get<{ Querystring: { scope?: string; project_id?: string; presenting?: string } }>("/scrams/preview", async (req) => {
    const caller = await callerFor(db, await person(req));
    return scramPreview(db, caller.orgId, req.query, req.query.presenting === "true");
  });
  app.get<{ Params: { id: string } }>("/scrams/:id", async (req) => {
    const caller = await callerFor(db, await person(req));
    return scramView(db, caller.orgId, req.params.id);
  });
  /** The Roster: roles, baselines as recorded on runs, versions a pin may name, and sandboxes as launched (plan task 5.1). */
  app.get("/roster", async (req) => {
    const caller = await callerFor(db, await person(req));
    return roster(db, caller.orgId);
  });
  /** The record verified: the chain, each seal checked again, and what no seal covers yet (plan task 5.3). */
  app.get("/records/verify", async (req) => {
    const caller = await callerFor(db, await person(req));
    return verifyRecords(db, auth, caller.orgId);
  });
  /** The head a seal made now would cover, for the screen to show and the signature to name. */
  app.get("/records/head", async (req) => {
    await callerFor(db, await person(req));
    return { head: await chainHead(db) };
  });
  /** A package's inclusion proof: the chain segment holding its events, up to the seal that covers them. */
  app.get<{ Params: { id: string } }>("/packages/:id/proof", async (req) => {
    const caller = await callerFor(db, await person(req));
    // The bundle is self contained; the control plane's own checks of it and of the whole chain travel beside it.
    return inclusionProof(db, auth, caller.orgId, req.params.id);
  });
  /** An audit export: every event recorded in a time window, up to the seal that covers them. */
  app.get<{ Querystring: { from?: string; to?: string } }>("/records/export", async (req) => {
    const caller = await callerFor(db, await person(req));
    return windowExport(db, auth, caller.orgId, req.query.from, req.query.to);
  });
  /** A package's recorded person verifications, every revision, oldest first. */
  app.get<{ Params: { id: string } }>("/packages/:id/person-verifications", async (req) => {
    const caller = await callerFor(db, await person(req));
    return listPersonVerifications(db, caller.orgId, req.params.id);
  });
  /** Deterministic controlrod.aibom.v1 JSON document with SHA-256 digest for a package (read-only). */
  app.get<{ Params: { id: string } }>("/packages/:id/aibom", async (req) => {
    const caller = await callerFor(db, await person(req));
    return packageAibomView(db, caller.orgId, req.params.id);
  });
  /** Loaded CRGO governance ontology with SHA-256 digest and deterministic summary (read-only). */
  app.get("/governance/ontology", async (req) => {
    await callerFor(db, await person(req));
    return governanceOntologyView();
  });
  /** Live 5-state CRGO governance matrix annotated with observed runtime signals (read-only). */
  app.get("/governance/matrix", async (req) => {
    const caller = await callerFor(db, await person(req));
    return governanceMatrixView(db, caller.orgId);
  });
  /** Human oversight health metrics computed from recorded decisions and blind pre-checks (read-only). */
  app.get("/governance/oversight", async (req) => {
    const caller = await callerFor(db, await person(req));
    return governanceOversightView(db, caller.orgId);
  });
  /** Budgets with their use this window, the latest usage records, and which runtimes report tokens (plan task 5.2). */
  app.get("/usage", async (req) => {
    const caller = await callerFor(db, await person(req));
    await sweepForRead();
    return usageView(db, caller.orgId);
  });
  app.get("/runtimes", async (req) => {
    return { ...(await runtimeStatus(db, (await callerFor(db, await person(req))).orgId)), ...(await agentUpdateView(db)), ...(await agentUpdateRequestView(db)) };
  });
  /** Update agent CLIs now (an administrator). The daemon runs it between runs; requests name agents only. */
  const updateAdmin = async (req: FastifyRequest) => {
    const caller = await callerFor(db, await person(req));
    if (!isAdministrator(await currentQualification(db, caller.memberId))) {
      throw new Refusal(403, "administrator-only", "Only an administrator can update agents on this computer");
    }
  };
  app.post("/runtimes/agent-updates", async (req) => {
    await updateAdmin(req);
    const asked = await requestAgentUpdate(db, req.body);
    notifyRuntimes();
    return asked;
  });
  app.delete<{ Params: { id: string } }>("/runtimes/agent-updates/:id", async (req, reply) => {
    await updateAdmin(req);
    await cancelAgentUpdate(db, req.params.id);
    notifyRuntimes();
    return reply.code(204).send();
  });
  app.get("/update-notice", async (req) => {
    await callerFor(db, await person(req));
    return (await opts.updateNotice?.read()) ?? null;
  });
  app.post("/update-notice/check", async (req) => {
    await callerFor(db, await person(req));
    return (await opts.updateNotice?.check()) ?? null;
  });
  /** Repo folders: where the owner keeps git repositories, each by its real path, and whether it can be read now. */
  app.get("/repo-folders", async (req) => {
    await callerFor(db, await person(req));
    return repoFolders();
  });
  /** First-run setup: which agents are seated and when to check with the person. */
  app.get("/setup", async (req) => {
    await callerFor(db, await person(req));
    return setupView(db);
  });
  app.put("/setup", async (req) => {
    const caller = await callerFor(db, await person(req));
    return recordSetup(db, caller, req.body);
  });
  /** One Agents roster switch: that seat only. */
  app.put<{ Params: { runtime: string } }>("/setup/seats/:runtime", async (req) => {
    const caller = await callerFor(db, await person(req));
    return recordSeat(db, caller, req.params.runtime, req.body);
  });
  /** Provider CLIs the daemon probed. Read-only. No token is accepted or returned. */
  app.get("/subscriptions", async (req) => {
    return subscriptionView(db, (await callerFor(db, await person(req))).orgId);
  });
  /** Usage-limit readings the agent CLIs reported, for the control room. Read-only; no token. */
  app.get("/usage/limits", async (req) => {
    await callerFor(db, await person(req));
    return usageLimitsView(db);
  });
  app.get<{ Querystring: { provider?: string; window?: string; hours?: string } }>("/usage/limits/history", async (req) => {
    await callerFor(db, await person(req));
    return usageLimitsHistory(db, req.query);
  });
  app.post<{ Params: { id: string }; Body: { auto_resume_at_reset?: boolean; resets_at?: string } }>("/usage/limits/providers/:id/pause", async (req) => {
    const caller = await callerFor(db, await person(req));
    return pauseUsageProvider(db, req.params.id, req.body, (c) => authorizeInstallSetting(c, caller));
  });
  app.delete<{ Params: { id: string } }>("/usage/limits/providers/:id/pause", async (req) => {
    const caller = await callerFor(db, await person(req));
    return unpauseUsageProvider(db, req.params.id, (c) => authorizeInstallSetting(c, caller));
  });
  app.get("/control-room/summary", async (req) => {
    const user = await person(req);
    const caller = await callerFor(db, user);
    // A page read like the inbox and the office: it sweeps only when the sweep has something to do
    // (API-16). The timer and every claim still sweep in full.
    await sweepForRead();
    const [scrams, box, runs] = await Promise.all([
      activeScramsFor(db, caller.orgId, false),
      inboxShared(user),
      activeRunSummaries(db, caller.orgId),
    ]);
    const firstScram = scrams.scrams[0]?.scram as { scope?: string; drill?: boolean } | undefined;
    return controlRoomSummary(db, caller.orgId, {
      waitingOnYou: box.items.length,
      activeRunsCount: runs.length,
      scram: {
        active: scrams.scrams.length > 0,
        drill: Boolean(firstScram?.drill),
        ...(firstScram?.scope ? { scope: firstScram.scope } : {}),
      },
    });
  });
  app.get("/runs", async (req) => {
    const caller = await callerFor(db, await person(req));
    return activeRuns(db, caller.orgId);
  });
  app.get("/runs/active", async (req) => {
    const caller = await callerFor(db, await person(req));
    return activeRunSummaries(db, caller.orgId);
  });
  app.get("/metrics", async (req) => {
    const caller = await callerFor(db, await person(req));
    return metrics(db, caller.orgId);
  });

  /* ---- events ---- */
  /* ---- card terminal (a live shell in the card's own folder; card-terminals.ts) ---- */
  // Only a signed-in browser session opens one: these routes are not command-line routes, and the
  // daemon's token is refused by person(). Every terminal belongs to the person who opened it.
  app.addHook("onClose", async () => terminals.closeAll());
  // A shell runs as the account Control Rod runs under, so only the person who set Control Rod up on
  // this machine (the terminal owner, as for terminal sign-in) opens one. Another member would
  // otherwise get that account's files, keys and sign-ins.
  const requireTerminalOwner = async (user: string) => {
    if ((await terminalOwner(db)) !== user) throw new Refusal(403, "card-terminal-owner-only", "Only the person who set up Control Rod on this computer can open a terminal, because it runs as their account.");
  };
  app.post<{ Params: { id: string }; Body: { cols?: unknown; rows?: unknown; prompt?: unknown; hidden?: unknown } | undefined }>("/packages/:id/terminal", async (req, reply) => {
    const user = await person(req);
    const caller = await callerFor(db, user);
    await requireTerminalOwner(user);
    const folder = await cardFolder(db, caller.orgId, req.params.id);
    await requireGitLink(db, req.params.id, folder);
    // A terminal already running there is only reattached; a new one waits until the person has seen
    // any agent settings git hides in the folder ("open" is their Open anyway).
    const live = terminals.find(user, req.params.id);
    if (!(live?.running && live.folder === folder)) await requireNoHiddenAgentConfig(db, req.params.id, folder, req.body?.hidden === "open");
    const size = terminalSize(req.body?.cols, req.body?.rows, { cols: 80, rows: 24 });
    // The person's choice of the card prompt, from the terminal's menu: "off" turns it off for this terminal.
    // Anything else (or nothing) leaves it as the server has it. (These terminal routes are not in spec/.)
    const sized = req.body?.cols !== undefined || req.body?.rows !== undefined;
    return reply.code(201).send(terminals.open(user, req.params.id, folder, size, req.body?.prompt !== "off", sized));
  });
  /** Whether the card has a folder a terminal can open in, and the person's terminal there if one runs. */
  app.get<{ Params: { id: string } }>("/packages/:id/terminal", async (req) => {
    const user = await person(req);
    const caller = await callerFor(db, user);
    try {
      const folder = await cardFolder(db, caller.orgId, req.params.id);
      return { folder, terminal: terminals.find(user, req.params.id) };
    } catch (e) {
      if (e instanceof Refusal && e.status === 409) return { folder: null, terminal: null, reason: e.message };
      throw e;
    }
  });
  /**
   * One text file in the card's folder, for a file:line link in its run log (folder-files.ts). The
   * same people and the same folder as the terminal; not a command-line route, and not in spec/.
   */
  app.get<{ Params: { id: string }; Querystring: { path?: unknown } }>("/packages/:id/folder-file", async (req, reply) => {
    const user = await person(req);
    const caller = await callerFor(db, user);
    const folder = await cardFolder(db, caller.orgId, req.params.id);
    reply.header("cache-control", "no-store");
    return readFolderFile(folder, req.query.path);
  });
  /**
   * What the card's author has changed so far (folder-diff.ts, issue #382): per-file counts, and the
   * diff itself with `full=1`. Against the commit the newest author run started from, and naming that
   * run, so the board can drop an answer for a run that is no longer the newest. Same people and folder
   * as the terminal; not a command-line route, and not in spec/.
   */
  app.get<{ Params: { id: string }; Querystring: { full?: unknown } }>("/packages/:id/folder-diff", async (req, reply) => {
    const user = await person(req);
    const caller = await callerFor(db, user);
    const folder = await cardFolder(db, caller.orgId, req.params.id);
    reply.header("cache-control", "no-store");
    const gitDir = await boundGitDir(db, req.params.id);
    if (!gitDir) throw new Refusal(409, "no-card-git", "This card's folder has no Git history of its own, so its changes cannot be shown.");
    const r = await db.query<{ id: string; head: string | null }>(
      `select r.id, r.body->'checkout'->>'head' as head from runs r join packages p on p.id = r.package_id and p.revision = r.package_revision
        where r.package_id = $1 and r.role = 'author' order by p.revision desc, r.round desc, r.created_at desc limit 1`, [req.params.id]);
    const latest = r.rows[0];
    if (!latest?.head) throw new Refusal(409, "no-author-run", "No agent has started on this card's folder yet.");
    return folderDiff(folder, gitDir, latest.head, latest.id, req.query.full === "1");
  });
  /**
   * A shell in one of the person's repositories, with no card: a repository directly inside a Repo folder
   * (Setup), the same list the board's repository picker shows. Reused while it runs.
   */
  const listedRepos = async (orgId: string) => (await listLocalRepos(db, orgId)).map((r) => r.path);
  app.post<{ Body: { path?: unknown; cols?: unknown; rows?: unknown; prompt?: unknown } | undefined }>("/repos/terminal", async (req, reply) => {
    const user = await person(req);
    await requireTerminalOwner(user);
    const caller = await callerFor(db, user);
    const folder = repoShellFolder(await listedRepos(caller.orgId), req.body?.path);
    const size = terminalSize(req.body?.cols, req.body?.rows, { cols: 80, rows: 24 });
    const sized = req.body?.cols !== undefined || req.body?.rows !== undefined;
    return reply.code(201).send(terminals.open(user, repoKey(folder), folder, size, req.body?.prompt !== "off", sized));
  });
  /** The person's shell in a repository, if one runs there. */
  app.get<{ Querystring: { path?: unknown } }>("/repos/terminal", async (req) => {
    const user = await person(req);
    const caller = await callerFor(db, user);
    const folder = repoShellFolder(await listedRepos(caller.orgId), req.query.path);
    return { folder, terminal: terminals.find(user, repoKey(folder)) };
  });
  /** The person's terminals, each with its card's title (a repository shell: the repository's name), for the Terminals page. */
  app.get("/terminals", async (req) => {
    const user = await person(req);
    const caller = await callerFor(db, user);
    const all = terminals.list(user);
    if (all.length === 0) return [];
    // A repository shell whose repository is no longer listed (a Repo folder removed) is left out.
    const repos = all.some((t) => t.kind === "repo") ? new Set(await listedRepos(caller.orgId)) : new Set<string>();
    const shells = all.filter((t) => t.kind === "repo" && repos.has(t.folder)).map((t) => ({ ...t, title: basename(t.folder) }));
    const list = all.filter((t) => t.kind === "card");
    if (list.length === 0) return shells;
    const ids = [...new Set(list.map((t) => t.package_id))];
    const r = await db.query<{ id: string; title: string }>(
      `select distinct on (p.id) p.id, p.body->>'title' as title
         from packages p join object_owners o on o.object_kind = 'package' and o.object_id = p.id
        where o.org_id = $1 and p.id = any($2) order by p.id, p.revision desc`,
      [caller.orgId, ids],
    );
    const titles = new Map(r.rows.map((x) => [x.id, x.title]));
    // A card the person can no longer see (another organization) leaves its terminal out.
    const cards = list.filter((t) => titles.has(t.package_id)).map((t) => ({ ...t, title: titles.get(t.package_id)! }));
    return all.flatMap((t) => [...cards, ...shells].filter((x) => x.id === t.id));
  });
  app.get<{ Params: { id: string } }>("/terminals/:id", async (req) => terminals.view(await person(req), req.params.id));
  /** The status bar: branch and changes, the card's agent and model, and the one-press actions for this folder. */
  app.get<{ Params: { id: string } }>("/terminals/:id/status", async (req) => {
    const v = terminals.view(await person(req), req.params.id);
    const repo = v.kind === "repo" ? { gitDir: worktreeGitDir(v.folder) } : undefined;
    return terminalStatus(db, v.package_id, v.folder, shellEnv(process.env), repo, terminals.helperPid(await person(req), req.params.id));
  });
  app.delete<{ Params: { id: string } }>("/terminals/:id", async (req, reply) => {
    terminals.close(await person(req), req.params.id);
    return reply.code(204).send();
  });
  /**
   * The terminal's one live connection (a WebSocket): a snapshot of its screen, then what it prints, as
   * binary frames; `{"exit": code}` when the shell ends. The page sends `{"i": text}` for typing and
   * `{"r": [cols, rows]}` for its size; a refusal comes back as `{"note": words}`.
   */
  const socketUsers = new WeakMap<FastifyRequest, string>();
  app.register(async (scoped) => {
    scoped.get<{ Params: { id: string } }>(
      "/terminals/:id/socket",
      {
        websocket: true,
        preValidation: async (req) => {
          // Any page the browser has open can ask for a WebSocket, and the browser sends this person's
          // cookie with it: only this app's own pages may open one.
          const origin = req.headers.origin;
          if (origin === undefined || !allowedOrigins.has(origin)) throw new Refusal(403, "cross-origin", "Refused: this request did not come from the Control Rod app");
          const user = await person(req);
          terminals.view(user, req.params.id);
          socketUsers.set(req, user);
        },
      },
      (socket, req) => {
        const user = socketUsers.get(req)!;
        // The same test as every request: the session still exists, the member is active, the passkey is not revoked.
        const stillSignedIn = async () => (await sessionUser(db, req)) === user;
        serveTerminalSocket(terminals, user, req.params.id, socket, stillSignedIn, undefined, "app");
      },
    );
    /**
     * The terminal room's socket (`controlrod`, plan step 11): the same terminal, for the command
     * line's token only, and only for the person who set Control Rod up, since the shell runs as their
     * account. A browser cannot send this token on a WebSocket, and a cookie alone is refused here.
     * It stops when the token no longer opens it or that person is no longer the terminal's owner.
     */
    scoped.get<{ Params: { id: string } }>(
      "/terminals/:id/room-socket",
      {
        websocket: true,
        preValidation: async (req) => {
          if (!isCli(auth, req)) throw new Refusal(403, "forbidden", "Only the terminal room opens this, with the command line's sign-in");
          const user = await person(req);
          await requireTerminalOwner(user);
          terminals.view(user, req.params.id);
          socketUsers.set(req, user);
        },
      },
      (socket, req) => {
        const user = socketUsers.get(req)!;
        const stillOwner = async () => isCli(auth, req) && (await person(req).catch(() => null)) === user && (await terminalOwner(db)) === user;
        serveTerminalSocket(terminals, user, req.params.id, socket, stillOwner, undefined, "room");
      },
    );
  });

  app.get<{ Querystring: { after?: string; before?: string } }>("/events", async (req) => {
    const caller = await callerFor(db, await person(req));
    // `before` pages back from the newest entry (the Records page); `after` reads forward from a cursor.
    if (req.query.before !== undefined) {
      const before = Number(req.query.before);
      return listEventsBefore(db, caller.orgId, Number.isSafeInteger(before) && before > 0 ? before : Number.MAX_SAFE_INTEGER);
    }
    const after = Number(req.query.after ?? 0) || 0;
    return listEvents(db, caller.orgId, Number.isSafeInteger(after) && after >= 0 ? after : 0);
  });
  app.get("/events/verify", async (req) => {
    const caller = await callerFor(db, await person(req));
    return verifyOrganizationEvents(db, caller.orgId);
  });
  /**
   * The event stream (specification 27). Durable frames are chain events, each with its sequence as
   * the SSE id, so a client that reconnects with Last-Event-ID (or ?after=) receives what it missed,
   * in order. A new connection first gets a checkpoint frame carrying the head id, so even a client
   * that has seen no event yet reconnects from a known place. When history cannot be replayed (too
   * far behind, or a sequence this chain never reached) the stream says so with a loss frame and the
   * client refreshes. Heartbeats are transient frames with no id.
   *
   * Frames are always read from the event table in sequence order. Appends hold an exclusive table
   * lock until commit, so committed sequences have no gaps; the in-process bus only wakes the
   * reader, because commit notifications from separate connections can arrive out of order.
   */
  const replayMax = opts.streamReplayMax ?? STREAM_REPLAY_MAX;
  let openStreams = 0;
  app.get<{ Querystring: { after?: string } }>("/events/stream", async (req, reply) => {
    const caller = await callerFor(db, await person(req));
    if (openStreams >= (opts.streamMax ?? STREAM_MAX))
      return reply.code(503).send({ code: "too-many-streams", message: "Too many live views are open. Close some tabs, then reconnect." });
    const raw = req.headers["last-event-id"] ?? req.query.after;
    const after = raw === undefined || raw === "" ? undefined : Number(raw);
    openStreams++;
    let counted = true;
    const uncount = () => {
      if (counted) openStreams--;
      counted = false;
    };
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    res.write(": connected\n\n");
    let lastSent = 0;
    let ready = false;
    let closed = false;
    let draining = false;
    let again = false;
    // Sends every visible committed event after lastSent, in order. One drain runs at a time; a wakeup
    // during a drain makes it look again before it stops.
    const drain = async () => {
      if (!ready || closed) return;
      if (draining) {
        again = true;
        return;
      }
      draining = true;
      try {
        do {
          again = false;
          for (;;) {
            const events = await listEvents(db, caller.orgId, lastSent);
            if (closed || res.destroyed) return;
            for (const event of events) {
              lastSent = event.seq;
              if (closed || res.destroyed) return;
              res.write(`id: ${event.seq}\nevent: event\ndata: ${JSON.stringify(event)}\n\n`);
            }
            if (events.length < 500) break;
          }
        } while (again && !closed);
      } catch (e) {
        app.log.warn({ err: e }, "event stream read failed; closing the stream");
        closed = true;
        res.end();
      } finally {
        draining = false;
      }
    };
    // Subscribe before reading the head, so nothing committed meanwhile is missed: any wakeup that
    // arrives before the head is known is honoured by the first drain.
    const onEvent = () => void drain();
    // Data-carrying ephemeral frames (live-frames.ts): only the caller's organization's, without the
    // organization, and only once the stream is ready (a frame before the checkpoint could be older
    // than the reads the client makes when it opens). Each carries a per-run cursor, so a client that
    // misses one reads again at the next frame or heartbeat.
    const onRunActivity = (notice: RunActivityNotice) => {
      if (!ready || closed || res.destroyed) return;
      if (notice.orgId !== caller.orgId) return;
      const { orgId: _org, ...payload } = notice;
      res.write(`event: ${RUN_ACTIVITY_EVENT}\ndata: ${JSON.stringify(payload)}\n\n`);
    };
    const onRunLog = (notice: RunLogNotice) => {
      if (!ready || closed || res.destroyed) return;
      if (notice.orgId !== caller.orgId) return;
      const { orgId: _org, ...payload } = notice;
      res.write(`event: ${RUN_LOG_EVENT}\ndata: ${JSON.stringify(payload)}\n\n`);
    };
    const onRuntimes = (payload: { at: string }) => {
      if (!ready || closed || res.destroyed) return;
      res.write(`event: ${RUNTIMES_EVENT}\ndata: ${JSON.stringify(payload)}\n\n`);
    };
    bus.on("event", onEvent);
    bus.on(RUN_ACTIVITY_EVENT, onRunActivity);
    bus.on(RUN_LOG_EVENT, onRunLog);
    bus.on(RUNTIMES_EVENT, onRuntimes);
    // The heartbeat is also the stream's slow reconciliation, at no cost to the database: the chain
    // head, when the daemon last claimed (GET /runtimes' reported_at), and the cursors of the
    // organization's recently active runs. A client compares them with what it holds and reads again
    // only what fell behind.
    const ping = setInterval(() => {
      if (closed || res.destroyed) return;
      const seen = daemonSeenAt();
      res.write(`event: heartbeat\ndata: ${JSON.stringify({ at: new Date().toISOString(), ...(seen ? { daemon_seen_at: seen } : {}), runs: liveRunCursors(caller.orgId) })}\n\n`);
    }, opts.heartbeatMs ?? STREAM_HEARTBEAT_MS);
    const cleanup = () => {
      closed = true;
      clearInterval(ping);
      bus.off("event", onEvent);
      uncount();
      bus.off(RUN_ACTIVITY_EVENT, onRunActivity);
      bus.off(RUN_LOG_EVENT, onRunLog);
      bus.off(RUNTIMES_EVENT, onRuntimes);
    };
    req.raw.on("close", cleanup);
    if (req.raw.destroyed || res.destroyed) cleanup();
    try {
      const { head, pending } = await eventPosition(db, caller.orgId, after, replayMax + 1);
      if (closed || res.destroyed) return;
      if (after !== undefined) {
        const valid = Number.isInteger(after) && after >= 0 && after <= head;
        if (!valid || pending > replayMax) {
          res.write(`id: ${head}\nevent: loss\ndata: ${JSON.stringify({ after: raw, resume_from: head, reason: valid ? "too far behind to replay" : "no such position in this event log" })}\n\n`);
          lastSent = head;
        } else {
          lastSent = after;
        }
      } else {
        res.write(`id: ${head}\nevent: checkpoint\ndata: ${JSON.stringify({ head })}\n\n`);
        lastSent = head;
      }
      ready = true;
      await drain();
    } catch (e) {
      cleanup();
      app.log.warn({ err: e }, "event stream initialization failed; closing the stream");
      if (!res.destroyed) res.end();
    }
  });

  /* ---- runner ---- */
  app.post<{ Body: { runtimes?: string[]; runtime_status?: unknown; run_ceiling_seconds?: unknown; subscription_report?: unknown; supports_checkouts?: unknown; supports_reasoning_effort?: unknown; usage_limits?: unknown; agent_updates?: unknown; agent_updates_unchecked?: unknown; claim_protocol?: unknown; supports_agent_update?: unknown } }>("/runner/claim", asDaemon, async (req, reply) => {
    daemon(req);
    // A daemon older than the jobs this server hands out could not read one: refused before any run
    // is handed out, in words that say what to do (review DMN-4).
    const outdated = claimProtocolRefusal(req.body?.claim_protocol);
    if (outdated) throw outdated;
    // What the daemon reports beside its claim is bookkeeping: a failure to record it is logged and
    // never fails the claim, so one bad report cannot stop every run (review API-20).
    const keep = async (what: string, fn: () => Promise<unknown>) => {
      try {
        await fn();
      } catch (e) {
        (opts.onError ?? ((err) => console.error(`[control-rod] claim: could not record ${what}:`, err)))(e);
      }
    };
    if (req.body?.agent_updates !== undefined) await keep("agent updates", () => recordAgentUpdates(db, req.body.agent_updates, req.body.agent_updates_unchecked));
    // Only runtimes the daemon's probe found ready are picked; a runtime reported not ready is
    // left out even if it is also listed. A status that cannot be stored is still read.
    let status = parseRuntimeStatus(req.body?.runtime_status);
    await keep("runtime status", async () => { status = await recordRuntimeStatus(db, req.body?.runtime_status); });
    // Open views learn of a changed report, or of a daemon that came back, from a runtimes frame
    // instead of asking every few seconds; the heartbeat carries when it last claimed.
    noteDaemonClaim({ runtime_status: req.body?.runtime_status, subscription_report: req.body?.subscription_report, usage_limits: req.body?.usage_limits, agent_updates: req.body?.agent_updates, agent_updates_unchecked: req.body?.agent_updates_unchecked, runtimes: req.body?.runtimes });
    if (req.body?.subscription_report !== undefined) await keep("the subscription report", () => recordSubscriptionReport(db, req.body.subscription_report));
    if (req.body?.usage_limits !== undefined) await keep("usage limits", () => recordUsageLimits(db, req.body.usage_limits));
    const notReady = new Set(status.filter((s) => !s.ready).map((s) => s.runtime));
    const artifacts = new Map(status.filter((s) => s.artifact).map((s) => [s.runtime, s.artifact!.digest.value]));
    const runtimes = (Array.isArray(req.body?.runtimes) ? req.body.runtimes : [])
      .map(String)
      // The test-only fake runtime is claimable only where CONTROLROD_ALLOW_FAKE=1 (runtimes.ts).
      .filter((r) => [...withFake(RUNNABLE), ...PRACTICE_RUNTIMES].includes(r) && !notReady.has(r));
    // Lost runs are retired before work is handed out, as before; the read-only check first means a
    // claim with nothing to retire (nearly all of them, every 2 s) costs one statement, not a sweep.
    // A check that found nothing counts as a pass that found nothing: the controller was here, so a
    // later sweep does not mistake the quiet since for the machine sleeping (controllerAbsent), and
    // an earlier outage is over.
    const checkedAt = Date.now();
    if (await sweepNeeded(db).catch(() => true)) await sweepForRead();
    else recordQuietSweep(cfg, checkedAt);
    // The daemon's run ceiling sizes budget reservations; one it did not report is never guessed.
    const ceiling = req.body?.run_ceiling_seconds;
    const reportedModels = new Map(status.filter((s) => s.ready && s.models).map((s) => [s.runtime, s.models!]));
    // An agent update the person asked for goes between runs: a daemon that can run it is handed no
    // new run while it waits or runs, and is told it waits, so it takes it once its runs are done.
    if (req.body?.supports_agent_update === true) {
      const pending = await pendingAgentUpdate(db);
      if (pending === "waiting") return reply.code(204).header("X-Controlrod-Agent-Update", "pending").send();
      if (pending === "running") return reply.code(204).send();
    }
    const job = await claim(
      db, cfg, runtimes, artifacts, Number.isInteger(ceiling) && (ceiling as number) > 0 ? (ceiling as number) : undefined, reportedModels,
      req.body?.supports_checkouts === true, req.body?.supports_reasoning_effort === true,
    );
    if (!job) return reply.code(204).send();
    return job;
  });
  app.post<{ Params: { id: string }; Body: { claim_token?: string; lines?: string[]; label?: string; receipt?: unknown; events?: unknown; events_from?: unknown; egress?: unknown } }>("/runner/runs/:id/log", asDaemon, async (req) => {
    daemon(req);
    const lines = Array.isArray(req.body?.lines) ? req.body.lines.map(String) : [];
    return runLog(db, cfg, req.params.id, req.body?.claim_token, lines, req.body?.label ? String(req.body.label) : undefined, req.body?.receipt, req.body?.events, req.body?.events_from, req.body?.egress);
  });
  app.post("/runner/agent-updates/take", asDaemon, async (req, reply) => {
    daemon(req);
    const task = await takeAgentUpdate(db);
    if (task) notifyRuntimes();
    return task ?? reply.code(204).send();
  });
  app.post<{ Params: { id: string } }>("/runner/agent-updates/:id/result", asDaemon, async (req, reply) => {
    daemon(req);
    await recordAgentUpdateResult(db, req.params.id, req.body);
    notifyRuntimes();
    return reply.code(204).send();
  });
  app.post("/runner/signing-key", async (req) => {
    daemon(req);
    return command(db, "daemon.enroll-first-key", (c) => enrollFirstDaemonKey(c, (req.body ?? {}) as Record<string, unknown>));
  });
  app.post<{ Params: { id: string } }>("/runner/runs/:id/evidence", asDaemon, async (req) => {
    daemon(req);
    return runEvidence(db, cfg, req.params.id, req.body ?? {});
  });
  app.post<{ Params: { id: string } }>("/runner/runs/:id/complete", asDaemon, async (req) => {
    daemon(req);
    return complete(db, cfg, req.params.id, req.body ?? {});
  });

  if (opts.webDir && existsSync(opts.webDir)) {
    if (chat) app.addHook("onRequest", async (req, reply) => {
      if (req.method === "GET" && req.url === "/" && req.headers.accept?.includes("text/html")) {
        return reply.header("cache-control", "no-store").redirect("/?launch=1");
      }
    });
    // The app's pages share paths with the API (/office, /packages/:id). A browser navigation asks
    // for HTML first; it gets the app, and the app's own fetches get JSON.
    // Only opt-in installations need a tile or Chat marker in the document head.
    const sendIndex = tiles.source || chat ? indexSender(join(opts.webDir, "index.html"), tiles.source, !!chat) : undefined;
    app.addHook("onRequest", async (req, reply) => {
      const accept = req.headers.accept ?? "";
      // Output links open the file itself, never the app.
      if (req.method === "GET" && accept.startsWith("text/html") && req.url !== "/health" && !OUTPUT_PATH.test(req.url)) {
        return sendIndex ? sendIndex(reply, req) : reply.type("text/html").sendFile("index.html");
      }
    });
    if (sendIndex) {
      app.addHook("onRequest", async (req, reply) => {
        if (req.method === "GET" && req.url.split("?")[0] === "/index.html") return sendIndex(reply, req);
      });
    }
    app.register(fastifyStatic, { root: opts.webDir, prefix: "/", wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.method === "GET" && req.headers.accept?.includes("text/html")) return sendIndex ? sendIndex(reply, req) : reply.sendFile("index.html");
      return reply.code(404).send({ code: "not-found", message: "Not found" });
    });
  }

  return app;
}
