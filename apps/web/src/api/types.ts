// Friendly names for the generated contract types. The source is spec/; never edit schema.d.ts.
import type { components } from "./schema.js";

type S = components["schemas"];

export type Session = S["Auth.Session"];
export type Capture = S["ControlRod.Records.Capture"];
export type NewCapture = S["Captures.NewCapture"];
export type CaptureView = S["Captures.CaptureView"];
export type GithubIssue = S["GithubIssue"];
export type IssueImport = S["IssueImport"];
export type WorkPackage = S["ControlRod.Records.WorkPackage"];
export type PackageStatus = S["ControlRod.Records.PackageStatus"];
export type PackageView = S["PackageView"];
/** A recorded person verification with the package revision it verified. */
export type PersonVerificationEntry = S["PersonVerificationEntry"];
export type Run = S["ControlRod.Records.Run"];
/** The project's tests as the daemon ran them after an author run (change record machine-gate). */
export type TestRun = S["ControlRod.Records.TestRun"];
export type ActiveRunSummary = S["ActiveRunSummary"];
export type RunOutput = S["RunOutput"];
/** What the agent of an author or checker run connected to, as its daemon's filter saw it. */
export type RunEgressEvent = S["ControlRod.Records.RunEgressEvent"];
export type RunOutputPreview = S["RunOutputPreview"];
export type Artifact = S["ControlRod.Records.Artifact"];
export type Digest = S["ControlRod.Records.Digest"];
export type DataLane = S["ControlRod.Records.DataLane"];
export type Decision = S["ControlRod.Records.Decision"];
export type DecisionKind = S["ControlRod.Records.DecisionKind"];
export type DecisionRequest = S["Packages.DecisionRequest"];
export type VerificationRecord = S["ControlRod.Records.VerificationRecord"];
export type Finding = S["ControlRod.Records.Finding"];
export type ScopeDrift = S["ControlRod.Records.ScopeDrift"];
export type OfficeItem = S["OfficeItem"];
export type ReplacedCard = S["Packages.ReplacedCard"];
export type AgentQuestion = S["AgentQuestion"];
export type AgentFigure = S["AgentFigure"];
export type ScramEvent = S["ControlRod.Records.ScramEvent"];
export type QuarantineReview = S["ControlRod.Records.QuarantineReview"];
export type ScramRestart = S["ControlRod.Records.ScramRestart"];
export type ScramQuarantineBatch = S["ScramQuarantineBatch"];
export type SealCheck = S["SealCheck"];
export type BudgetStatus = S["BudgetStatus"];
/** Usage (plan task 5.2). */
export interface UsageView {
  budgets: BudgetStatus[];
  records: { id: string; run_id: string; source: "measured" | "reported"; wall_time?: { value: string; unit: string }; input_tokens?: { value: string }; output_tokens?: { value: string };
    recorded_at: string; package_id: string; role: string; runtime: string | null; baseline: string | null }[];
  telemetry: { runtime: string; runs: number; reported: number }[];
  /** From the approved policy's budget_near_percent; null when unset. */
  near_share: number | null;
}
/** The record verified (plan task 5.3). */
export interface RecordsVerification {
  chain: { ok: boolean; count: number; broken_at?: number };
  seals: SealCheck[];
  last_sealed_seq: number;
  unsealed: number;
  witnessed: false;
  statement: "Local chain, not witnessed";
}
export interface ChainHead {
  head_seq: number;
  head_digest: Digest;
  at: string;
}
/** A package's inclusion proof, with the control plane's checks of the bundle and of the whole chain. */
export interface PackageProof {
  ok: boolean;
  chain: { ok: boolean; count: number; broken_at?: number };
  check: { ok: boolean; authenticated: boolean; events: number[]; problem?: string };
  bundle: { package_id: string; segment: unknown[]; seal: { id: string; payload: { head_seq: number; purpose: string } } | null; seal_evidence?: unknown; statement: string };
}
/** An audit export of a time window, with the control plane's checks of the bundle and of the whole chain. */
export interface WindowExport {
  ok: boolean;
  chain: { ok: boolean; count: number; broken_at?: number };
  check: { ok: boolean; authenticated: boolean; events: number[]; problem?: string };
  bundle: { window: { from: string; to: string }; segment: unknown[]; seal: { id: string; payload: { head_seq: number; purpose: string } } | null; seal_evidence?: unknown; statement: string };
}
/** When a SCRAM was pulled and, once every run it reached has stopped, how long that took. */
export interface ScramTiming {
  pulled_at?: string;
  stopped?: { ms_to_stop: number; runs: number; at: string };
}
export type ScramPresented = S["ScramPresented"];
export interface ScramSummary extends ScramTiming {
  /** Presenting, only that it holds and over what (ScramPresented): never its reason or runs. */
  scram: ScramEvent | ScramPresented;
  run_count: number;
}
/** What pulling SCRAM with a scope would stop now, by the pull's own selection. */
export interface ScramPreview {
  scope: "organization" | "project";
  project_id?: string;
  running_count: number;
  queued_count: number;
  /** Left out when presenting, where they would name restricted work. */
  running?: string[];
  queued?: string[];
  presenting?: boolean;
  counted_at: string;
}
export interface ScramDetail extends ScramTiming {
  scram: ScramEvent;
  runs: {
    run_id: string;
    role: Run["role"];
    subject: "package" | "capture";
    subject_id: string;
    discipline?: string;
    status: Run["status"];
    outcome_unknown: boolean;
    batches: ScramQuarantineBatch[];
    reviews: QuarantineReview[];
  }[];
  restarts: ScramRestart[];
  packages: { id: string; title: string; discipline?: string; lifted: boolean }[];
}
export interface OfficeFloor {
  figures: AgentFigure[];
  needs_me: number;
  inbox_items: number;
  hidden: number;
  /** The work lanes of each project with work on the floor, so the Plant names its bays by the project. */
  lane_sets?: { project_id: string; work_lanes: WorkLaneSet }[];
  generated_at: string;
}
export type CrEvent = S["ControlRod.Records.Event"];
export type Metrics = S["Metrics"];
/** Agent subscription limit readings (control room). */
export type UsageWindow = S["UsageWindow"];
export type UsageProviderId =
  | "claude"
  | "codex"
  | "gemini"
  | "agy"
  | "cursor"
  | "copilot"
  | "opencode"
  | "opencode-go"
  | "grok"
  | "amp"
  | "kiro"
  | "factory"
  | "windsurf"
  | "kilo"
  | "warp"
  | "mistral"
  | "zed"
  | "devin"
  | "openrouter"
  | "vertexai"
  | "bedrock"
  | "deepseek"
  | "qwen"
  | "kimi"
  | "ollama"
  | "perplexity";
