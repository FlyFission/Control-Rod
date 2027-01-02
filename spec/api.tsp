import "@typespec/http";
import "./records.tsp";
import "./work.tsp";
import "./workbench.tsp";

using Http;
using JsonSchema;
using ControlRod.Records;

/** Control Rod control plane API, version 0.1. */
@service(#{ title: "Control Rod API" })
@server("http://localhost:7300", "Local control plane")
namespace ControlRod.Api;

model Health {
  status: "ok";
  version: string;
}

model ApiError {
  /** A stable reason code (services/api/src/refusals.ts lists every one). */
  code: string;

  message: string;

  /** The one fact that would change the answer (WB-03). */
  change?: string;

  /** Set when a floor refused: no person, decision or setting lifts it. */
  floor?: boolean;
}

/**
 * One command for an object and the viewing Member (workbench specification 5.7): allowed or
 * refused, why in words, what would change it, how it is signed and the authority it needs.
 */
model ActionDescriptor {
  /** The command or decision, for example "release" or "draft.edit". */
  command: string;

  label: string;
  allowed: boolean;
  signature: "direct" | "absorbed" | "none";

  /**
   * For a decision on a card: how the owner's signing policy takes it. "auto" means Control Rod
   * takes it on its own when it can; "click" a press with no passkey; "passkey" a signed press.
   * Absent for anything that is not a card decision.
   */
  step_mode?: "auto" | "click" | "passkey";

  /** The signing preset in force for this card, when a signing policy covers it. */
  signing_preset?: "light" | "balanced" | "everything" | "custom";

  /** Any one of these roles or authorities may take it. */
  authority?: string[];

  /** Qualifications the viewer lacks for it, in words. */
  missing?: string[];

  reason_code?: string;
  reason?: string;
  change?: string;
  floor?: boolean;
}

alias Refused = {
  @statusCode _: 400 | 401 | 403 | 404 | 409 | 428;
  @body error: ApiError;
};

@route("/health")
@get
op health(): Health;

/** Single-user local sign-in with a passkey. */
@route("/auth")
namespace Auth {
  model Session {
    registered: boolean;
    signed_in: boolean;
    user?: string;

    /** True before the first passkey when registering it needs the one-time setup code the server printed. */
    setup_code_required?: boolean;

    /** "off" while passkeys are deferred: a press by the signed-in person stands in for them (CONTROLROD_PASSKEYS). */
    passkeys?: "on" | "off";

    /** Present once someone is set up: whether anyone here can sign in with a passkey. False means a terminal link (`controlrod open`) or the desktop app signs in. */
    has_passkey?: boolean;
  }

  /** WebAuthn options as JSON, passed straight to the browser API. */
  model Options {
    options: Record<unknown>;
  }

  @route("/session") @get op session(): Session;
  /**
   * First run while passkeys are off: sets up the first person with a name and the one-time setup code, no passkey, and signs them in.
   * Refused while passkeys are on, and once anyone is set up.
   */
  @route("/setup") @post op setup(@body body: { name: string; setup_code?: string }): Session | Refused;

  @route("/register/options") @post op registerOptions(@body body: { name: string; setup_code?: string }): Options | Refused;
  @route("/register/verify") @post op registerVerify(@body body: Record<unknown>): Session | Refused;
  @route("/login/options") @post op loginOptions(): Options | Refused;
  @route("/login/verify") @post op loginVerify(@body body: Record<unknown>): Session | Refused;
  @route("/logout") @post op logout(): Session;

  /** Ends every session of the signed-in person, on every browser. */
  @route("/logout-all") @post op logoutAll(): Session | Refused;

  /** A one-time link from the terminal (`controlrod open`). Before anyone is set up it opens the setup page with the setup code in the address fragment. Command-line token only. */
  @route("/cli/sign-in-link") @post op cliSignInLink(): TerminalLink | Refused;

  /** A one-time link that adds a passkey for the owner (`controlrod passkey add`). Command-line token only. */
  @route("/cli/passkey-code") @post op cliPasskeyCode(): TerminalLink | Refused;

  /** The browser exchanges a terminal sign-in code for a session; the code works once. */
  @route("/sign-in-link") @post op signInLink(@body body: { code: string }): Session | Refused;

  /** `controlrod key add`, step one: a challenge the new security key signs. Command-line token only. */
  @route("/cli/ssh-keys/options") @post op cliSshKeyOptions(): SshKeyChallenge | Refused;

  /**
   * `controlrod key add`, step two: a FIDO2 security key's public key line and its SSHSIG over the
   * challenge, made with touch and PIN. Command-line token only.
   */
  @route("/cli/ssh-keys") @post op cliSshKeyAdd(@body body: { public_key: string; challenge: string; signature: string }): {
    @statusCode _: 201;
    @body body: SshKeyAdded;
  } | Refused;

  /** `controlrod key list`: the owner's security keys. Command-line token only. */
  @route("/cli/ssh-keys") @get op cliSshKeys(): SshKeyList | Refused;

  /** `controlrod sign`: the steps waiting for the owner's signature. Command-line token only. */
  @route("/cli/sign-requests") @get op cliSignRequests(): SignRequests | Refused;

  /**
   * `controlrod sign`: a security key's SSHSIG over one waiting prompt, checked and held for the page
   * that asked. Nothing is recorded here. Command-line token only.
   */
  @route("/cli/sign") @post op cliSign(@body body: { challenge: string; signature: string }): { what: string } | Refused;

  /**
   * The page waiting on a prompt picks up the terminal's signature, once, and sends it as the step's
   * assertion. No content while there is none.
   */
  @route("/terminal-signatures/{challenge}") @get op terminalSignature(@path challenge: string): { assertion: Record<unknown> } | {
    @statusCode _: 204;
  } | Refused;
}

model SshKeyChallenge {
  challenge: string;
  /** The namespace `ssh-keygen -Y sign -n` must name. */
  `namespace`: string;
}

model SshKeyAdded {
  /** "ssh:" and the key's SHA256 fingerprint. */
  credential_id: string;
  fingerprint: string;
  type: string;
}

model SshKeyInfo {
  credential_id: string;
  fingerprint: string;
  type: string;
  revoked: boolean;
}

model SshKeyList {
  keys: SshKeyInfo[];
}

model SignRequest {
  challenge: string;

  /** What the step is, in a few words, shown before the key is touched. */
  what: string;

  expires_at: utcDateTime;
  answered: boolean;
}

model SignRequests {
  `namespace`: string;
  requests: SignRequest[];
}

model TerminalLink {
  url: string;
  expires_in_seconds: int32;
}

/** Audited workspace projects and their default outfall, data lane and runtime settings. */
@route("/workspace/projects")
namespace WorkspaceProjects {
  alias EngineeringMode = "software" | "capital-projects" | "nuclear-grade";
  alias RepoStrategy = "worktree" | "fresh-clone" | "branch";

  model RuntimeSelection {
    ecosystem: string;
    `model`: string;
    reasoning: string;
  }

  model WorkspaceProject {
    id: string;
    name: string;
    mode: EngineeringMode;
    status: string;
    repo: string;
    repoStrategy: RepoStrategy;
    workspaceRoot: string;
    lane: ControlRod.Records.DataLane;
    author: RuntimeSelection;
    checker: RuntimeSelection;
    laneAgents?: Record<string>;

    /** False when the project turned off the install from its lockfile in new worktrees; absent means on. */
    setup?: boolean;

    /** The work lanes the Plant's bays follow; always present in a response (an old project reads as the capital-project preset). */
    work_lanes?: ControlRod.Records.WorkLaneSet;

    /** What needs a passkey on this project's routine cards, once the owner has chosen. Absent: every step is signed. */
    signing?: WorkspaceSigning;

    /** Which signed policy governs this project's routine cards: its own, the owner's default, or none (every step is signed). Always present in the project list. */
    effective_signing?: EffectiveSigning;

    /** True for the practice project: its cards run only on the bundled practice agents, and nothing else does. */
    practice?: boolean;

    createdAt: utcDateTime;
  }

  model EffectiveSigning {
    /** factory: no policy is signed and passkeys are off, so the project follows the Light default adopted when it was created. */
    source: "own" | "default" | "factory" | "none";
    preset?: "light" | "balanced" | "everything" | "custom";
    steps?: ControlRod.Records.SigningSteps;
    version?: int32;

    /** False when the passkey that signed the governing policy is revoked: nothing then goes through on its own. */
    signer_valid?: boolean;
  }

  model WorkspaceSigning {
    preset: "light" | "balanced" | "everything" | "custom";
    steps: ControlRod.Records.SigningSteps;
    version: int32;
    signed_by: string;
    signed_at: utcDateTime;
  }

  model UpdateProject {
    /** Renames the project. Its cards keep their place: they name the project by its ID. */
    @minLength(1)
    @maxLength(120)
    name?: string;

    repo?: string;
    repoStrategy?: RepoStrategy;
    workspaceRoot?: string;
    lane?: ControlRod.Records.DataLane;
    author?: RuntimeSelection;
    checker?: RuntimeSelection;

    /** Null clears the configured lane overrides. */
    laneAgents?: Record<string> | null;

    /** False stops the daemon installing from the lockfile in a new worktree before the author starts. A press, no passkey. */
    setup?: boolean;

    /** Sets the project's work lanes. On create, absent means the preset proposed from the repository. */
    work_lanes?: ControlRod.Records.WorkLaneChoice;
  }

  model CreateProjectPayload {
    @minLength(1)
    @maxLength(120)
    name: string;

    mode?: EngineeringMode;
    ...OmitProperties<UpdateProject, "laneAgents" | "name">;
    laneAgents?: Record<string>;

    /** What needs a passkey on routine cards. Setting it needs a passkey assertion: a press that carries it is refused. Left out, the project follows the owner's signed default. Ignored for Nuclear-grade. */
    signing_preset?: "light" | "balanced" | "everything";
  }

  /** A press. A passkey assertion is needed only with a signing preset, and then it binds the payload through the project.workspace-create admin command. */
  model CreateProject {
    payload: CreateProjectPayload;
    assertion?: Record<unknown>;
  }

  model ArchiveProjectPayload {
    project_id: string;
  }

  model UpdateProjectPayload {
    ...ArchiveProjectPayload;
    patch: UpdateProject;
  }

  /** A press. A patch that would set a signing policy is refused without an assertion, which binds the project ID and patch. */
  model SignedProjectUpdate {
    payload: UpdateProjectPayload;
    assertion?: Record<unknown>;
  }

  /** A press; a passkey assertion sent with it is still verified and recorded. */
  model SignedProjectArchive {
    payload: ArchiveProjectPayload;
    assertion?: Record<unknown>;
  }

  model ArchivedProject {
    id: string;
    status: "archived";
  }

  model RestoredProject {
    id: string;
    status: "active";
  }

  /** An archived project, listed so it can be found and restored. */
  model ArchivedProjectEntry {
    id: string;
    name: string;
    mode: EngineeringMode;

    /** False for a project archived before archives could be undone: it stays archived. */
    restorable: boolean;
  }

  /** A project whose local repository folder cannot be found, and where a repository of the same name was found under a Repo folder. */
  model ProjectRepair {
    project_id: string;
    name: string;
    repo: string;
    /** Where the project expects the repository now. */
    missing_path: string;
    /** The same-named repository found directly under an available Repo folder, when there is one. */
    suggested_path?: string;
  }

  @get op list(): WorkspaceProject[] | Refused;
  /** Projects whose repository folder is missing, with a suggested place when the same name is found under a Repo folder. Fixed with the project.repoint press. */
  @route("/repairs") @get op repairs(): ProjectRepair[] | Refused;
  @post op create(@body body: CreateProject): {
    @statusCode _: 201;
    @body project: WorkspaceProject;
  } | Refused;
  @route("/{id}") @patch op update(@path id: string, @body body: SignedProjectUpdate): WorkspaceProject | Refused;
  @route("/{id}/archive") @post op archive(@path id: string, @body body: SignedProjectArchive): ArchivedProject | Refused;
  /** Archived projects, newest first, so archive is never a dead end. */
  @route("/archived") @get op archived(): ArchivedProjectEntry[] | Refused;
  /** Brings an archived project back, with its settings and cards. A press, like archive. */
  @route("/{id}/restore") @post op restore(@path id: string, @body body: SignedProjectArchive): RestoredProject | Refused;

  /** Where a project's accepted work lands now, and what Put on GitHub would send. */
  model WhereWorkLands {
    /** folder: a plain folder; git: a local Git repository with no remote; github: on GitHub; other: sends to another server. */
    kind: "folder" | "git" | "github" | "other";
    name: string;
    path: string;
    /** The GitHub repository name Put on GitHub would make (folder and git). */
    github_name?: string;
    /** Cards still working in their own copies; Put on GitHub waits until there are none. */
    open_cards?: int32;
    /** Commits on the checked-out branch (git). */
    commits?: int32;
    /** owner/name (github). */
    github?: string;
    /** Why nothing is offered (other). */
    detail?: string;
  }
  model PutOnGithubRequest {
    /** Send one commit of today's files; the older history stays on this computer in controlrod/before-github. */
    fresh?: boolean;
    /** private unless public is asked for. */
    visibility?: "private" | "public";
  }
  model PutOnGithubResult {
    /** owner/name. */
    github: string;
    branch: string;
    commit: string;
    /** True when only today's files were sent (always for a plain folder). */
    fresh: boolean;
    url: string;
  }
  @route("/{id}/where-work-lands") @get op whereWorkLands(@path id: string): WhereWorkLands | Refused;
  /**
   * Makes a GitHub repository for the project's folder or local repository and sends its work there,
   * keeping the project and its cards. Every commit sent is checked for passwords and keys first.
   */
  @route("/{id}/put-on-github") @post op putOnGithub(@path id: string, @body body: PutOnGithubRequest): PutOnGithubResult | Refused;
}

@route("/captures")
namespace Captures {
  /** The capture request and its limits are defined once, in work.tsp (CaptureRequest, CaptureLimits). */
  model NewCapture is ControlRod.Records.CaptureRequest;

  /** Classifies a capture's data lane. Needs lane authority; a capture's lane can be raised, never lowered here. */
  model Classification {
    lane: ControlRod.Records.DataLane;
  }

  /** The latest intake run for a capture still pending, so a failed intake is never stranded. */
  model IntakeState {
    run_id: string;
    status: RunStatus;
    error?: string;
  }

  model CaptureView {
    ...Capture;
    package_ids?: string[];
    intake?: IntakeState;

    /** The capture's effective lane (specification 11.3 M-3), shown wherever it appears. */
    effective_lane?: ControlRod.Records.DataLane;

    /** The GitHub issue number this card was brought in from; it waits unclassified until a person starts it. */
    from_issue?: int32;
  }

  @get op list(): CaptureView[];
  @post op create(@body body: NewCapture): {
    @statusCode _: 201;
    @body capture: Capture;
  } | Refused;
  /** A repository's open issues, newest first, for a person to pick which to bring in. Read only when asked. */
  @route("/github-issues") @get op githubIssues(@query repo: string): GithubIssue[] | Refused;

  /**
   * Brings one GitHub issue in as an unclassified card bound to a prepared worktree. The issue as
   * written goes in an attachment; no agent sees it until a person starts (classifies) the card.
   */
  @route("/from-issue") @post op fromIssue(@body body: IssueImport): {
    @statusCode _: 201;
    @body result: { capture_id: string };
  } | Refused;
  @route("/{id}/classify") @post op classify(@path id: string, @body body: Classification): Capture | Refused;

  /** Dismiss a pending capture and stop its queued intake work. The capture record is retained. */
  @route("/{id}/dismiss") @post op dismiss(@path id: string): Capture | Refused;
}

/**
 * The practice project: a bundled sample project and two practice agents (a fixed routine inside the
 * daemon, with no model), so anyone can watch the whole loop without an account. The project itself is
 * made once with the project.practice-start press.
 */
@route("/practice")
namespace Practice {
  model PracticeCard {
    project_id: string;

    /** Where Control Rod copied the bundled sample project, inside its own data folder. */
    sample_dir: string;

    capture: Capture;
  }

  /** Adds a practice card to the practice project, with the sample project's files attached. */
  @route("/cards") @post op card(): {
    @statusCode _: 201;
    @body card: PracticeCard;
  } | Refused;
}

/**
 * Where accepted work on a repository checkout went: the draft pull request Control Rod opened or
 * tried to open, or, for a repository with no GitHub origin, the commit it landed on the branch the
 * person has checked out.
 */
model PackagePullRequest {
  /**
   * opening: pushing now; opened: the draft is up; no-changes: the work changed no files; not-opened: it
   * failed, see detail; landed: the work is a commit on the person's own branch (a repository with no
   * GitHub origin); held: it could not land (the same lines changed, unsaved edits, a merge under way),
   * nothing changed, and branch names where the accepted work is kept.
   */
  state: "opening" | "opened" | "no-changes" | "not-opened" | "landed" | "held";
  url?: string;
  /** The pull request's branch; for landed, the person's branch it landed on; for held, the branch keeping the work. */
  branch?: string;
  /** landed: the commit now on the branch. */
  commit?: string;
  /** landed: true when the branch had moved on since the card started, so the work was merged onto it. */
  merged?: boolean;
  /** landed: true once the person pressed Undo and the work was taken back out with a new commit. */
  undone?: boolean;
  detail?: string;
  at: utcDateTime;
  /** What GitHub says about an opened pull request, read live and read-only. Absent when it could not be read. */
  watch?: PullRequestWatch;

  /** The description Control Rod opened the pull request with, in Markdown: what changed, why, who checked it. The card's summary before merge. */
  summary?: string;
}

/**
 * An opened pull request as GitHub last reported it. Only these fixed words are read, and the names of
 * failing checks; never a title, body or comment from GitHub. A draft counts as open: Control Rod always opens drafts.
 */
model PullRequestWatch {
  state: "open" | "merged" | "closed";
  /** passing: every check finished well; failing: one failed; pending: one is still running; none: the repository runs no checks. */
  checks: "passing" | "failing" | "pending" | "none";
  /** true when GitHub reports the branch conflicts with its base. Control Rod merges nothing: a person resolves the branch. */
  conflicts?: boolean;
  /** The names of the checks that failed, at most five, as GitHub lists them. Shown to the person only; never given to an agent. */
  failing_checks?: string[];
  /** true when a reviewer asked for changes on the open pull request (GitHub's review decision). No review text is read for this. */
  changes_requested?: boolean;
  read_at: utcDateTime;
}

/** One open issue in a repository, as the issue picker lists it. */
model GithubIssue {
  number: int32;
  title: string;
  url: string;
  author: string;
  /** Already brought in as a card. */
  on_board: boolean;
}

/** One issue to bring in, the card header to give it, and the worktree prepared for it. */
model IssueImport {
  repo: string;
  number: int32;
  header?: string;
  checkout: {
    repo: string;
    local_path: string;
    branch: string;
    workspace_root?: string;
  };
}

/** What the web app shows for one package: the revision, its runs, output and decisions. */
model PackageView {
  /** Set once accepted work bound to a repository checkout goes out as a pull request. */
  pull_request?: PackagePullRequest;

  /** When a person removed the worktree folder this card worked in, after its files were saved as a checkpoint. */
  worktree_removed_at?: utcDateTime;

  /**
   * The latest check of this revision went to another vendor's agent than the chosen checker:
   * its usage limit was used up (the owner's choice, Dec 2026, amending ADR 0024), or it could not
   * run. Shown on the card.
   */
  checker_switch?: CheckerSwitch;

  /** The latest author run went to another agent than the chosen author, because it could not run (ADR 0024 decision 6). Shown on the card. */
  author_switch?: AuthorSwitch;

  /** The question the work waits on: its author stopped to ask the owner. */
  question?: AgentQuestion;

  /**
   * The answer Control Rod gave by policy at this revision: the author recommended an option, nobody
   * answered in time, and the recommendation was taken. The card says so and offers another answer.
   */
  policy_answer?: PolicyAnswer;

  /** Strong ETag of the current draft's content; send it as If-Match to edit the draft. */
  draft_etag?: string;

  /** The package's effective lane: its own lane raised by everything it was derived from (11.3 M-1). */
  effective_lane?: ControlRod.Records.DataLane;

  /** Ids of the people who originated the work (captured it, edited its drafts, authored its preparation), the capture's actor first, then the rest ordered by each actor's earliest event. */
  originators?: string[];

  preparation_enabled?: boolean;
  preparation_enrolled?: boolean;
  preparation_release_ready?: boolean;
  preparation_verification_complete?: boolean;
  preparation_results_pass?: boolean;
  deliverable_integrity?: "intact" | "changed";
  criterion_results?: ControlRod.Preparation.CriterionResultSet;
  criterion_results_run_id?: string;
  criterion_results_integrity?: "intact" | "changed";
  `package`: WorkPackage;
  runs: Run[];
  outputs: Artifact[];
  pre_check?: VerificationRecord;

  /**
   * The latest checker attempts for this package, oldest of that page first, including inconclusive,
   * timeout, error, quota and cancelled. At most 50. Older attempts are on GET /checker-attempts.
   */
  checker_attempts?: ControlRod.Records.CheckerAttempt[];

  /** Signed overrides that allow one more check of a deliverable a check had already failed. */
  recheck_overrides?: ControlRod.Records.RecheckOverride[];

  /**
   * Set when the governing decisive outcome for the current deliverable is fail.
   * Absent after an in-scope overridden recheck passes, when the digest changed, or when an
   * unused override is waiting.
   */
  check_blocked?: ControlRod.Records.CheckBlocked;

  /**
   * Set when several checks of the current digest were inconclusive. A warning only:
   * another check is still allowed.
   */
  check_warning?: ControlRod.Records.CheckWarning;

  /**
   * Set when the author's latest rework round changed files outside the scope the previous
   * check's findings named. A report, not a refusal.
   */
  scope_drift?: ControlRod.Records.ScopeDrift;

  decisions: Decision[];

  /** Digest a decision on this revision must be bound to. */
  subject_digest: Digest;

  /** What a signature on this revision binds, in words (drafts and work in verification). */
  binds?: string;
}

/** Metadata for a stored author output. The digest is verified when its bytes are read. */
model RunOutput {
  ...Artifact;
  size_bytes: int32;
}

/** An integrity-checked, bounded UTF-8 preview. Render its content as plain text. */
model RunOutputPreview {
  ...Artifact;
  content: string;
}

@route("/packages")
namespace Packages {
  /**
   * A stopped card whose GitHub issue another card has since finished. Read from the record each time,
   * never a decision: running the card again brings it back.
   */
  model ReplacedCard {
    package_id: string;

    /** The accepted card that finished the issue, and its title. */
    replaced_by: string;
    title: string;
    issue: int32;
  }

  @get op list(): WorkPackage[];

  /** Stopped cards that another card has replaced; they leave the Inbox and stay under Closed cards. */
  @route("/replaced") @get op replaced(): ReplacedCard[];

  @get op read(@path id: string): PackageView | Refused;

  /** Edit a draft. Released revisions are never edited; return them to make a new draft. Requires If-Match with the current draft_etag: 428 without it, 409 when stale. */
  @put op update(@path id: string, @header("If-Match") ifMatch: string, @body pkg: WorkPackage): WorkPackage | Refused;

  /** What the viewing person can do with this package now, each allowed or refused with the reason. */
  @route("/{id}/actions") @get op actions(@path id: string): ActionDescriptor[] | Refused;

  @route("/{id}/outputs/{name}")
  @get
  op output(@path id: string, @path name: string): {
    @header contentType: string;
    @body body: bytes;
  } | Refused;

  /** Authenticated access only to evidence referenced by an admitted checker result. */
  @route("/{id}/verification-evidence/{runId}/{name}") @get
  op verificationEvidence(@path id: string, @path runId: string, @path name: string): { @header contentType: string; @body body: bytes; } | Refused;

  /** The exact attempt, including attempts from earlier revisions. */
  @route("/{id}/runs/{runId}")
  @get
  op run(@path id: string, @path runId: string): Run | Refused;

  /** Read at most 200 admitted files from the exact author attempt, ordered by path. */
  @route("/{id}/runs/{runId}/outputs")
  @get
  op runOutputs(@path id: string, @path runId: string, @query after?: string): RunOutput[] | Refused;

  @route("/{id}/runs/{runId}/outputs/preview")
  @get
  op runOutputPreview(@path id: string, @path runId: string, @query path: string): RunOutputPreview | Refused;

  /**
   * What the run's agent connected to, from the run.egress event on its chain. recorded is false,
   * with no egress, for a run that has no record: that is a normal state, not an error.
   */
  @route("/{id}/runs/{runId}/egress")
  @get
  op runEgress(@path id: string, @path runId: string): {
    recorded: boolean;
    egress?: RunEgressEvent;
  } | Refused;

  @route("/{id}/runs/{runId}/log")
  @get
  op runLog(@path id: string, @path runId: string): {
    lines: string[];
  } | Refused;

  /** Events in chronological order. Choose at most one of after, before, or recent. */
  @route("/{id}/runs/{runId}/events")
  @get
  op runEvents(
    @path id: string,
    @path runId: string,
    @query @minValue(0) after?: int32,
    @query @minValue(1) before?: int32,
    @query recent?: boolean,
    @query @minValue(1) @maxValue(2000) limit?: int32
  ): {
    events: { seq: int32; event: NormalizedEvent }[];
  } | Refused;

  /**
   * The owner queues a new run in place of one that was lost, failed or stopped. The old run
   * keeps its record. Repeating returns the run already queued.
   */
  /**
   * The owner stops a run. A queued run stops at once. For a running run the request is
   * recorded first, then the daemon is told in its next log reply and ends the process; the run
   * shows as stopping until the daemon confirms. Repeating is harmless.
   */
  @route("/{id}/runs/{runId}/stop")
  @post
  op stop(@path id: string, @path runId: string): Run | Refused;

  /** Settle a run's unknown outcome: the person signs that it will not report, with a reason. */
  @route("/{id}/runs/{runId}/reconcile/options") @post op reconcileOptions(@path id: string, @path runId: string, @body body: { @minLength(1) @maxLength(2000) reason: string }): {
    subject_digest: Digest;
    options: Record<unknown>;
  } | Refused;

  @route("/{id}/runs/{runId}/reconcile") @post op reconcile(@path id: string, @path runId: string, @body body: { @minLength(1) @maxLength(2000) reason: string; assertion: Record<unknown> }): Run | Refused;

  model OverrideRequest {
    @minLength(1)
    @maxLength(2000)
    reason: string;
  }

  /**
   * Step 1 of the owner's override: the server returns the digest of (package id, revision, run
   * id, "override-independence", reason) and a WebAuthn challenge derived from it.
   */
  @route("/{id}/runs/{runId}/override-independence/options")
  @post
  op overrideIndependenceOptions(@path id: string, @path runId: string, @body body: OverrideRequest): {
    subject_digest: Digest;
    options: Record<unknown>;
  } | Refused;

  /**
   * Step 2: the signed override. The challenge is consumed once; the kernel allows it only as a
   * signed human act with a reason. Recorded as an event with the assertion, carried into the
   * verification record, and only then may the pre-check run on the author's provider.
   */
  @route("/{id}/runs/{runId}/override-independence")
  @post
  op overrideIndependence(@path id: string, @path runId: string, @body body: {
    ...OverrideRequest;
    assertion: Record<unknown>;
  }): Run | Refused;

  /** Answers the question an author run stopped on; the next author run starts with the answer. */
  @route("/{id}/runs/{runId}/answer")
  @post
  op answer(@path id: string, @path runId: string, @body body: {
    /** One of the question's options, by index. */
    choice?: int32;

    /** A note of the owner's own, with or instead of a choice. */
    text?: string;
  }): {
    @statusCode _: 201;
    @body result: { answered: boolean; run: Run };
  } | Refused;

  /**
   * Starts a follow-up card that fixes an accepted card's failing pull request checks on that pull
   * request's own branch. One per failing head; the follow-up is checked and accepted like any card.
   */
  @route("/{id}/fix-checks")
  @post
  op fixChecks(@path id: string): {
    @statusCode _: 201;
    @body result: { card_id: string };
  } | Refused;

  /**
   * Starts a follow-up card that answers the review comments on an accepted card's pull request, on
   * that pull request's own branch. Only comments from people with write access, never bots, at most
   * three rounds per pull request.
   */
  @route("/{id}/fix-review")
  @post
  op fixReview(@path id: string): {
    @statusCode _: 201;
    @body result: { card_id: string };
  } | Refused;

  /**
   * Starts a card that makes a conflicting pull request's change again on the newest base. One per
   * head; once accepted it opens a pull request of its own, and the old one is left as it is.
   */
  @route("/{id}/redo")
  @post
  op redo(@path id: string): {
    @statusCode _: 201;
    @body result: { card_id: string };
  } | Refused;

  /**
   * Takes accepted work that landed on the person's own branch back out, with a new commit on top
   * (never by rewriting history). Refused when the branch is not checked out, no longer holds the
   * work, or changed in the same places since.
   */
  @route("/{id}/undo-landing")
  @post
  op undoLanding(@path id: string): {
    @statusCode _: 201;
    @body result: { undone: boolean; commit: string };
  } | Refused;

  /**
   * Removes the worktree folder a finished card worked in: a closed card, or an accepted one whose pull
   * request is merged or closed. Its files are first saved as a private checkpoint ref; the branch stays.
   */
  @route("/{id}/remove-folder")
  @post
  op removeFolder(@path id: string): {
    @statusCode _: 201;
    @body result: { removed: string; saved?: string };
  } | Refused;

  @route("/{id}/runs/{runId}/requeue")
  @post
  op requeue(@path id: string, @path runId: string): {
    @statusCode _: 201;
    @body run: Run;
  } | Refused;

  model DecisionRequest {
    kind: DecisionKind;

    @minValue(0)
    package_revision: int32;

    reason?: string;

    /**
     * The subject digest the person was shown. The server refuses the options request when the
     * package has changed since, so a person never signs content they did not see.
     */
    expected_subject_digest?: Digest;
  }

  /** Step 1: the server returns the digest to sign and a WebAuthn challenge derived from it. */
  @route("/{id}/decisions/options")
  @post
  op decisionOptions(@path id: string, @body body: DecisionRequest): {
    subject_digest: Digest;
    options: Record<unknown>;
  } | Refused;

  /** Step 2: the signed decision. The kernel decides whether it is allowed. */
  @route("/{id}/decisions")
  @post
  op decide(@path id: string, @body body: {
    ...DecisionRequest;
    assertion: Record<unknown>;
  }): {
    @statusCode _: 201;
    @body decision: Decision;
  } | Refused;

  /** What a qualified checker verified in person (specification 11.5). */
  model PersonVerificationRequest {
    @minValue(0) package_revision: int32;

    /** Criterion ids: a prepared package's criteria, or AC-1, AC-2 and so on for acceptance criteria. */
    @minItems(1) criteria: string[];

    outcome: "pass" | "fail" | "inconclusive";
  }

  /**
   * Checker attempts for this package, oldest first. limit keeps the latest ones (1 to 100).
   * before, a seq, returns the page older than that attempt.
   * Timeout, error, quota and cancelled attempts are in the list and count as inconclusive.
   */
  @route("/{id}/checker-attempts") @get op checkerAttempts(
    @path id: string,
    @query @minValue(1) @maxValue(100) limit?: int32,
    @query @minValue(1) before?: int32,
  ): ControlRod.Records.CheckerAttempt[] | Refused;

  /**
   * Ask for a check of the current author deliverables. 201 when a check is queued.
   * 409 check-active when one is already queued or running.
   * 409 sticky-fail when a check of that digest has already failed and no signed recheck override
   * is waiting to be used.
   */
  @route("/{id}/checks") @post op requestCheck(@path id: string): {
    @statusCode _: 201;
    @body run: Run;
  } | Refused;

  /**
   * Step 1 of the owner's override to check a failed deliverable again. The digest covers the
   * package, the revision, the deliverable digest, the act "recheck-override" and the reason.
   * The same passkey ceremony as the independence override.
   */
  @route("/{id}/recheck-overrides/options")
  @post
  op recheckOverrideOptions(@path id: string, @body body: OverrideRequest): {
    subject_digest: Digest;
    deliverable_digest: Digest;
    options: Record<unknown>;
  } | Refused;

  /**
   * Step 2: the signed override. It authorizes one check of the deliverable digest the owner was
   * shown. Recorded with the reason and the assertion. A later check needs another signature.
   */
  @route("/{id}/recheck-overrides")
  @post
  op recordRecheckOverride(@path id: string, @body body: {
    ...OverrideRequest;
    assertion: Record<unknown>;
  }): ControlRod.Records.RecheckOverride | Refused;

  /** Every person verification recorded for this package, for every revision, oldest first. */
  @route("/{id}/person-verifications") @get op personVerifications(@path id: string): PersonVerificationEntry[] | Refused;

  /** Step 1: every rule that needs no signature is checked, then the digest to sign. */
  @route("/{id}/person-verifications/options")
  @post
  op personVerificationOptions(@path id: string, @body body: PersonVerificationRequest): {
    subject_digest: Digest;
    options: Record<unknown>;
  } | Refused;

  /** Step 2: the signed verification, checked again and recorded. */
  @route("/{id}/person-verifications")
  @post
  op recordPersonVerification(@path id: string, @body body: {
    ...PersonVerificationRequest;
    assertion: Record<unknown>;
  }): {
    @statusCode _: 201;
    @body record: ControlRod.Records.PersonVerification;
  } | Refused;
}

/** A recorded person verification with the package revision it verified. */
model PersonVerificationEntry {
  ...ControlRod.Records.PersonVerification;

  /** The package revision whose candidate was verified. */
  @minValue(0) package_revision: int32;

  /**
   * True when the record's signed digest equals what a verification of the package's current work
   * would sign now: the current revision, its decision subject (outputs and pre-check), its latest
   * author run, and the same criteria and outcome. Within one revision the work can change, so only
   * a pass that covers the current subject counts as verified.
   */
  covers_current_subject: boolean;
}

/** One entry in your office: something that needs a person. */
/** A question an author run stopped to ask the owner (park and resume); its answer starts the next author run. */
model AgentQuestion {
  package_id: string;
  revision: int32;
  round: int32;

  /** The author run that asked; the answer names it. */
  run_id: string;

  asked_at: utcDateTime;
  question: string;

  /** Two to four choices, each with what happens if chosen. */
  options: { label: string; consequence?: string }[];

  /** The option the agent recommends, by index. */
  recommended?: int32;

  reason?: string;
}

/** An agent's question that Control Rod answered with the agent's own recommendation, once nobody answered in time. */
model PolicyAnswer {
  /** The author run that asked. */
  run_id: string;

  question: string;
  options: { label: string; consequence?: string }[];

  /** The option taken: the one the agent recommended, by index. */
  choice: int32;

  answered_at: utcDateTime;

  /** How long the question waited before it was answered, in seconds. */
  waited_seconds: int32;
}

model OfficeItem {
  /**
   * What waits. A dispute is a check that disagrees or could not tell; unfinished is a run that failed or
   * was stopped before it finished, which is not a disagreement about the work.
   */
  kind: "release" | "accept" | "dispute" | "unfinished" | "permission" | "lost" | "question";

  /** For a question: what the agent asked. */
  question?: AgentQuestion;
  package_id: string;
  package_revision: int32;
  title: string;
  detail: string;
  since: utcDateTime;

  /** For a run a SCRAM holds: that SCRAM, so a view that must not show its reason knows these words carry it. */
  scram_id?: string;
}

/** Where an item opens: a page, and for a package which one and which section. */
model AttentionTarget {
  to: string;
  id?: string;
  hash?: string;
}

/**
 * One thing waiting (AttentionItem, specification 5.11). Decisions state what a signature binds;
 * risk orders the Inbox (gate risk, then age).
 */
model AttentionItem {
  kind: "release" | "accept" | "dispute" | "unfinished" | "permission" | "lost" | "scram" | "confirm" | "question";

  /** For a question: what the agent asked. */
  question?: AgentQuestion;
  package_id?: string;
  package_revision?: int32;
  scram_id?: string;

  /** For a held intake run: the capture it reads (no package exists yet). */
  capture_id?: string;
  title: string;
  detail: string;
  since: utcDateTime;
  risk: { rank: int32; label: string };

  /** The sentence a signer reads: what the digest covers. */
  binds?: string;
  subject_digest?: Digest;

  /** Decisions the viewer may take on it now. */
  decisions?: string[];

  /** For an item waiting on someone else: who, and why not the viewer. */
  waiting_on?: string;
  reason?: string;
  href: AttentionTarget;
}

/** A line of the "since you last looked" digest, in words. */
model DigestLine {
  topic: "changes" | "signatures" | "lateness" | "disputes" | "gates" | "spend";
  text: string;
  count: int32;
}

/** The Inbox for the viewing person (specification 12; OV-01, OV-09). */
@route("/inbox")
@get
op inbox(
  /** The last event sequence the viewer saw; absent on a first visit, which returns only the head. */
  @query since?: int32,
): {
  items: AttentionItem[];
  waiting_on_others: AttentionItem[];
  digest: { head: int32; lines: DigestLine[] };
} | ApiError;

/** Whether Control Rod earns its place: measured per accepted package. */
model Metrics {
  packages_accepted: int32;
  first_pass_accepted: int32;

  /** Findings the pre-checker raised that the author fixed before you saw the work. */
  findings_caught_before_review: int32;

  /** Median minutes from the work reaching your office to your decision. */
  median_review_minutes?: string;

  /** Median minutes from capture to acceptance. */
  median_minutes_to_done?: string;

  quick_answers: int32;
}

@route("/metrics")
@get
op metrics(): Metrics;

@route("/office")
@get
op office(): OfficeItem[];

/**
 * Where a figure stands in the office (specification 13): a work bay or a room. The six bay ids are
 * positions (WorkBaySlot); a project's work lanes say what each is called. Under the capital-project
 * preset they are the six disciplines, as before.
 */
union FigurePlace {
  "process", "mechanical", "electrical", "civil", "assurance", "project-controls",
  "review", "interface", "verification", "your-office", "document-control", "bench", "quarantine",
}

/**
 * One agent on the office floor (AgentFigure, specification 13 and 18; plan task 4.6), projected only
 * from recorded data: the package (or, for intake, the capture), its latest run at the current
 * revision, what the Inbox routes to the viewer, SCRAM holds, effective markings, recorded
 * dependencies and the revisions a preparation basis pinned. Never guessed from terminal output.
 */
model AgentFigure {
  /** The run the figure stands for. */
  id: string;
  package_id: string;
  package_revision: int32;
  title: string;
  role: RunRole;

  /** The five states (OV-02); each always carries a cause. */
  state: "working" | "needs" | "waiting" | "stuck" | "changed";

  /** Why, in words: what it is doing, what you must decide, who it waits on, what blocks it, which input changed. */
  @maxLength(300)
  cause: string;

  /**
   * The tightest budget that applies to this agent's work (organization, its project, or its
   * baseline) and how far along it is this window; absent with no budget, and never when presenting.
   */
  spend?: FigureSpend;

  /**
   * The recorded thing behind the cause (a SCRAM, a hold, an input revision, the dependencies
   * awaited, or the run itself), so agents are grouped by what holds them, never by matching words.
   */
  cause_key: string;

  /** Who it waits on, by name, when waiting. */
  waiting_on?: string;

  /** When the present state began, so a reader sees how long. */
  since: utcDateTime;

  place: FigurePlace;

  /** True when the discipline is unset or unmapped, so the figure stands in Process by default. */
  place_defaulted?: boolean;

  /** At most these marks besides the state shape (OV-06). */
  marks: {
    /** A gate decision (release or accept) waits on this package. */
    gate: boolean;

    /** The input that changed, when one did. */
    changed_input?: string;

    /** The run's round, when past the first. */
    loop?: int32;

    /** Safety grade work. */
    safety: boolean;
  };

  /** Recorded inputs whose freshness is unknown, because no preparation basis pinned their revision. */
  unverified_inputs?: string[];

  /** Package inputs the preparation pinned that are still at the pinned revision: freshness established. */
  current_inputs?: string[];

  /** The nearest gate, for the Gate lens. */
  gate_stage: "release" | "in-work" | "pre-check" | "accept" | "settled";

  /** Recorded once a permission wait cannot be observed for this runtime (print mode, plan task 2.9). */
  observability?: string;

  data_lane: DataLane;

  /** The project that owns the work, for the portfolio rollup; absent for organization level work. */
  project_id?: string;

  /** The id of the project work lane that placed this figure's bay, absent outside a work bay. */
  lane?: string;

  /** That lane's name, so a card reads right even when the Plant's bays follow another project's lanes. */
  lane_name?: string;

  /** The run's own status, so the card offers stop exactly when the command layer would take it. */
  run_status: RunStatus;

  /** A stop was asked for and the daemon has not yet confirmed it. */
  stop_requested?: boolean;

  href: AttentionTarget;
}

/**
 * The office floor for the viewing person. In presenting mode, work above the internal lane is left
 * out of the response entirely and only counted.
 */
@route("/office/figures")
@get
op officeFigures(@query presenting?: boolean): {
  figures: AgentFigure[];

  /** How many figures stand in Your office: the viewer's own (OV-01). */
  needs_me: int32;

  /** Everything the Inbox holds for the viewer, agents or not (a draft has no agent yet). */
  inbox_items: int32;

  /** Figures left out because presenting mode hides lanes above internal. */
  hidden: int32;

  /** The work lanes of each project that has a figure, so bay names follow the project. */
  lane_sets?: { project_id: string; work_lanes: WorkLaneSet }[];

  generated_at: utcDateTime;
} | ApiError;

/** What the daemon last reported about each runtime it found, for the office. */
@route("/runtimes")
@get
op runtimes(): {
  reported_at?: utcDateTime;
  runtimes: Runner.RuntimeStatus[];

  /** The active pins, per runtime and role. */
  pins: RuntimePin[];

  /**
   * Agent CLIs with a newer version, as the daemon last found. An entry with `can_update` gets an
   * Update button: the daemon runs the updater it picks for the copy it found, between runs.
   */
  agent_updates?: Runner.AgentUpdate[];

  /** The latest agent update the person asked for, while it waits or runs, and its result after. */
  agent_update_request?: AgentUpdateRequest;
};

/**
 * An agent update the person asked for in the app. It waits until the daemon is between runs (new
 * runs are not handed out meanwhile), then the daemon updates each agent and reports the results.
 */
@extension("unevaluatedProperties", false)
model AgentUpdateRequest {
  id: string;
  @minItems(1) @maxItems(5) agents: Runner.AgentId[];
  state: "waiting" | "running" | "done";
  requested_at: utcDateTime;
  started_at?: utcDateTime;
  finished_at?: utcDateTime;
  @maxItems(5) results?: Runner.AgentUpdateResult[];
}

/**
 * Ask the daemon to update agents now (an administrator only). Names agents only: the daemon picks
 * each command itself. A request already waiting or running is answered with 409 update-in-progress.
 */
@route("/runtimes/agent-updates")
@post
op requestAgentUpdate(@body body: { @minItems(1) @maxItems(5) agents: Runner.AgentId[] }): AgentUpdateRequest | Refused;

/** Withdraw an agent update that is still waiting. One that is running finishes. */
@route("/runtimes/agent-updates/{id}")
@delete
op cancelAgentUpdate(@path id: string): { @statusCode _: 204 } | Refused;

/**
 * Settings > Subscriptions. The daemon's probe of registered provider CLIs.
 * Control Rod does not accept or return a token.
 */
@route("/subscriptions")
@get
op subscriptions(): SubscriptionView;

/** One registered provider CLI, as the daemon probed it. */
@extension("unevaluatedProperties", false)
model SubscriptionProbe {
  id: string;
  display_name: string;
  vendor_family?: string;
  installed: boolean;

  @maxLength(4096)
  path?: string;

  @maxLength(200)
  observed_version?: string;

  /** From the CLI's own status command, or unknown when it has none. */
  auth: "signed-in" | "signed-out" | "unknown";

  @maxLength(200)
  auth_note?: string;

  roles: SubscriptionRole[];
}

@extension("unevaluatedProperties", false)
model SubscriptionRole {
  role: "author" | "checker";
  qualified: boolean;

  @maxLength(300)
  reason: string;
}

/** One model in the daemon's checker registry. Not a live probe. */
@extension("unevaluatedProperties", false)
model SubscriptionChecker {
  id: string;
  harness: string;
  vendor_family?: string;
  deciding: boolean;
  local: boolean;
  hosts: string[];
}

/** How many checkers a grade needs. Safety is 2, from different vendor families; every other grade is 1. */
@extension("unevaluatedProperties", false)
model SubscriptionTier {
  grade: "safety" | "material" | "general-service";

  @minValue(1)
  @maxValue(2)
  required: int32;

  rule: string;
}

/** A pin joined to the version string the passing probe recorded. Checker is the pre-check role. */
@extension("unevaluatedProperties", false)
model SubscriptionPin {
  runtime: string;
  role: "author" | "checker";
  version?: string;
  digest: Digest;
}

@extension("unevaluatedProperties", false)
model SubscriptionView {
  /** False until a daemon has reported. Probes are empty then, and none are invented. */
  reported: boolean;
  reported_at?: utcDateTime;
  platform?: string;
  probes: SubscriptionProbe[];
  checkers: SubscriptionChecker[];
  tiers: SubscriptionTier[];
  local_rule: string;
  pins: SubscriptionPin[];
}

/**
 * First-run setup (docs/patterns/onboarding.md): which agents the person seats and when Control Rod
 * checks with them. Nothing is recorded until the person confirms what was read back to them.
 */
@route("/setup")
@get
op setup(): AgentSetupView;

/** Records the person's confirmed setup. Seat changes are events on the chain; the check-in answer is a preference and is not. */
@route("/setup")
@put
op recordSetup(@body body: AgentSetupRequest): AgentSetupView | Refused;

/** One Agents roster switch: changes that seat only, and does not confirm setup. */
@route("/setup/seats/{runtime}")
@put
op recordSeat(@path runtime: string, @body body: { seated: boolean }): AgentSetupView | Refused;

/** A folder the owner named as where their git repositories live, by the path they typed and its real path. */
model RepoFolder {
  typed: string;
  real: string;
  /** False when the folder cannot be read right now, for example an external drive that is not connected. */
  available: boolean;
  /** True for the folder used while the owner has named none (CONTROLROD_WORKSPACE_ROOT, else ~/projects). It is not a saved entry. */
  default?: boolean;
}

/** The Repo folders: agents only work inside these (plus a plain folder under the home folder). Changed with the settings.repo-folders press. */
@route("/repo-folders")
@get
op repoFolders(): RepoFolder[];

/** A git repository under a Repo folder, with the project last used for it. */
model LocalRepo {
  name: string;
  /** The repository's real path. */
  path: string;
  /** The Repo folder holding it, as the owner typed it. */
  folder: string;
  /** The Repo folder's real path, for a request that must name the folder itself. */
  folder_path: string;
  available: boolean;
  last_used_at?: string;
  project_id?: string;
  project_name?: string;
  /** The runtime that writes this project's work. */
  author?: string;
  /** The runtime that checks it. */
  checker?: string;
  /** git: a git repository (on GitHub or not); folder: a plain folder, whose history Control Rod keeps beside it. */
  kind?: "git" | "folder";
}

/** Git repositories and plain folders one level under each Repo folder, most recently used first. A folder that cannot be read gives none. */
@route("/repos/local")
@get
op localRepos(): LocalRepo[];

/** A GitHub repository the person's GitHub CLI can see, not yet in a Repo folder. */
model GithubRepoChoice {
  /** owner/name on github.com. */
  name_with_owner: string;
  is_private: boolean;
  updated_at: string;
}

model GithubRepoList {
  repos: GithubRepoChoice[];
  /** Why the list is empty when GitHub could not be asked (gh missing, signed out, offline), in plain words. */
  error?: string;
  /** The Repo folder a picked repository is cloned into, as the owner typed it. */
  folder?: string;
}

/** The person's GitHub repositories that no Repo folder holds a folder of the same name for. */
@route("/repos/github")
@get
op githubRepos(): GithubRepoList;

model CloneRepoRequest {
  /** owner/name on github.com. */
  github: string;
}

/**
 * Gets a GitHub repository onto this computer: clones it into the first Repo folder that can be read
 * (the default folder is made if missing) and returns it as a local repository. A folder of that
 * name that already is the repository is returned as it is; any other folder of that name is refused.
 */
@route("/repos/clone")
@post
op cloneRepo(@body body: CloneRepoRequest): LocalRepo | Refused;

/** The project the first prompt in a repository makes, when it has none: the owner's saved choices. */
model PromptNewProject {
  mode?: string;
  author?: WorkspaceProjects.RuntimeSelection;
  checker?: WorkspaceProjects.RuntimeSelection;
}

model PromptRequest {
  /** A path from the local repo list. */
  repo_path: string;
  text: string;
  /** Used only when the repository has no project yet. */
  new_project?: PromptNewProject;
}

model PromptResult {
  card_id: string;
  project_id: string;
  /** True when this prompt also made the repository's project. */
  project_created?: boolean;
  /** True when the project's signed policy is set to start cards on its own with a current signing passkey, and the card's lane is routine. Intake can still hold it for a person. */
  expected_to_start: boolean;
}

/**
 * One task in one repository: a card in that repository's most recently used project, in its own
 * worktree. A repository with no project gets one in the same request, as a project.workspace-create
 * press made with new_project (the owner's saved mode, author and checker) or the factory defaults.
 * Only a caller who may not make projects gets 409 project-needs-passkey with the project to make
 * (repo_name, workspace_root, suggested).
 */
@route("/prompt")
@post
op prompt(@body body: PromptRequest): PromptResult | Refused;

/**
 * When Control Rod should stop and check with the person (ADR 0024 decision 7). The middle answer is
 * the default and matches today's stops: a passkey to release and to accept.
 */
union CheckIn {
  start: "start",
  "start-and-merge": "start-and-merge",
  "every-step": "every-step",
}

/**
 * How agents write the prose a person reads: answers, the top of a deliverable, RESPONSE.md and
 * finding text. Focus (the default) leads with the outcome or the next action, numbers steps, ends
 * with one next step and keeps lists short, without dropping anything the work needs. Standard
 * leaves each agent's own style. Adapted from i-have-adhd (MIT), see THIRD_PARTY_NOTICES.md.
 */
union Writing {
  focus: "focus",
  standard: "standard",
}

@extension("unevaluatedProperties", false)
model AgentSeat {
  /** A runtime id as the daemon names it (claude, codex, grok, opencode, agy). */
  @maxLength(40)
  runtime: string;

  /** False benches the agent: no new run is offered to it. Benching never makes a checker the author's runtime. */
  seated: boolean;
}

@extension("unevaluatedProperties", false)
model AgentSetupRequest {
  /** Only the seats the person changed. A seat not named keeps its saved value. */
  @maxItems(20)
  seats: AgentSeat[];

  /** Left out when the person did not change it; the saved answer stays. */
  check_in?: CheckIn;

  /** Left out when the person did not change it; the saved answer stays. */
  writing?: Writing;
}

@extension("unevaluatedProperties", false)
model AgentSetupView {
  /** False until the person has confirmed setup once. The app opens on setup until then. */
  confirmed: boolean;

  confirmed_at?: utcDateTime;

  /** Runtimes not listed here are seated. */
  seats: AgentSeat[];

  check_in: CheckIn;

  /** How agents write to the person. Focus unless the person chose Standard. */
  writing: Writing;
}

/**
 * Control room > Usage limits. How much of each agent subscription's limit window is used, as the
 * agent CLIs themselves reported it. Read from what the CLI already writes (Codex's session log,
 * Claude Code's stream output); Control Rod never reads a login token to get it.
 */
@route("/usage/limits")
@get
op usageLimits(): UsageLimitsView;

/** One limit window of one subscription. */
@extension("unevaluatedProperties", false)
model UsageWindow {
  id: "five_hour" | "seven_day" | "seven_day_opus" | "seven_day_sonnet" | "daily" | "weekly" | "monthly" | "primary" | "secondary" | "tertiary";

  @minValue(1) @maxValue(60000)
  window_minutes?: int32;

  @minValue(0) @maxValue(100)
  used_percent: float64;

  resets_at?: utcDateTime;

  /** When the CLI recorded this window's reading; the provider's observed_at is the newest of these. */
  observed_at?: utcDateTime;

  status?: "allowed" | "warning" | "rejected";
}

/** One provider CLI's last limit reading. */
@extension("unevaluatedProperties", false)
model UsageProvider {
  /** A harness id from the API's allowlist (Claude Code, Codex, Gemini CLI, Antigravity, Cursor, Copilot, opencode, Grok, Amp, Kiro, Factory Droid, Windsurf, Kilo, Warp, OpenRouter, Vertex AI, Bedrock, DeepSeek, Qwen, Kimi, Ollama, Perplexity, and others). */
  @pattern("^[a-z0-9-]{1,32}$")
  id: string;

  /**
   * cli-log: the CLI's own session log. cli-stream: the CLI's run output. codexbar: the CodexBar
   * usage engine the person installed, which signs in on its own; Control Rod receives only numbers.
   * none: no source on this machine.
   */
  source: "cli-log" | "cli-stream" | "codexbar" | "none";

  /** When the CLI recorded the reading. */
  observed_at?: utcDateTime;

  plan?: "free" | "go" | "plus" | "pro" | "max" | "team" | "business" | "enterprise" | "edu";

  @maxItems(8)
  windows: UsageWindow[];
}

/** Numeric spend summary reported by CodexBar cost probe; never includes prompts or tokens. */
@extension("unevaluatedProperties", false)
model UsageCostSummary {
  source: "codexbar";
  currency: "USD";

  @minValue(0)
  today_usd?: float64;

  @minValue(0)
  last_30d_usd?: float64;

  @minValue(0) @maxValue(1)
  cache_read_ratio?: float64;

  observed_at?: utcDateTime;
}

/** One local inference node probe (oMLX / OpenAI-compatible localhost). */
@extension("unevaluatedProperties", false)
model LocalInferenceNode {
  engine: "omlx" | "openai-compat";
  status: "online" | "degraded" | "offline";

  @minLength(1) @maxLength(120) @pattern("^[a-zA-Z0-9._:/@-]+$")
  model_id?: string;

  @minValue(0)
  tg_tps?: float64;

  @minValue(0)
  pp_tps?: float64;

  @minValue(0)
  ttft_ms?: float64;

  @minValue(0) @maxValue(1)
  kv_cache_hit_ratio?: float64;

  @minValue(0)
  memory_mb?: float64;

  @minValue(0)
  active_streams?: int32;

  @minValue(0)
  baseline_tg_tps?: float64;

  observed_at?: utcDateTime;
}

/** Local inference telemetry across discovered localhost nodes. */
@extension("unevaluatedProperties", false)
model LocalInferenceReport {
  read_at: utcDateTime;

  @maxItems(16)
  nodes: LocalInferenceNode[];
}

/** The claim payload for usage limits. */
@extension("unevaluatedProperties", false)
model UsageLimitsReport {
  read_at: utcDateTime;

  /** Whether the CodexBar usage engine was found on this machine, and its version. */
  engine?: UsageEngine;

  @maxItems(32)
  providers: UsageProvider[];

  cost_summary?: UsageCostSummary;
  local_inference?: LocalInferenceReport;
}

@extension("unevaluatedProperties", false)
model UsageEngine {
  id: "codexbar";
  found: boolean;

  @pattern("^\\d{1,4}\\.\\d{1,4}\\.\\d{1,4}$")
  version?: string;
}

model ProviderPause {
  provider_id: string;
  paused: true;
  paused_at: utcDateTime;
  auto_resume_at_reset: boolean;
  resets_at?: utcDateTime;
}

model ProviderPauseRequest {
  auto_resume_at_reset?: boolean;
  resets_at?: utcDateTime;
}

model ProviderUnpauseResponse {
  provider_id: string;
  paused: false;
}

model UsageLimitSnapshotPoint {
  provider_id: string;
  window_id: UsageWindow.id;
  used_percent: float64;
  window_minutes?: int32;
  resets_at?: utcDateTime;
  observed_at?: utcDateTime;
  recorded_at: utcDateTime;
}

model UsageLimitsView {
  reported: boolean;
  /**
   * Agents whose whole-subscription limit is used up now, by the same rule a claim uses: new work
   * for one goes to another ready agent, or waits until it resets. Lets every screen that names a
   * chosen agent say who takes its place.
   */
  @maxItems(32)
  used_up?: UsedUpAgent[];
  read_at?: utcDateTime;
  engine?: UsageEngine;
  providers: UsageProvider[];
  cost_summary?: UsageCostSummary;
  local_inference?: LocalInferenceReport;
  paused_providers?: ProviderPause[];
}

/** An agent whose usage limit is used up, and when it resets. */
@extension("unevaluatedProperties", false)
model UsedUpAgent {
  /** The runtime, as the board names agents (claude, codex, agy, grok, opencode). */
  agent: string;
  until: utcDateTime;
}

/** Historical usage-limit snapshot series for burndown charts (1..720 hours, default 24). */
@route("/usage/limits/history")
@get
op usageLimitsHistory(
  @query provider?: string,
  @query window?: string,
  @query @minValue(1) @maxValue(720) hours?: int32,
): {
  points: UsageLimitSnapshotPoint[];
} | Refused;

/** Pause new runs on a provider until manually resumed or until its limit resets. */
@route("/usage/limits/providers/{id}/pause")
@post
op pauseUsageProvider(@path id: string, @body body?: ProviderPauseRequest): ProviderPause | Refused;

/** Resume a paused provider immediately. */
@route("/usage/limits/providers/{id}/pause")
@delete
op unpauseUsageProvider(@path id: string): ProviderUnpauseResponse | Refused;

/** Control Room v2 unified summary for Web, Desktop Tray, and SwiftBar. */
model ControlRoomSummary {
  read_at: utcDateTime;
  scram: {
    active: boolean;
    drill: boolean;
    scope?: string;
  };
  @minValue(0) waiting_on_you: int32;
  @minValue(0) active_runs: int32;
  @minValue(0) held_cards: int32;
  lowest_reserve?: {
    provider_id: string;
    window_id: string;
    remaining_percent: float64;
    resets_at?: utcDateTime;
  };
  providers: UsageProvider[];
  local_inference?: LocalInferenceReport;
}

@route("/control-room/summary")
@get
op controlRoomSummary(): ControlRoomSummary | Refused;

/** The claim payload. The same probe models the settings page returns. */
@extension("unevaluatedProperties", false)
model SubscriptionReport {
  platform?: string;
  probes?: SubscriptionProbe[];
  checkers?: SubscriptionChecker[];
  local_rule?: string;
};

/** One run role on the Roster: what it does, who has run it, and its pins. */
model RosterRole {
  role: RunRole;
  what: string;

  /** Whether a runtime pin can be set for it (preparer roles launch by their own custody path). */
  pinnable: boolean;

  /** Each runtime and baseline pair recorded on its runs; empty until something has run it. */
  baselines: { runtime: string; baseline: string }[];

  @minValue(0) runs: int32;
  last_run_at?: utcDateTime;
  pins: RuntimePin[];

  /**
   * Per runtime with an earlier, different artifact to roll back to: the artifact pinned now and the
   * one a rollback restores. A rollback signs both; if either changes first, it is refused.
   */
  rollback: { runtime: string; current: Digest; restore: Digest }[];
}

/**
 * The Roster (plan task 5.1): roles, baselines as recorded on runs (not yet controlled items with
 * revisions, so baselines_recorded is false), the artifacts a pin may name, and sandboxes as launched.
 */
@route("/roster")
@get
op roster(): {
  roles: RosterRole[];
  baselines: { id: string; roles: string[]; @minValue(0) runs: int32; last_run_at: utcDateTime; statuses: Record<int32> }[];
  baselines_recorded: false;

  /** Every artifact a passing probe has seen, per pinnable runtime, and the roles pinning it now. */
  versions: { runtime: string; version: string; digest: Digest; last_passed_at: utcDateTime; pinned_for: RunRole[] }[];

  sandbox: {
    /** SandboxPolicy records in force, each with its digest. */
    policies: Record<unknown>[];

    /**
     * Per runtime, the sandbox the daemon asked for on its latest finished run ("not reported" when
     * the run gave none). A request, not an observed result.
     */
    launched: { runtime: string; sandbox: string; run_id: string; at: string }[];
  };
} | ApiError;

/** One seal as verification found it. */
model SealCheck {
  id: string;
  head_seq: int32;
  head_digest: Digest;
  sealed_at: utcDateTime;
  signer_id: string;
  purpose: string;

  /**
   * valid, or why not: the head moved or is missing; no chain.sealed event records this seal as it is;
   * the subject does not match its payload; the signer's key is unknown, was not enrolled to the signer
   * before the seal, has changed since it was recorded with the seal, or was revoked before the seal was
   * recorded; the signature fails; or the chain breaks before its head.
   */
  result: "valid" | "head-mismatch" | "head-missing" | "unrecorded" | "subject-mismatch" | "key-unknown" | "not-enrolled" | "key-changed" | "key-revoked" | "signature-invalid" | "chain-broken-before-head";
}

/** The record verified (plan task 5.3; specification 11.6): the chain, every seal, and the unsealed suffix. */
@route("/records/verify")
@get
op verifyRecords(): {
  chain: { ok: boolean; @minValue(0) count: int32; broken_at?: int32 };
  seals: SealCheck[];
  @minValue(0) last_sealed_seq: int32;

  /** Events after the last valid seal. */
  @minValue(0) unsealed: int32;

  /** Nothing outside this database witnesses the chain yet. */
  witnessed: false;
  statement: "Local chain, not witnessed";
} | ApiError;

/** The head a seal made now would cover. */
@route("/records/head")
@get
op recordsHead(): {
  head: { head_seq: int32; head_digest: Digest; at: utcDateTime } | null;
} | ApiError;

/**
 * A package's inclusion proof: the whole chain from its first event through the recording event of the
 * first valid seal covering the package's last event (or the chain head, unsealed), with that seal and
 * what checking its signature needs. Self contained; trust in the signer's key must come from outside
 * it. Refused (mixed-scope) on an installation with more than one organization, which share one chain.
 */
@route("/packages/{id}/proof")
@get
op packageProof(@path id: string): {
  /** The global chain verifies and the proof holds. */
  ok: boolean;

  chain: { ok: boolean; @minValue(0) count: int32; broken_at?: int32 };

  /** The bundle checked on its own: links from the first event, the package's events derived from it, and the seal's signature. */
  check: { ok: boolean; authenticated: boolean; events: int32[]; problem?: string };

  bundle: {
    package_id: string;
    segment: Record<unknown>[];
    seal: Record<unknown> | null;
    seal_evidence?: { public_key: string; rp_id: string; origins: string[] };

    /** Unsealed: the chain head when the bundle was made, which the segment must end at. Unauthenticated. */
    head?: { seq: int32; digest: string };
    witnessed: false;
    statement: "Local chain, not witnessed";
  };
} | ApiError;

/**
 * An audit export of a time window: the whole chain from its first event through the recording event of
 * the first valid seal covering the last event recorded in the window (or the chain head, unsealed), with
 * that seal and what checking its signature needs. The window is half open, by each event's recorded
 * time. Self contained like a package proof; refused (mixed-scope) on a shared chain.
 */
@route("/records/export")
@get
op recordsExport(
  /** Start of the window, inclusive, with its time zone. */
  @query from: utcDateTime,

  /** End of the window, exclusive, with its time zone. */
  @query to: utcDateTime,
): {
  /** The global chain verifies and the export holds. */
  ok: boolean;

  chain: { ok: boolean; @minValue(0) count: int32; broken_at?: int32 };

  /** The export checked on its own: links from the first event, the window's events derived from their times, and the seal's signature. */
  check: { ok: boolean; authenticated: boolean; events: int32[]; problem?: string };

  bundle: {
    window: { from: utcDateTime; to: utcDateTime };
    segment: Record<unknown>[];
    seal: Record<unknown> | null;
    seal_evidence?: { public_key: string; rp_id: string; origins: string[] };

    /** Unsealed: the chain head when the export was made, which the segment must end at. Unauthenticated. */
    head?: { seq: int32; digest: string };
    witnessed: false;
    statement: "Local chain, not witnessed";
  };
} | ApiError;

/** A budget as a figure carries it. `used` is absent when the budget's unit is not reported. */
model FigureSpend {
  budget_id: string;
  mode: "track" | "alert" | "hard-cap";
  unit: "minute" | "token" | "USD";
  limit: string;
  period: string;
  /** near only when the approved policy sets budget_near_percent; partial when some runs reported nothing. */
  state: "within" | "near" | "over" | "partial" | "not-reported";
  used?: string;

  /** Tokens: runs that reported no complete counts, so use is at least `used`. */
  @minValue(1) unreported_runs?: int32;
}

/** One budget and what it has used in its current rolling window. */
model BudgetStatus {
  budget: Budget;

  /** Used this window (settled at measured value, open reservations at full size); null when the unit is not reported. */
  used: float64 | null;

  /** Of that, what open reservations hold for runs not yet settled. */
  @minValue(0) in_flight: float64;

  /** Tokens: measured runs in the window that reported no complete counts. */
  @minValue(0) unreported_runs: int32;

  /** Where the rolling window starts. */
  since: utcDateTime;

  state: "within" | "near" | "over" | "partial" | "not-reported";
}

/**
 * Usage (plan task 5.2; specification 26): every budget and its use this window, the latest usage
 * records, and per runtime how many finished runs reported tokens, so missing telemetry reads as missing.
 */
@route("/usage")
@get
op usage(): {
  budgets: BudgetStatus[];
  records: Record<unknown>[];
  telemetry: { runtime: string; @minValue(0) runs: int32; @minValue(0) reported: int32 }[];

  /** The share of a limit at which a budget reads as near it, from the approved policy (budget_near_percent); null when unset. */
  near_share: float64 | null;
} | ApiError;

/** The viewing member, as the command layer knows them. */
model Caller {
  userName: string;
  memberId: string;
  orgId: string;
}

/** An administrative command and what it needs (specification 10.2). */
model AdminCommandInfo {
  name: string;
  label: string;
  signature: "direct" | "none";

  /** "member", or authorities joined by "+" (any member, or each listed authority). */
  need: string;
}

/**
 * Step 1 of an administrative command: the subject it would change, and a passkey challenge over it.
 * Step 2 sends the same payload with the signed assertion; the command runs only if it still matches.
 */
@route("/admin/commands/{name}/options")
@post
op adminCommandOptions(@path name: string, @body body: { payload?: Record<unknown> }): {
  subject_digest: Digest;
  options: Record<unknown>;
} | Refused;

@route("/admin/commands/{name}")
@post
op adminCommand(@path name: string, @body body: { payload?: Record<unknown>; assertion?: Record<unknown> }): Record<unknown> | Refused;

/** Administration: who is here, what is in force, and every command with the viewer's standing. */
@route("/admin")
@get
op admin(): {
  me: Caller;
  bootstrap: boolean;
  qualification: SignerQualification | null;
  members: Member[];
  projects: Project[];
  policy: PolicySet | null;

  /** The owner's signed default for what needs a passkey, which every project without its own is governed by (Nuclear-grade projects never are). Null until signed. */
  default_signing_policy: WorkspaceProjects.WorkspaceSigning | null;

  /**
   * The hardware attestation formats signing accepts now: the approved policy's, or Control Rod's
   * defaults while no policy has been approved, so a first proposal can start from what is in force.
   */
  hardware_formats_in_force: AttestationFormat[];

  commands: AdminCommandInfo[];
  actions: ActionDescriptor[];

  /** The floors in force: no person, decision or setting lifts them. */
  floors: { code: string; sentence: string; change: string }[];

  /** The organization's administrative records as they stand, for the forms to choose from (plan task 5.4). */
  registry: AdminRegistry;
} | ApiError;

/** Each Member's current qualification, passkeys, delegations, bindings, open change requests and budgets. */
model AdminRegistry {
  qualifications: RegistryQualification[];

  /** Each passkey's current state: every Member's for an administrator, otherwise the viewer's own. */
  credentials: RegistryCredential[];

  /** Every delegation, with whether it was revoked, and without its reason. */
  delegations: RegistryDelegation[];
  bindings: Record<unknown>[];

  /** Change requests waiting on approval. */
  change_requests: ChangeRequest[];
  budgets: Budget[];
}

/** A Member's current qualification as the forms show it: no license numbers and no reasons. */
model RegistryQualification {
  org_id: string;
  member_id: string;
  @minValue(1) version: int32;
  roles: string[];
  authorities: string[];
  grades: string[];
  disciplines: string[];
  revoked: boolean;
}

/** A delegation as the forms show it: who, what, when, and whether revoked; never its reason. */
model RegistryDelegation {
  id: string;
  org_id: string;
  from_member_id: string;
  to_member_id: string;
  role: string;
  project_id?: string;
  discipline?: string;
  starts_on: plainDate;
  ends_on: plainDate;
  revoked: boolean;
}

/** A passkey as the forms name it: its owner, when it was registered, and no attestation evidence. */
model RegistryCredential {
  id: string;
  org_id: string;
  member_id: string;
  credential_id: string;
  revoked: boolean;

  /** Whether it meets the hardware key floor under the policy in force now. */
  hardware: boolean;

  registered_at: utcDateTime;
}

/** One quarantine batch: what a SCRAM-stopped run reported in one completion, as digests. */
model ScramQuarantineBatch {
  @minValue(1) id: int32;
  reported: string;
  @minValue(0) output_count: int32;
  recorded_at: utcDateTime;
  outputs: { name: string; @pattern("^[0-9a-f]{64}$") sha256: string }[];
}

/** When a SCRAM was pulled, and once every run it reached has stopped, how long that took. */
model ScramTiming {
  pulled_at?: utcDateTime;

  /** Present once every run in scope has stopped: the stop latency (OV-12). */
  stopped?: {
    @minValue(0) ms_to_stop: int32;
    @minValue(0) runs: int32;
    at: utcDateTime;
  };
}

/** A SCRAM as presenting mode shows it: that it holds and over what, never its reason or runs. */
model ScramPresented {
  id: string;
  org_id: string;
  scope: "organization" | "project";
  project_id?: string;
  drill?: boolean;
}

/**
 * The SCRAMs in force in the viewer's organization (not yet restarted for their whole scope).
 * Presenting, each is a ScramPresented.
 */
@route("/scrams")
@get
op scrams(@query presenting?: boolean): {
  scrams: {
    scram: ScramEvent | ScramPresented;

    /** How many runs it stopped where they stood. */
    @minValue(0) run_count: int32;

    ...ScramTiming;
  }[];
  presenting?: boolean;
} | ApiError;

/**
 * What pulling SCRAM with this scope would stop now, by the pull's own selection: the runs running
 * (stopped where they stand) and queued (held). The pull selects again when it fires.
 * Presenting, only the counts.
 */
@route("/scrams/preview")
@get
op scramPreview(@query scope: "organization" | "project", @query project_id?: string, @query presenting?: boolean): {
  scope: "organization" | "project";
  project_id?: string;
  @minValue(0) running_count: int32;
  @minValue(0) queued_count: int32;

  /** The runs themselves; left out when presenting, where they would name restricted work. */
  running?: string[];
  queued?: string[];
  presenting?: boolean;
  counted_at: utcDateTime;
} | ApiError;

/** A SCRAM, the runs it stopped with their quarantine and reviews, and its restarts. */
@route("/scrams/{id}")
@get
op scram(@path id: string): {
  ...ScramTiming;
  scram: ScramEvent;
  runs: {
    run_id: string;
    role: RunRole;

    /** What the run worked on: a package, or a capture for intake. */
    subject: "package" | "capture";
    subject_id: string;
    discipline?: string;
    status: RunStatus;
    outcome_unknown: boolean;
    batches: ScramQuarantineBatch[];
    reviews: QuarantineReview[];
  }[];
  restarts: ScramRestart[];

  /** Every package the SCRAM reaches, so a staged restart names one it holds; lifted once a restart covers it. */
  packages: { id: string; title: string; discipline?: string; lifted: boolean }[];
} | ApiError;

/** Runs that are queued or running, across every package, for the floor and board. */
@route("/runs")
@get
op activeRuns(): Run[];

/** A bounded projection for the workspace. The title describes the run's recorded package revision. */
model ActiveRunSummary {
  ...PickProperties<Run, "id" | "package_id" | "package_revision" | "role" | "runtime" | "label" | "waiting_reason" | "waiting_cause" | "stop_requested_at">;
  status: "queued" | "running";

  /** The beginning of the recorded package title, bounded for the switcher. */
  @maxLength(120) title?: string;
}

@route("/runs/active")
@get
op activeRunSummaries(): ActiveRunSummary[] | Refused;

@route("/events")
namespace Events {
  /**
   * Up to 500 events in sequence order after `after`. With `before`, up to 500 events whose sequence
   * is below it, newest first; `before=0` reads the newest page.
   */
  @get op list(@query after?: int32, @query before?: int32): Event[];

  /** Server-sent events: one `event` message per appended entry. */
  @route("/stream") @get op stream(): {
    @header contentType: "text/event-stream";
    @body body: string;
  };

  /** Recomputes the hash chain and reports the first broken link, if any. */
  @route("/verify") @get op verify(): {
    ok: boolean;
    count: int32;
    broken_at?: int32;
  };
}

/** Run daemon API. Authenticated with the daemon token; it can never make a decision. */
@route("/runner")
@jsonSchema
namespace Runner {
  @extension("unevaluatedProperties", false)
  model NamedFile { name: string; content_base64: string; }

  @extension("unevaluatedProperties", false)
  model LogReply {
    /** End the agent process when the owner has requested a stop. */
    stop: boolean;
    lease_expires_at: utcDateTime;
  }

  @extension("unevaluatedProperties", false)
  model Job {
    run: Run;
    `package`?: WorkPackage;
    capture?: Capture;

    /** For a pre-check: only the deliverable and criteria, never the author's transcript. */
    inputs: NamedFile[];

    findings?: Finding[];

    /** Custody of this run: present the token on every log and completion. */
    claim: RunClaim;

    /** The artifact this run must launch, when one is pinned for its runtime and role. */
    runtime_pin?: RuntimePinRef;

    /**
     * What the run's agent actions may touch (plan task 6.1). The daemon derives every CLI setting
     * from it, checks it against `sandbox_policy_digest` and the run's recorded policy, and refuses
     * to launch an agent CLI without it.
     */
    sandbox_policy?: SandboxPolicy;

    sandbox_policy_digest?: Digest;

    /**
     * How hard the agent should think, as the person chose it for this run's role in New Work or the
     * project's settings. Sent only to a daemon that sets `supports_reasoning_effort` on its claim.
     * The daemon passes it to an agent CLI that has a flag for it, and ignores it for any other.
     * Absent: the agent CLI's own default.
     */
    reasoning_effort?: ReasoningEffort;
  }

  /** A reasoning effort an agent CLI can be asked for. Each CLI takes the levels it knows. */
  alias ReasoningEffort = "minimal" | "low" | "medium" | "high" | "xhigh" | "max";

  /** A claim on one run. Log posts renew the lease; a lapsed lease marks the run lost. */
  @extension("unevaluatedProperties", false)
  model RunClaim {
    token: string;
    lease_expires_at: utcDateTime;

    /** Post a log batch, even an empty one, at least this often. */
    heartbeat_seconds: int32;
  }

  /** What the control plane recorded for a completion. A repeat with the same key returns it again. */
  @extension("unevaluatedProperties", false)
  model CompletionReceipt {
    run_id: string;
    idempotency_key: string;
    status: RunStatus;
    outputs: Artifact[];
    received_at: utcDateTime;

    /** Set when the completion could not be applied; the run is then recorded failed with this reason. */
    refusal?: ApiError;
  }

  /** The daemon's probe of one runtime it found: whether it is ready for work, and why not. */
  @extension("unevaluatedProperties", false)
  model RuntimeStatus {
    runtime: string;
    ready: boolean;
    version?: string;

    @maxLength(300)
    reason?: string;

    /** The CLI could say whether a login is present. The probe never signs in. */
    login_checked: boolean;

    /** The executable the probe checked: its resolved path and SHA-256. Runs launch exactly this. */
    artifact?: RuntimeArtifact;

    /** Model names or aliases the daemon discovered for the CLI. */
    @maxItems(50)
    models?: RuntimeModel[];
  }

  /** A built-in agent CLI the daemon can check for a newer version. */
  union AgentId { "claude", "codex", "agy", "opencode", "grok" }

  /**
   * An agent CLI with a newer published version, as the daemon's check found it. The check runs
   * when the daemon starts and again when an agent CLI changes, never on a timer. The daemon runs
   * an update only when the person asks for it in the app (or runs `controlrod agents update`).
   */
  @extension("unevaluatedProperties", false)
  model AgentUpdate {
    agent: AgentId;
    @maxLength(60) name: string;
    /** The installed version: strict SemVer 2.0 without build metadata; `latest` is newer. */
    @maxLength(64) @pattern("^(0|[1-9]\\d{0,8})\\.(0|[1-9]\\d{0,8})\\.(0|[1-9]\\d{0,8})(-(0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)(\\.(0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*))*)?$") installed: string;
    /** The latest published version: strict SemVer 2.0 without build metadata. */
    @maxLength(64) @pattern("^(0|[1-9]\\d{0,8})\\.(0|[1-9]\\d{0,8})\\.(0|[1-9]\\d{0,8})(-(0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)(\\.(0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*))*)?$") latest: string;

    /**
     * True when the installed executable is npm's global copy of the agent's package, so
     * `npm install --global <package>@<latest>` updates it. The app builds that command itself from
     * a fixed package per agent and `latest`; no command text is reported or shown from the daemon.
     */
    npm_global?: boolean;

    /**
     * True when the daemon has an updater it can run for the copy it found: npm's for npm's global
     * copy, Homebrew's for a Homebrew copy, or the agent's own (`claude update`, `codex update`,
     * `grok update`, `opencode upgrade`). The app then offers an Update button.
     */
    can_update?: boolean;

    /** Why no command is offered, in a sentence. */
    @maxLength(300) note?: string;
    ...Record<never>;
  }

  /** What updating one agent did. */
  union AgentUpdateOutcome { "updated", "current", "failed", "manual" }

  /** One agent's update result: what happened, the version installed now, and one plain sentence. */
  @extension("unevaluatedProperties", false)
  model AgentUpdateResult {
    agent: AgentId;
    outcome: AgentUpdateOutcome;
    @maxLength(64) @pattern("^(0|[1-9]\\d{0,8})\\.(0|[1-9]\\d{0,8})\\.(0|[1-9]\\d{0,8})(-(0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)(\\.(0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*))*)?$") installed?: string;
    @maxLength(300) message?: string;
  }

  /** An agent update the daemon takes: agents by ID only; the daemon picks each command. */
  @extension("unevaluatedProperties", false)
  model AgentUpdateTask {
    @maxLength(64) @pattern("^[A-Za-z0-9_-]+$") id: string;
    @minItems(1) @maxItems(5) agents: AgentId[];
  }

  /**
   * Take the agent update the person asked for. The daemon asks only when it holds no run, after a
   * claim answer carried `X-Controlrod-Agent-Update: pending`. 204 when none waits.
   */
  @route("/agent-updates/take") @post op takeAgentUpdate(@body body: {}): AgentUpdateTask | {
    @statusCode _: 204;
  } | Refused;

  /** What the update did, agent by agent. Each agent was probed again before this is sent. */
  @route("/agent-updates/{id}/result") @post op agentUpdateResult(@path id: string, @body body: {
    @maxItems(5) results: AgentUpdateResult[];
  }): {
    @statusCode _: 204;
  } | Refused;

  /**
   * An agent found whose update check could not finish, with the installed version the daemon read
   * (strict SemVer, left out when unknown). The control plane keeps its earlier row for the agent
   * only while that row's installed version is this one, so a CLI updated since is never offered
   * an older version.
   */
  model UncheckedAgent {
    agent: AgentId;
    @maxLength(64) @pattern("^(0|[1-9]\\d{0,8})\\.(0|[1-9]\\d{0,8})\\.(0|[1-9]\\d{0,8})(-(0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)(\\.(0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*))*)?$") installed?: string;

    ...Record<never>;
  }
  @minLength(1)
  @maxLength(100)
  @pattern("^[a-zA-Z0-9._:/@-]+$")
  scalar RuntimeModel extends string;

  /**
   * A runtime's native executable and its SHA-256. A runtime whose npm launcher wraps a platform
   * binary with helper files (Codex) is identified by a digest over that whole platform directory.
   * Script launchers whose own digest would not identify what runs are refused.
   */
  @extension("unevaluatedProperties", false)
  model RuntimeArtifact {
    @maxLength(4096) path: string;
    digest: Digest;
  }

  /** The artifact a run must launch, from the pin for its runtime and role (specification 21). */
  @extension("unevaluatedProperties", false)
  model RuntimePinRef {
    runtime: string;
    digest: Digest;
    version?: string;
  }

  @route("/claim") @post op claim(@body body: {
    /** Runtimes ready for work. The control plane picks only from these. */
    runtimes: string[];

    /**
     * The claim exchange version the daemon speaks: the Job it can read. Absent means 1. The control
     * plane refuses a daemon older than the jobs it hands out (409 daemon-outdated) and says what to do.
     */
    @minValue(1) claim_protocol?: int32;

    runtime_status?: RuntimeStatus[];

    /** Required to claim an author run with a checkout binding; omitted means unsupported. */
    supports_checkouts?: boolean;

    /** The daemon reads `reasoning_effort` on a job; omitted means it does not, and none is sent. */
    supports_reasoning_effort?: boolean;

    /** Provider CLI probes for Settings. Output of a status command is not included. */
    subscription_report?: ControlRod.Api.SubscriptionReport;

    /** Usage-limit readings the agent CLIs reported. No token is read to get them. */
    usage_limits?: ControlRod.Api.UsageLimitsReport;

    /** The longest a run lasts in the daemon (its timeout and graceful stop ladder), in whole seconds rounded up. Sizes budget reservations. */
    @minValue(1) run_ceiling_seconds?: int32;

    /** Agent CLIs with a newer version, from the daemon's startup check. Empty when every agent is current. */
    @maxItems(10) agent_updates?: AgentUpdate[];

    /**
     * Agents found whose check could not finish (the registry did not answer, or the CLI gave no
     * strict version). Sent with `agent_updates`; the control plane keeps its earlier row for each
     * only while the installed version is unchanged.
     */
    @maxItems(10) agent_updates_unchecked?: UncheckedAgent[];

    /**
     * The daemon runs agent updates the person asks for in the app. Only then does the control
     * plane hold new runs while an update waits, and say so on its 204 answer.
     */
    supports_agent_update?: boolean;
  }): Job | {
    @statusCode _: 204;

    /** "pending" when an agent update waits for this daemon to be between runs. */
    @header("X-Controlrod-Agent-Update") agentUpdate?: "pending";
  } | Refused;

  @route("/runs/{id}/log") @post op log(@path id: string, @body body: {
    claim_token: string;
    lines: string[];
    label?: string;

    /** The spawn receipt, sent until the control plane has recorded it. */
    receipt?: OwnershipReceipt;

    /** Normalized events since the last post. */
    @maxItems(500) events?: NormalizedEvent[];

    /**
     * How many of this run's events the daemon had delivered before this batch. The control plane
     * keeps each event once by its index, so a batch resent after an upload whose answer was lost
     * is not recorded twice.
     */
    @minValue(0) events_from?: int32;

    /**
     * What the run's agent connected to, sent once after the run's agent has stopped and the daemon's
     * egress filter has stopped. Author runs only. An identical resend is accepted; a different one
     * is refused. The control plane puts it on the run's event chain as run.egress.
     */
    egress?: RunEgress;
  }): LogReply | Refused;

  /**
   * After a restart the daemon reports, from its retained receipts, runs whose process it found gone
   * (or stopped, after verifying the receipt). The control plane settles their unknown outcome.
   */
  @route("/runs/{id}/evidence") @post op evidence(@path id: string, @body body: {
    claim_token: string;
    receipt: OwnershipReceipt;

    /** process-gone: the run's processes are gone. processes-remain: some are still running and would not stop. */
    observation: "process-gone" | "processes-remain";
  }): {
    run_id: string;
    reconciled: boolean;
  } | Refused;

  @extension("unevaluatedProperties", false)
  model Completion {
    claim_token: string;

    /** Chosen by the daemon once per completion and kept across retries. */
    @minLength(8)
    @maxLength(100)
    idempotency_key: string;

    /** "stopped" only after the owner asked to stop the run. */
    status: "succeeded" | "failed" | "stopped";
    error?: string;
    trace?: ExecutionTrace;
    outputs: NamedFile[];
    `package`?: WorkPackage;
    verification?: VerificationRecord;

    /** The daemon's signed statement for a counted pre-check. Absent for other runs. */
    attestation?: RunAttestation;

    criterion_results?: ControlRod.Preparation.CriterionResultSubmission;

    /** The run's spawn receipt, so it is on record even if no log post carried it. */
    receipt?: OwnershipReceipt;

    /**
     * What proves the run's processes ended: cgroup (its scope is empty), process-group (the
     * leader and its group are gone; a process that left the group is not seen) or none (no
     * process was started). Absent means no proof: a failed or stopped run then keeps an unknown
     * outcome.
     */
    containment?: "cgroup" | "process-group" | "none";

    /** Why a failed or stopped run ended, from the daemon's own error values. Absent when it could not place it. */
    failure_kind?: ControlRod.Records.FailureKind;

    /** The project's tests as the daemon ran them after a successful author run in a checkout. */
    tests?: ControlRod.Records.TestRun;

    /**
     * Events no log post delivered (the last upload failed), carried by the completion, which the
     * daemon retries until it is recorded. Indexed from events_from like a log batch.
     */
    @maxItems(500) events?: NormalizedEvent[];

    @minValue(0) events_from?: int32;
  }

  @route("/runs/{id}/complete") @post op complete(@path id: string, @body body: Completion): CompletionReceipt | Refused;
}

/** Human-only manual preparation. Enrollment is explicitly enabled by the owner. */
@route("/packages/{id}/preparation")
namespace Preparations {
  @post op enroll(@path id: string, @body body: ControlRod.Preparation.PreparationEnrollment): ControlRod.Preparation.PreparationView | Refused;
  @get op read(@path id: string): ControlRod.Preparation.PreparationView | Refused;
  @put op edit(@path id: string, @header("If-Match") ifMatch: string, @body body: ControlRod.Preparation.PreparationContent): ControlRod.Preparation.PreparationView | Refused;
  @route("/resolutions") @post op resolve(@path id: string, @header("If-Match") ifMatch: string, @body body: ControlRod.Preparation.ResolutionRequest): ControlRod.Preparation.PreparationView | Refused;
  @route("/basis/refresh") @post op refreshBasis(@path id: string, @header("If-Match") ifMatch: string): ControlRod.Preparation.PreparationView | Refused;
  @route("/confirm/options") @post op confirmOptions(@path id: string, @body body: ControlRod.Preparation.ConfirmationOptionsRequest): ControlRod.Preparation.ConfirmationOptions | Refused;
  @route("/confirm") @post op confirm(@path id: string, @body body: ControlRod.Preparation.ConfirmationRequest): { @statusCode _: 201; @body confirmation: ControlRod.Preparation.RequirementsConfirmation; } | Refused;
  @route("/history") @get op history(@path id: string, @query before?: int32, @query limit?: int32): ControlRod.Preparation.PreparationHistory | Refused;
}

/** Narrow broker credentials only. No public grant issuance or native dispatch. */
@route("/runner/preparation-grants/{id}")
namespace PreparationGrantBroker {
  @route("/begin") @post op begin(@path id: string, @header("Authorization") grantAuthorization: string, @body body: ControlRod.Preparation.PreparationGrantIntent): ControlRod.Preparation.PreparationUsePermit | Refused;
  @route("/finalize") @post op finalize(@path id: string, @header("Authorization") grantAuthorization: string, @body body: ControlRod.Preparation.PreparationUseFinalize): ControlRod.Preparation.PreparationUseReceipt | Refused;
}
@route("/packages/{packageId}/preparation-grants/{id}/revoke") @post
op revokePreparationGrant(@path packageId: string,@path id: string): {revoked: boolean} | Refused;

@route("/repos")
namespace Repos {
  model LocalRepoInfo {
    name: string;
    path: string;
    branch: string;
    remote_url: string | null;
    dirty: boolean;
  }

  model GithubRepoInfo {
    name_with_owner: string;
    default_branch: string;
    is_private: boolean;
    url: string;
    updated_at: string;
  }

  model ReposResponse {
    workspace_root: string;
    local: LocalRepoInfo[];
    github: GithubRepoInfo[];
    github_error: string | null;
  }

  enum MaterializeStrategy {
    worktree: "worktree",
    freshClone: "fresh-clone",
    branch: "branch",
  }

  model MaterializeRepoRequest {
    repo: string;
    branch: string;
    base_branch?: string;
    strategy?: MaterializeStrategy;
    workspace_root?: string;
    mode?: "software" | "capital-projects";
  }

  model MaterializeRepoResult {
    ok: boolean;
    strategy: MaterializeStrategy;
    mode?: "software" | "capital-projects";
    repo: string;
    branch: string;
    local_path: string;
    /** The base clone the worktree belongs to, which removing the worktree names. */
    repo_path?: string;
    scaffolded_dirs?: string[];
  }

  model CheckpointRequest {
    repo_path: string;
    label?: string;
    workspace_root?: string;
  }

  model CheckpointResult {
    ok: boolean;
    ref: string;
    commit_sha: string;
    tree_sha: string;
  }

  model RemoveWorktreeRequest {
    worktree_path: string;
    repo_path: string;
    workspace_root?: string;
    force?: boolean;
  }

  model RemoveWorktreeResult {
    ok: boolean;
    removed: string;
  }

  @get op list(@query workspace_root?: string): ReposResponse | Refused;
  @route("/materialize") @post op materialize(@body body: MaterializeRepoRequest): MaterializeRepoResult | Refused;
  @route("/checkpoint") @post op checkpoint(@body body: CheckpointRequest): CheckpointResult | Refused;
  @route("/remove") @post op remove(@body body: RemoveWorktreeRequest): RemoveWorktreeResult | Refused;
}

