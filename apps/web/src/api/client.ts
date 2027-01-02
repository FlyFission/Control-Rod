// Typed calls to the control plane. Paths match spec/generated/openapi/openapi.json exactly;
// the API serves this app at the same origin, so every path is relative to it.
import type { RunLogData } from "../lib/livePatch.js";
import type { GithubIssue, GithubRepoList, WhereWorkLands, PutOnGithubRequest, PutOnGithubResult, IssueImport, LocalRepo, PromptRequest, PromptResult, RepoFolder, ProjectRepair, ActionDescriptor, AdminView, RosterView, UsageView, UsageLimitsView, UsageLimitsHistoryView, ProviderPause, ProviderPauseRequest, ProviderUnpauseResponse, ControlRoomSummary, DataLane, InboxView, NormalizedEvent, RuntimePin,
  RequirementsConfirmation,
  PreparationView,
  PreparationContent,
  ResolutionRequest,
  Capture,
  CaptureView,
  CrEvent,
  Decision,
  DecisionRequest,
  Digest,
  Metrics,
  NewCapture,
  OfficeItem,
  OfficeFloor,
  ScramDetail,
  ChainHead, PackageProof, RecordsVerification, WindowExport, ScramPreview, ScramSummary,
  PackageView,
  PersonVerificationEntry,
  Run,
  ActiveRunSummary,
  RunEgressEvent,
  RunOutput,
  RunOutputPreview,
  RuntimeStatus,
  AgentUpdate,
  AgentUpdateRequest,
  SubscriptionView,
  AgentSetupView,
  AgentSetupRequest,
  Session,
  ReplacedCard,
  WorkPackage,
  WorkspaceProject,
  PracticeCard,
  WorkspaceProjectArchive,
  WorkspaceProjectRestored,
  ArchivedProjectEntry,
  WorkspaceProjectArchivePayload,
  WorkspaceProjectCreatePayload,
  WorkspaceProjectUpdatePayload,
  LocalRepoInfo,
  GithubRepoInfo,
  ReposResponse,
  MaterializeStrategy,
  MaterializeRepoRequest,
  MaterializeRepoResult,
  CheckpointRequest,
  CheckpointResult,
  FreezeRequest,
  FreezeResult,
  RemoveWorktreeRequest,
  RemoveWorktreeResult,
  LiveGovernanceMatrix,
  OversightHealth,
  PackageAibomDocument,
} from "./types.js";

export type {
  LocalRepoInfo,
  GithubRepoInfo,
  ReposResponse,
  MaterializeStrategy,
  MaterializeRepoRequest,
  MaterializeRepoResult,
  CheckpointRequest,
  CheckpointResult,
  FreezeRequest,
  FreezeResult,
  RemoveWorktreeRequest,
  RemoveWorktreeResult,
};

/** What a card terminal's status bar shows (services/api/src/terminal-status.ts). */
export interface CardTerminalAction {
  id: string;
  label: string;
  command: string;
  /** The card changed a file that decides what the command runs: it is typed, not run. */
  changed?: { files: string[]; runs?: string };
}
export interface CardTerminalStatus {
  git: { branch: string | null; changed: number; ahead: number; behind: number; upstream: string | null } | null;
  agent: {
    runtime: string;
    /** The model the agent reported (else the one asked for); null when neither is known. Never "default". */
    model: string | null;
    model_source?: "reported" | "log" | "configured" | null;
    role: string;
    status: string;
    /** What the run's agent reported using so far: only given when it can be added up honestly. */
    tokens?: { input: number | null; output: number | null; cached: number | null; cumulative: boolean } | null;
  } | null;
  live: {
    runtime: string;
    model: string | null;
    context_used: number | null;
    context_limit: number | null;
    limits: { name: string; used_percent: number; resets_at: string | null }[];
    updated_at: string;
  } | null;
  run: CardTerminalAction[];
  resume: CardTerminalAction[];
}