export type UsageProvider = Omit<S["UsageProvider"], "id"> & { id: UsageProviderId };
export type UsageCostSummary = S["UsageCostSummary"];
export type LocalInferenceNode = S["LocalInferenceNode"];
export type LocalInferenceReport = S["LocalInferenceReport"];
export type ProviderPause = S["ProviderPause"];
export type ProviderPauseRequest = S["ProviderPauseRequest"];
export type ProviderUnpauseResponse = S["ProviderUnpauseResponse"];
export type UsageLimitSnapshotPoint = S["UsageLimitSnapshotPoint"];
export interface UsageLimitsHistoryView {
  points: UsageLimitSnapshotPoint[];
}
export type ControlRoomSummary = Omit<S["ControlRoomSummary"], "providers"> & {
  providers: UsageProvider[];
};
export type UsageLimitsView = Omit<S["UsageLimitsView"], "providers"> & {
  providers: UsageProvider[];
};
export type ApiErrorBody = S["ApiError"];
export type RuntimeStatus = S["Runner.RuntimeStatus"];
export type AgentUpdate = S["Runner.AgentUpdate"];
export type AgentUpdateRequest = S["AgentUpdateRequest"];
export type WorkspaceProject = S["WorkspaceProjects.WorkspaceProject"];
export type RepoFolder = S["RepoFolder"];
export type LocalRepo = S["LocalRepo"];
export type GithubRepoList = S["GithubRepoList"];
export type WhereWorkLands = S["WorkspaceProjects.WhereWorkLands"];
export type PutOnGithubRequest = S["WorkspaceProjects.PutOnGithubRequest"];
export type PutOnGithubResult = S["WorkspaceProjects.PutOnGithubResult"];
export type PromptRequest = S["PromptRequest"];
export type PromptResult = S["PromptResult"];
export type ProjectRepair = S["WorkspaceProjects.ProjectRepair"];
export type PracticeCard = S["Practice.PracticeCard"];
export type WorkLaneSet = S["ControlRod.Records.WorkLaneSet"];
export type WorkLane = S["ControlRod.Records.WorkLane"];
export type WorkLaneChoice = S["ControlRod.Records.WorkLaneChoice"];
export type WorkspaceProjectCreatePayload = S["WorkspaceProjects.CreateProjectPayload"];
export type WorkspaceProjectUpdatePayload = S["WorkspaceProjects.UpdateProjectPayload"];
export type WorkspaceProjectArchivePayload = S["WorkspaceProjects.ArchiveProjectPayload"];
export type WorkspaceProjectArchive = S["WorkspaceProjects.ArchivedProject"];
export type WorkspaceProjectRestored = S["WorkspaceProjects.RestoredProject"];
export type ArchivedProjectEntry = S["WorkspaceProjects.ArchivedProjectEntry"];
export type SubscriptionView = S["SubscriptionView"];
export type AgentSetupView = S["AgentSetupView"];
export type AgentSetupRequest = S["AgentSetupRequest"];
export type CheckIn = S["CheckIn"];
export type Writing = S["Writing"];
export type PreparationView = S["ControlRod.Preparation.PreparationView"];
export type PreparationContent = S["ControlRod.Preparation.PreparationContent"];
export type ResolutionRequest = S["ControlRod.Preparation.ResolutionRequest"];

export type RequirementsConfirmation = S["ControlRod.Preparation.RequirementsConfirmation"];
export type CriterionResultSet = S["ControlRod.Preparation.CriterionResultSet"];

export type ActionDescriptor = S["ActionDescriptor"];
export type RuntimePin = S["ControlRod.Records.RuntimePin"];
export type RosterRole = S["RosterRole"];
/** The Roster (plan task 5.1). */
export interface RosterView {
  roles: RosterRole[];
  baselines: { id: string; roles: string[]; runs: number; last_run_at: string; statuses: Record<string, number> }[];
  baselines_recorded: false;
  versions: { runtime: string; version: string; digest: Digest; last_passed_at: string; pinned_for: string[] }[];
  sandbox: { policies: Record<string, unknown>[]; launched: { runtime: string; sandbox: string; run_id: string; at: string }[] };
}
export type AdminCommandInfo = S["AdminCommandInfo"];
/** GET /admin: who is here, what is in force, and every administrative command with the viewer's standing. */
export interface AdminView {
  me: S["Caller"];
  bootstrap: boolean;
  qualification: S["ControlRod.Records.SignerQualification"] | null;
  members: S["ControlRod.Records.Member"][];
  projects: S["ControlRod.Records.Project"][];
  policy: S["ControlRod.Records.PolicySet"] | null;
  /** The owner's signed default for what needs a passkey; null until signed. */
  default_signing_policy?: { preset: "light" | "balanced" | "everything" | "custom"; steps: SigningSteps; version: number; signed_by: string; signed_at: string } | null;
  /** The hardware attestation formats signing accepts now, defaults included while no policy is approved. */
  hardware_formats_in_force: string[];
  commands: AdminCommandInfo[];
  actions: ActionDescriptor[];
  floors: { code: string; sentence: string; change: string }[];
  /** The organization's administrative records, for the forms to choose from (plan task 5.4). */
  registry: S["AdminRegistry"];
}
export type AttentionItem = S["AttentionItem"];
export type DigestLine = S["DigestLine"];
/** GET /inbox: what waits on the viewer, what waits on others, and the digest since a sequence. */
export interface InboxView {
  items: AttentionItem[];
  waiting_on_others: AttentionItem[];
  digest: { head: number; lines: DigestLine[] };
}
export type NormalizedEvent = S["ControlRod.Records.NormalizedEvent"];
export type LocalRepoInfo = S["Repos.LocalRepoInfo"];
export type GithubRepoInfo = S["Repos.GithubRepoInfo"];
export type ReposResponse = S["Repos.ReposResponse"];
export type MaterializeStrategy = S["Repos.MaterializeStrategy"];
export type MaterializeRepoRequest = S["Repos.MaterializeRepoRequest"];
export type MaterializeRepoResult = S["Repos.MaterializeRepoResult"];
export type CheckpointRequest = S["Repos.CheckpointRequest"];
export type CheckpointResult = S["Repos.CheckpointResult"];
export interface FreezeRequest {
  repo_path: string;
  label?: string;
  workspace_root?: string;
}
export interface FreezeResult {
  ok: boolean;
  checkpoint_ref: string;
  commit_sha: string;
  tree_sha: string;
  manifest_digest: string;
  file_count: number;
}
export type RemoveWorktreeRequest = S["Repos.RemoveWorktreeRequest"];
export type RemoveWorktreeResult = S["Repos.RemoveWorktreeResult"];