/** A card terminal as the server describes it. */
export interface CardTerminalView {
  id: string;
  package_id: string;
  folder: string;
  running: boolean;
  exit_code: number | null;
  /** Its size now (servers before the screen snapshot leave these out). */
  cols?: number;
  rows?: number;
  /** When the shell started (servers before the Terminals page leave it out). */
  started_at?: string;
  /** A card's terminal, or a repository's shell with no card (servers before repository shells leave it out). */
  kind?: "card" | "repo";
}

/** One of the person's terminals, with its card's title, for the Terminals page. */
export interface TerminalListItem extends CardTerminalView {
  title: string;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    /** The one fact that would change the answer, when the server says. */
    readonly change?: string,
    /** The rest of the refusal's body, for a refusal that carries facts (the prompt's 409). */
    readonly detail?: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** A refusal in words for people: what happened, then what would change it. */
/** What a browser's fetch throws when the request never got an answer (Chromium, Firefox, WebKit). */
const NETWORK_FAILURE = /^(Failed to fetch|NetworkError when attempting to fetch resource\.?|Load failed|The network connection was lost\.?)$/;

export function explain(e: unknown, fallback: string): string {
  if (e instanceof ApiError) return e.change ? `${e.message}. ${e.change}`.replace(/\.\. /, ". ") : e.message;
  if (e instanceof TypeError && NETWORK_FAILURE.test(e.message)) {
    return "Could not reach Control Rod. Check your connection and try again.";
  }
  return e instanceof Error ? e.message : fallback;
}

function url(path: string): string {
  return new URL(path, window.location.origin).toString();
}

export async function call<T>(method: string, path: string, body?: unknown, headers: Record<string,string> = {}): Promise<T> {
  return (await send<T>(method, path, body, headers)).data;
}

/** Like `call`, and also returns the response's ETag. */
async function callTagged<T>(method: string, path: string, body?: unknown, headers: Record<string,string> = {}): Promise<{ data: T; etag: string | null }> {
  return send<T>(method, path, body, headers);
}

let onUnauthorized: (() => void) | undefined;

export function setUnauthorizedHandler(fn?: () => void): void {
  onUnauthorized = fn;
}

/** Keep session invalidation identical for buffered JSON and streaming responses. */
export async function openResponse(path: string, init: RequestInit): Promise<Response> {
  const res = await fetch(url(path), { credentials: "same-origin", ...init });
  if (res.status === 401 && !path.startsWith("/auth/")) {
    forgetRunLogs();
    onUnauthorized?.();
  }
  return res;
}

async function send<T>(method: string, path: string, body?: unknown, headers: Record<string,string> = {}, extra: RequestInit = {}): Promise<{ data: T; etag: string | null; notModified?: true; logTotal?: number }> {
  const init: RequestInit = { method, credentials: "same-origin", headers: { ...headers }, ...extra };
  if (body !== undefined) {
    init.headers = { ...headers, "content-type": "application/json" };
    init.body = JSON.stringify(body);
  }
  const res = await openResponse(path, init);
  if (res.status === 304) return { data: undefined as T, etag: res.headers.get("etag"), notModified: true };
  if (res.status === 204) return { data: undefined as T, etag: res.headers.get("etag") };
  const text = await res.text();
  let data: unknown;
  if (text.length > 0) {
    try {
      data = JSON.parse(text);
    } catch {
      if (!res.ok) {
        throw new ApiError(res.status, "error", `Request failed (${res.status})`);
      }
      throw new ApiError(res.status, "invalid_response", "Invalid JSON response from server");
    }
  }
  if (!res.ok) {
    const err = (data ?? {}) as { code?: string; message?: string; change?: string };
    throw new ApiError(res.status, err.code ?? "error", err.message ?? `Request failed (${res.status})`, err.change, data !== null && typeof data === "object" ? (data as Record<string, unknown>) : undefined);
  }
  const logTotal = Number(res.headers.get(RUN_LOG_TOTAL_HEADER) ?? Number.NaN);
  return { data: data as T, etag: res.headers.get("etag"), ...(Number.isSafeInteger(logTotal) ? { logTotal } : {}) };
}

/** The run log read's line cursor (services/api/src/live-frames.ts): where the stream's run-log frames continue from. */
const RUN_LOG_TOTAL_HEADER = "x-controlrod-log-total";

const enc = encodeURIComponent;


/**
 * The last log of a few runs, in memory only. The API sends the log as `private, no-store`, because
 * a run's log can hold secrets from a repository and must not reach the browser's disk cache; so the
 * browser cannot revalidate it. This does it by hand: the tag and the parsed body of the last answer
 * are kept here, If-None-Match is sent, and a 304 returns the very object returned before, so nothing
 * downstream sees a change or parses again.
 */
const LOG_MEMO_MAX = 6;
const logMemo = new Map<string, { etag: string; data: RunLogData }>();

/** Forget every remembered log (sign-out, or a refusal that says the session ended). */
export function forgetRunLogs(): void {
  logMemo.clear();
}

async function runLogRevalidated(id: string, runId: string): Promise<RunLogData> {
  const path = `/packages/${enc(id)}/runs/${enc(runId)}/log`;
  const key = `${id}\u0000${runId}`;
  const held = logMemo.get(key);
  // cache: "no-store" keeps the browser's HTTP cache out of it, so the header below is the only validator.
  const res = await send<{ lines: string[] }>("GET", path, undefined, held ? { "if-none-match": held.etag } : {}, { cache: "no-store" });
  if (res.notModified) {
    if (held) {
      // Most recently used last, so the oldest is the one dropped.
      logMemo.delete(key);
      logMemo.set(key, held);
      return held.data;
    }
    // A 304 for a request that sent no tag should not happen; ask again, plainly.
    const again = await send<{ lines: string[] }>("GET", path, undefined, {}, { cache: "no-store" });
    if (again.notModified) throw new ApiError(304, "invalid_response", "The server answered Not Modified to a request with no tag");
    return remember(key, again);
  }
  return remember(key, res);
}

function remember(key: string, res: { data: { lines: string[] }; etag: string | null; logTotal?: number }): RunLogData {
  logMemo.delete(key);
  // The line cursor rides beside the lines, so a live view can append the stream's frames to them.
  const data: RunLogData = res.logTotal !== undefined ? { ...res.data, total: res.logTotal } : res.data;
  if (res.etag) {
    logMemo.set(key, { etag: res.etag, data });
    while (logMemo.size > LOG_MEMO_MAX) logMemo.delete(logMemo.keys().next().value!);
  }
  return data;
}

type UpdateNoticeStatus = { running_commit: string; checked_at?: string; checkout_commit?: string; latest_commit?: string; behind?: number; error?: string };

export const api = {
  session: () => call<Session>("GET", "/auth/session"),
  registerOptions: (name: string, setupCode?: string) =>
    call<{ options: Record<string, unknown> }>("POST", "/auth/register/options", { name, ...(setupCode ? { setup_code: setupCode } : {}) }),
  /** First run while passkeys are off: the first person is set up with a name and the setup code, and signed in. */
  setUpOwner: (name: string, setupCode?: string) =>
    call<Session>("POST", "/auth/setup", { name, ...(setupCode ? { setup_code: setupCode } : {}) }),
  registerVerify: (body: unknown) => call<Session>("POST", "/auth/register/verify", body),
  /** Registration options for an invited Member, from the invitation an administrator gave them. */
  registerInvitedOptions: (invitation: string) =>
    call<{ options: Record<string, unknown> }>("POST", "/auth/register/options", { invitation }),
  /** An administrative command that needs no signature (a proposal or a preference). */
  adminUnsigned: <T = Record<string, unknown>>(name: string, payload: Record<string, unknown>) =>
    call<T>("POST", `/admin/commands/${enc(name)}`, { payload }),
  /** A signature `controlrod sign` made with a security key for this prompt, once; undefined while there is none. */
  terminalSignature: (challenge: string) =>
    call<{ assertion: Record<string, unknown> } | undefined>("GET", `/auth/terminal-signatures/${enc(challenge)}`),
  loginOptions: () => call<{ options: Record<string, unknown> }>("POST", "/auth/login/options"),
  loginVerify: (body: unknown) => call<Session>("POST", "/auth/login/verify", body),
  logout: () => call<Session>("POST", "/auth/logout").finally(forgetRunLogs),
  /** Ends every session of this person, on every browser. */
  logoutAll: () => call<Session>("POST", "/auth/logout-all").finally(forgetRunLogs),
  /** Turns a one-time code from `controlrod open` into a session. */
  signInLink: (code: string) => call<Session>("POST", "/auth/sign-in-link", { code }),

  captures: () => call<CaptureView[]>("GET", "/captures"),
  capture: (body: NewCapture) => call<Capture>("POST", "/captures", body),
  /** Classifies a capture's data lane; until then no AI runtime sees it. */
  /** A repository's open issues, for the issue picker. Read only when the person opens it. */
  githubIssues: (repo: string) => call<GithubIssue[]>("GET", `/captures/github-issues?repo=${enc(repo)}`),
  /** One issue in as an unclassified card bound to a prepared worktree; it waits for Start. */
  fromIssue: (body: IssueImport) => call<{ capture_id: string }>("POST", "/captures/from-issue", body),
  classifyCapture: (id: string, lane: DataLane) => call<Capture>("POST", `/captures/${enc(id)}/classify`, { lane }),
  /** Dismisses a pending capture from the board (audited). */
  dismissCapture: (id: string) => call<Capture>("POST", `/captures/${enc(id)}/dismiss`),
  /** A new practice card on the practice project, with the bundled sample attached. */
  practiceCard: () => call<PracticeCard>("POST", "/practice/cards"),
  /** Closes a package from the board (audited, preserves audit record). */

  refreshPreparationBasis: (id:string,etag:string) => call<PreparationView>("POST",`/packages/${enc(id)}/preparation/basis/refresh`,undefined,{"if-match":etag}),
  preparationConfirmationOptions: (id:string,expected:Digest) => call<{requirements_digest:Digest;options:Record<string,unknown>}>("POST",`/packages/${enc(id)}/preparation/confirm/options`,{expected_requirements_digest:expected}),
  confirmPreparation: (id:string,assertion:Record<string,unknown>) => call<RequirementsConfirmation>("POST",`/packages/${enc(id)}/preparation/confirm`,{assertion}),
  preparation: (id: string) =>
    call<PreparationView>("GET", `/packages/${enc(id)}/preparation`),
  enrollPreparation: (id: string, revision: number, key: string) =>
    call<PreparationView>("POST", `/packages/${enc(id)}/preparation`, {
      package_revision: revision,
      idempotency_key: key,
    }),
  savePreparation: (id: string, etag: string, content: PreparationContent) =>
    call<PreparationView>("PUT", `/packages/${enc(id)}/preparation`, content, {
      "if-match": etag,
    }),
  resolvePreparation: (
    id: string,
    etag: string,
    resolution: ResolutionRequest,
  ) =>
    call<PreparationView>(
      "POST",
      `/packages/${enc(id)}/preparation/resolutions`,
      resolution,
      { "if-match": etag },
    ),
  preparationHistory: (id: string, before?: number) =>
    call<{ revisions: PreparationView[]; next_before?: number }>(
      "GET",
      `/packages/${enc(id)}/preparation/history${before === undefined ? "" : `?before=${before}`}`,
    ),
  packages: () => call<WorkPackage[]>("GET", "/packages"),
  replacedCards: () => call<ReplacedCard[]>("GET", "/packages/replaced"),
  packageView: (id: string) => call<PackageView>("GET", `/packages/${enc(id)}`),
  /** Saves a draft the caller loaded with `etag`; a stale tag is refused so no edit is lost. */
  updatePackage: (pkg: WorkPackage, etag: string) => callTagged<WorkPackage>("PUT", `/packages/${enc(pkg.id)}`, pkg, { "if-match": etag }),
  activeRuns: () => call<ActiveRunSummary[]>("GET", "/runs/active"),
  exactRun: (id: string, runId: string) => call<Run>("GET", `/packages/${enc(id)}/runs/${enc(runId)}`),
  runEgress: (id: string, runId: string) =>
    call<{ recorded: boolean; egress?: RunEgressEvent }>("GET", `/packages/${enc(id)}/runs/${enc(runId)}/egress`),
  runOutputs: (id: string, runId: string, after = "") => call<RunOutput[]>("GET", `/packages/${enc(id)}/runs/${enc(runId)}/outputs${after ? `?after=${enc(after)}` : ""}`),
  runOutputPreview: (id: string, runId: string, path: string) =>
    call<RunOutputPreview>("GET", `/packages/${enc(id)}/runs/${enc(runId)}/outputs/preview?path=${enc(path)}`),
  transcriptWindow: (id: string, runId: string, page: { recent: true } | { before: number } | { after: number }, limit: number) => {
    const search = new URLSearchParams(Object.entries({ ...page, limit }).map(([name, value]) => [name, String(value)]));
    return call<{ events: { seq: number; event: NormalizedEvent }[] }>("GET", `/packages/${enc(id)}/runs/${enc(runId)}/events?${search}`);
  },
  runEvents: (id: string, runId: string, after = 0) =>
    call<{ events: { seq: number; event: NormalizedEvent }[] }>("GET", `/packages/${enc(id)}/runs/${enc(runId)}/events${after > 0 ? `?after=${after}` : ""}`),
  /** One text file in the card's folder, for a file:line link in its run log (not in spec/, like the terminal routes). */
  folderFile: (id: string, path: string) =>
    call<{ path: string; content: string; size: number; truncated: boolean }>("GET", `/packages/${enc(id)}/folder-file?path=${encodeURIComponent(path)}`),
  folderDiff: (id: string, full = false) =>
    call<{ run_id: string; base: string; files: { path: string; added: number | null; removed: number | null }[]; added: number; removed: number; text?: string; cut?: boolean }>(
      "GET", `/packages/${enc(id)}/folder-diff${full ? "?full=1" : ""}`),
  runLog: (id: string, runId: string) =>
    runLogRevalidated(id, runId),
  stopRun: (id: string, runId: string) => call<Run>("POST", `/packages/${enc(id)}/runs/${enc(runId)}/stop`),
  followUp: (id: string, runId: string, text: string) =>
    call<{ run: Run; restarts: boolean }>("POST", `/packages/${enc(id)}/runs/${enc(runId)}/follow-up`, { text }),
  overrideOptions: (id: string, runId: string, reason: string) =>
    call<{ subject_digest: Digest; options: Record<string, unknown> }>(
      "POST",
      `/packages/${enc(id)}/runs/${enc(runId)}/override-independence/options`,
      { reason },
    ),
  overrideIndependence: (id: string, runId: string, body: { reason: string; assertion: Record<string, unknown> }) =>
    call<Run>("POST", `/packages/${enc(id)}/runs/${enc(runId)}/override-independence`, body),
  reconcileOptions: (id: string, runId: string, reason: string) =>
    call<{ subject_digest: Digest; options: Record<string, unknown> }>("POST", `/packages/${enc(id)}/runs/${enc(runId)}/reconcile/options`, { reason }),
  reconcileRun: (id: string, runId: string, body: { reason: string; assertion?: Record<string, unknown> }) =>
    call<Run>("POST", `/packages/${enc(id)}/runs/${enc(runId)}/reconcile`, body),
  /** Starts a follow-up card that fixes an accepted card's failing pull request checks on that pull request's branch. */
  fixChecks: (id: string) => call<{ card_id: string }>("POST", `/packages/${enc(id)}/fix-checks`),
  /** Starts a follow-up card that answers the review comments on an accepted card's pull request. */
  /** Removes a finished card's worktree folder after saving its files as a checkpoint. */
  undoLanding: (id: string) => call<{ undone: boolean; commit: string }>("POST", `/packages/${enc(id)}/undo-landing`),
  removeFolder: (id: string) => call<{ removed: string; saved?: string }>("POST", `/packages/${enc(id)}/remove-folder`),
  fixReview: (id: string) => call<{ card_id: string }>("POST", `/packages/${enc(id)}/fix-review`),
  /** Starts a card that makes a conflicting pull request's change again on the latest code. */
  redo: (id: string) => call<{ card_id: string }>("POST", `/packages/${enc(id)}/redo`),
  requeueRun: (id: string, runId: string) => call<Run>("POST", `/packages/${enc(id)}/runs/${enc(runId)}/requeue`),
  /** Answers the question an author run stopped on; the next author run starts with the answer. */
  answerQuestion: (id: string, runId: string, answer: { choice?: number; text?: string }) =>
    call<{ answered: boolean; run: Run }>("POST", `/packages/${enc(id)}/runs/${enc(runId)}/answer`, answer),
  verificationEvidenceUrl: (id:string,runId:string,name:string) => url(`/packages/${enc(id)}/verification-evidence/${enc(runId)}/${name.split("/").map(enc).join("/")}`),
  outputUrl: (id: string, path: string) => url(`/packages/${enc(id)}/outputs/${path.split("/").map(enc).join("/")}`),
  decisionOptions: (id: string, req: DecisionRequest) =>
    call<{ subject_digest: Digest; options: Record<string, unknown> }>(
      "POST",
      `/packages/${enc(id)}/decisions/options`,
      req,
    ),
  decide: (id: string, body: DecisionRequest & ({ assertion: Record<string, unknown> } | { expected_subject_digest: Digest })) =>
    call<Decision>("POST", `/packages/${enc(id)}/decisions`, body),

  office: () => call<OfficeItem[]>("GET", "/office"),
  officeFigures: (presenting: boolean) => call<OfficeFloor>("GET", presenting ? "/office/figures?presenting=true" : "/office/figures"),
  inbox: (since?: number) => call<InboxView>("GET", since === undefined ? "/inbox" : `/inbox?since=${since}`),
  runtimes: () =>
    call<{ reported_at?: string; runtimes: RuntimeStatus[]; pins: RuntimePin[]; agent_updates?: AgentUpdate[]; agent_update_request?: AgentUpdateRequest }>("GET", "/runtimes"),
  /** Update agents now: names agents only; the daemon picks each command and runs it between runs. */
  requestAgentUpdate: (agents: string[]) => call<AgentUpdateRequest>("POST", "/runtimes/agent-updates", { agents }),
  cancelAgentUpdate: (id: string) => call<void>("DELETE", `/runtimes/agent-updates/${enc(id)}`),
  updateNotice: () => call<UpdateNoticeStatus | null>("GET", "/update-notice"),
  checkUpdateNotice: () => call<UpdateNoticeStatus | null>("POST", "/update-notice/check"),
  subscriptions: () => call<SubscriptionView>("GET", "/subscriptions"),
  setup: () => call<AgentSetupView>("GET", "/setup"),
  recordSetup: (body: AgentSetupRequest) => call<AgentSetupView>("PUT", "/setup", body),
  recordSeat: (runtime: string, seated: boolean) => call<AgentSetupView>("PUT", `/setup/seats/${enc(runtime)}`, { seated }),
  admin: () => call<AdminView>("GET", "/admin"),
  workspaceProjects: () => call<WorkspaceProject[]>("GET", "/workspace/projects"),
  /** Git repositories under the Repo folders, most recently used first. */
  localRepos: () => call<LocalRepo[]>("GET", "/repos/local"),
  githubRepos: () => call<GithubRepoList>("GET", "/repos/github"),
  cloneRepo: (github: string) => call<LocalRepo>("POST", "/repos/clone", { github }),
  whereWorkLands: (projectId: string) => call<WhereWorkLands>("GET", `/workspace/projects/${enc(projectId)}/where-work-lands`),
  putOnGithub: (projectId: string, body: PutOnGithubRequest) => call<PutOnGithubResult>("POST", `/workspace/projects/${enc(projectId)}/put-on-github`, body),
  /** One task in one repository. A repo with no project answers 409 project-needs-passkey (see ApiError.detail). */
  prompt: (body: PromptRequest) => call<PromptResult>("POST", "/prompt", body),
  repoFolders: () => call<RepoFolder[]>("GET", "/repo-folders"),
  projectRepairs: () => call<ProjectRepair[]>("GET", "/workspace/projects/repairs"),
  /** A press. The server refuses a press that carries a signing preset; that takes an assertion. */
  createWorkspaceProject: (payload: WorkspaceProjectCreatePayload, assertion?: Record<string, unknown>) =>
    call<WorkspaceProject>("POST", "/workspace/projects", assertion ? { payload, assertion } : { payload }),
  /** A press. The server refuses a press that would set a signing policy. */
  updateWorkspaceProject: (payload: WorkspaceProjectUpdatePayload, assertion?: Record<string, unknown>) =>
    call<WorkspaceProject>("PATCH", `/workspace/projects/${enc(payload.project_id)}`, assertion ? { payload, assertion } : { payload }),
  archiveWorkspaceProject: (payload: WorkspaceProjectArchivePayload, assertion?: Record<string, unknown>) =>
    call<WorkspaceProjectArchive>("POST", `/workspace/projects/${enc(payload.project_id)}/archive`, assertion ? { payload, assertion } : { payload }),
  /** Archived projects, newest first, so archive is never a dead end. */
  archivedWorkspaceProjects: () => call<ArchivedProjectEntry[]>("GET", "/workspace/projects/archived"),
  /** A press, like archive: the project comes back with its settings and cards. */
  restoreWorkspaceProject: (projectId: string) =>
    call<WorkspaceProjectRestored>("POST", `/workspace/projects/${enc(projectId)}/restore`, { payload: { project_id: projectId } }),
  roster: () => call<RosterView>("GET", "/roster"),
  usage: () => call<UsageView>("GET", "/usage"),
  usageLimits: () => call<UsageLimitsView>("GET", "/usage/limits"),
  usageLimitsHistory: (params?: { provider?: string; window?: string; hours?: number }) => {
    const search = new URLSearchParams();
    if (params?.provider) search.set("provider", params.provider);
    if (params?.window) search.set("window", params.window);
    if (params?.hours !== undefined) search.set("hours", String(params.hours));
    const q = search.toString();
    return call<UsageLimitsHistoryView>("GET", q ? `/usage/limits/history?${q}` : "/usage/limits/history");
  },
  pauseUsageProvider: (id: string, body: ProviderPauseRequest = {}) =>
    call<ProviderPause>("POST", `/usage/limits/providers/${enc(id)}/pause`, body),
  unpauseUsageProvider: (id: string) =>
    call<ProviderUnpauseResponse>("DELETE", `/usage/limits/providers/${enc(id)}/pause`),
  controlRoomSummary: () => call<ControlRoomSummary>("GET", "/control-room/summary"),
  adminCommandOptions: (name: string, payload: Record<string, unknown>) =>
    call<{ subject_digest: Digest; options: Record<string, unknown> }>("POST", `/admin/commands/${enc(name)}/options`, { payload }),
  adminCommand: <T = Record<string, unknown>>(name: string, payload: Record<string, unknown>, assertion: Record<string, unknown>) =>
    call<T>("POST", `/admin/commands/${enc(name)}`, { payload, assertion }),
  /** An administrative command taken with a press, no passkey (SCRAM pull, Repo folders, project settings). */
  adminPress: <T = Record<string, unknown>>(name: string, payload: Record<string, unknown>) =>
    call<T>("POST", `/admin/commands/${enc(name)}`, { payload }),
  scrams: (presenting = false) => call<{ scrams: ScramSummary[]; presenting?: boolean }>("GET", presenting ? "/scrams?presenting=true" : "/scrams"),
  scramPreview: (scope: "organization" | "project", projectId?: string, presenting = false) =>
    call<ScramPreview>("GET", `/scrams/preview?scope=${enc(scope)}${projectId ? `&project_id=${enc(projectId)}` : ""}${presenting ? "&presenting=true" : ""}`),
  scram: (id: string) => call<ScramDetail>("GET", `/scrams/${enc(id)}`),
  packageActions: (id: string) => call<ActionDescriptor[]>("GET", `/packages/${enc(id)}/actions`),
  metrics: () => call<Metrics>("GET", "/metrics"),
  /** One page of the chain, newest first: up to 500 entries below `before` (0 reads the newest page). */
  eventsBefore: (before = 0) => call<CrEvent[]>("GET", `/events?before=${before}`),
  /** Up to 500 entries after a sequence, oldest first. */
  eventsAfter: (after: number) => call<CrEvent[]>("GET", `/events?after=${after}`),
  verifyRecords: () => call<RecordsVerification>("GET", "/records/verify"),
  recordsHead: () => call<{ head: ChainHead | null }>("GET", "/records/head"),
  personVerifications: (id: string) => call<PersonVerificationEntry[]>("GET", `/packages/${enc(id)}/person-verifications`),
  packageProof: (id: string) => call<PackageProof>("GET", `/packages/${enc(id)}/proof`),
  packageAibom: (packageId: string) => call<PackageAibomDocument>("GET", `/packages/${enc(packageId)}/aibom`),
  governanceMatrix: () => call<LiveGovernanceMatrix>("GET", "/governance/matrix"),
  governanceOversight: () => call<OversightHealth>("GET", "/governance/oversight"),
  recordsExport: (from: string, to: string) => call<WindowExport>("GET", `/records/export?from=${enc(from)}&to=${enc(to)}`),
  repos: (workspaceRoot?: string) =>
    call<ReposResponse>(
      "GET",
      workspaceRoot ? `/repos?workspace_root=${encodeURIComponent(workspaceRoot)}` : "/repos",
    ),
  materializeRepo: (body: MaterializeRepoRequest) =>
    call<MaterializeRepoResult>("POST", "/repos/materialize", body),
  checkpointRepo: (body: CheckpointRequest) =>
    call<CheckpointResult>("POST", "/repos/checkpoint", body),
  freezeRepo: (body: FreezeRequest) =>
    call<FreezeResult>("POST", "/repos/freeze", body),
  removeRepo: (body: RemoveWorktreeRequest) =>
    call<RemoveWorktreeResult>("POST", "/repos/remove", body),
  /** The event stream; `after` resumes after that event id (the server replays what was missed). */
  /** The card terminal (a live shell in the card's own folder): opens it, or returns the one already running. */
  /** Whether the card has a folder a terminal can open in, and the person's terminal there. */
  terminalFor: (packageId: string) => call<{ folder: string | null; terminal: CardTerminalView | null; reason?: string }>("GET", `/packages/${enc(packageId)}/terminal`),
  openTerminal: (packageId: string, size: { cols?: number; rows?: number; prompt?: "on" | "off"; hidden?: "open" }) => call<CardTerminalView>("POST", `/packages/${enc(packageId)}/terminal`, size),
  terminals: () => call<TerminalListItem[]>("GET", "/terminals"),
  openRepoTerminal: (path: string, size: { cols?: number; rows?: number; prompt?: "on" | "off" }) => call<CardTerminalView>("POST", "/repos/terminal", { path, ...size }),
  closeTerminal: (id: string) => call<void>("DELETE", `/terminals/${enc(id)}`),
  terminalStatus: (id: string) => call<CardTerminalStatus>("GET", `/terminals/${enc(id)}/status`),
  streamUrl: (after?: string) => url(after ? `/events/stream?after=${encodeURIComponent(after)}` : "/events/stream"),
};

export type Api = typeof api;