/** What needs a passkey on a project's routine cards (the owner's signing policy, summarised). */
export type WorkspaceSigning = S["WorkspaceProjects.WorkspaceSigning"];
export type SigningSteps = S["ControlRod.Records.SigningSteps"];

/** Governance ontology, live 5-state CRGO matrix, oversight health, and package AIBOM types (services/api/src/governance.ts). */
export type GovernanceStatus =
  | "evidenced-runtime"
  | "partial"
  | "gap"
  | "inherited-provider"
  | "yours-organizational";

export type GovernanceRuntimeMode =
  | "build-fast-sync"
  | "build-fast-async"
  | "audit-slow"
  | "stakes-based"
  | "on-demand";

export type GovernanceFamilyId =
  | "CR-INV"
  | "CR-CON"
  | "CR-FLW"
  | "CR-LOG"
  | "CR-MEM"
  | "CR-SEP"
  | "CR-OVR"
  | "CR-SUP"
  | "CR-INC";

export type ControlFreshness =
  | "evidenced"
  | "partial-observed"
  | "not-yet-observed"
  | "degraded"
  | "not-applicable";

export interface GovernanceRuntimeSignal {
  count: number;
  lastAt?: string | null;
}

export interface GovernanceFamily {
  id: GovernanceFamilyId;
  name: string;
  summary: string;
}

export interface GovernanceFamilySummary {
  id: GovernanceFamilyId;
  name: string;
  total: number;
  byStatus: Record<GovernanceStatus, number>;
}

export interface GovernanceSummary {
  ontologyId: string;
  ontologyVersion: string;
  asOf: string;
  totalControls: number;
  byStatus: Record<GovernanceStatus, number>;
  byFamily: Record<string, GovernanceFamilySummary>;
  byRuntimeMode: Record<GovernanceRuntimeMode, number>;
  complianceDisclaimer: string;
}

export interface LiveGovernanceControl {
  id: string;
  family: GovernanceFamilyId;
  title: string;
  objective: string;
  runtime_mode: GovernanceRuntimeMode;
  evidence_artifact: string;
  status: GovernanceStatus;
  status_note: string;
  lineage: string[];
  orientation: Record<string, string[]>;
  baselineStatus: GovernanceStatus;
  freshness: ControlFreshness;
  observedCount: number | null;
  lastEvidencedAt: string | null;
  degraded: boolean;
  liveEvidenceNote: string;
}

export interface LiveGovernanceSignals {
  events?: GovernanceRuntimeSignal;
  chainSeals?: GovernanceRuntimeSignal;
  packages?: GovernanceRuntimeSignal;
  runs?: GovernanceRuntimeSignal;
  attestedRuns?: GovernanceRuntimeSignal;
  daemonSigningKeys?: GovernanceRuntimeSignal;
  sandboxPolicies?: GovernanceRuntimeSignal;
  sandboxedRuns?: GovernanceRuntimeSignal;
  egressFilterEnabled?: boolean;
  egressFilteredRuns?: GovernanceRuntimeSignal;
  blindPreChecks?: GovernanceRuntimeSignal;
  verifications?: GovernanceRuntimeSignal;
  signedDecisions?: GovernanceRuntimeSignal;
  signerQualifications?: GovernanceRuntimeSignal;
  oversightDecisions?: GovernanceRuntimeSignal;
  rubberStampAlert?: boolean;
  scramEvents?: GovernanceRuntimeSignal;
  instructionFirewallChecks?: GovernanceRuntimeSignal;
  dataLaneMarkings?: GovernanceRuntimeSignal;
  aibomRecords?: GovernanceRuntimeSignal;
  runtimeProbes?: GovernanceRuntimeSignal;
}

export interface LiveGovernanceMatrix {
  ontologyId: string;
  ontologyVersion: string;
  asOf: string;
  complianceDisclaimer: string;
  ontologySha256?: string;
  summary: GovernanceSummary & {
    observedControlCount: number;
    degradedControlCount: number;
  };
  families: GovernanceFamily[];
  controls: LiveGovernanceControl[];
  signals: LiveGovernanceSignals;
}

export interface OversightHealth {
  totalDecisions: number;
  humanOverrideCount: number;
  humanOverrideRate: number | null;
  blindCheckTotal: number;
  blindCheckCaughtCount: number;
  blindCheckCatchRate: number | null;
  meanDwellSeconds: number | null;
  dwellSampleCount: number;
  rubberStampAlert: boolean;
  rubberStampReason: string | null;
  breakdown: {
    returned: number;
    rejected: number;
    acceptedWithFindings: number;
    overridden: number;
  };
  asOf: string;
}

export type InstructionFindingCategory =
  | "standing-instruction"
  | "agent-config-dir"
  | "mcp-config"
  | "hooks"
  | "ci-workflow";

export interface InstructionFirewallFinding {
  controlId: "CR-MEM-01";
  path: string;
  normalizedPath: string;
  matchedRule: string;
  category: InstructionFindingCategory;
  action: "hold";
  reason: string;
}

export interface InstructionFirewallReport {
  controlId: "CR-MEM-01";
  checkedCount: number;
  held: boolean;
  holdings: InstructionFirewallFinding[];
  allowedPaths: string[];
}

export interface PackageAibomDocument {
  schema: "controlrod.aibom.v1";
  compliance_disclaimer: string;
  package: {
    id: string;
    revision: number;
    status: string;
    title: string;
    grade: string;
    data_lane: string;
    discipline: string;
    workflow_pack: string;
    context_profile: string;
    brief_digest: string;
    subject_digest: string;
    created_at: string;
    updated_at: string;
  };
  policy: {
    policy_set_id: string;
    policy_set_version: number | "not-recorded";
    policy_digest: string;
    sandbox_policy_id: string;
    sandbox_policy_version: number | "not-recorded";
    sandbox_policy_digest: string;
    signing_policy_mode: string;
    egress_filter: string;
    data_lane: string;
  };
  models: Array<{
    provider: string;
    model: string;
    roles: string[];
    runtime_binary_sha256: string;
  }>;
  runs: Array<{
    id: string;
    role: string;
    round: number;
    status: string;
    agent_baseline: string;
    provider: string;
    model: string;
    runtime_binary_sha256: string;
    permission_mode: string;
    sandbox_profile: string;
    egress_status: string;
    privacy_mode: string;
    attestation_status: "verified" | "failed" | "not-recorded";
    attestation_key_id: string;
    started_at: string;
    finished_at: string;
  }>;
  outputs: Array<{
    path: string;
    sha256: string;
  }>;
  standing_instruction_check: InstructionFirewallReport;
  digest: {
    algorithm: "sha256";
    value: string;
  };
}

/** An agent's question Control Rod answered with the agent's own recommendation once nobody answered in time. */
export type PolicyAnswer = S["PolicyAnswer"];
