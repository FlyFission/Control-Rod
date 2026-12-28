/**
 * The command catalog (specification 10.2): every controlled write the API performs today, by name.
 * The executor refuses names not listed here, and a test checks that every listed command is used
 * and every used command is listed. Columns follow the specification: who may issue it, how it is
 * signed (Direct, Absorbed or None), and the catalog row it implements.
 */
export type Principal = "member" | "agent-via-daemon" | "system" | "member-or-system";
export type Signature = "direct" | "absorbed" | "none";

interface Entry {
  principal: Principal;
  signature: Signature;
  /** The specification 10.2 row, or "operational" for session and challenge bookkeeping. */
  spec: string;
  /**
   * Whether the command may change markings ("write") or reads lanes to disclose content ("read").
   * The executor takes the marking graph lock first for these, so every command acquires it before
   * any row lock and none can deadlock on it (services/api/src/markings.ts).
   */
  markings?: "write" | "read";
}

const entry = (principal: Principal, signature: Signature, spec: string, markings?: "write" | "read"): Entry =>
  ({ principal, signature, spec, ...(markings ? { markings } : {}) });

export const COMMANDS = {
  "chat.private": entry("member-or-system", "none", "operational"),
  // Authentication bookkeeping. Credential registration is a 10.2 row; the rest is operational.
  "auth.challenge-issue": entry("member-or-system", "none", "operational"),
  "auth.challenge-consume": entry("member-or-system", "none", "operational"),
  "auth.register-credential": entry("member", "none", "Register authenticator credential"),
  "auth.record-assertion": entry("member", "none", "operational"),
  "auth.setup-owner": entry("member", "none", "operational"),
  "auth.session-start": entry("member", "none", "operational"),
  "auth.session-end": entry("member", "none", "operational"),
  "auth.session-end-all": entry("member", "none", "operational"),
  "auth.session-touch": entry("member", "none", "operational"),

  // Work.
  "capture.create": entry("member", "none", "Capture", "write"),
  "capture.classify": entry("member", "none", "Classify lane", "write"),
  "capture.dismiss": entry("member", "none", "Dismiss capture", "write"),
  "draft.edit": entry("member", "none", "Edit draft", "write"),
  "output.record-mismatch": entry("system", "none", "Submit output (integrity record)"),
  "run.claim": entry("agent-via-daemon", "none", "Claim", "read"),
  "run.claim-failed": entry("agent-via-daemon", "none", "Claim (a queued run that cannot be handed out fails with its reason)", "read"),
  "run.log": entry("agent-via-daemon", "none", "Submit output (run log)"),
  "run.complete": entry("agent-via-daemon", "none", "Submit output, submit pre-check", "write"),
  "run.record-refused": entry("agent-via-daemon", "none", "Submit output (refused completion record)"),
  "daemon.enroll-first-key": entry("agent-via-daemon", "none", "Enroll daemon signing key (first use)"),
  "run.sweep-lost": entry("system", "none", "Sweep lost"),
  "run.reconcile-evidence": entry("agent-via-daemon", "none", "Reconcile (daemon restart evidence)"),
  "run.reconcile": entry("member", "direct", "Reconcile"),
  "run.requeue": entry("member", "none", "Requeue", "read"),
  "run.answer-question": entry("member", "none", "Answer an agent's question (starts its next run)", "read"),
  "run.follow-up": entry("member", "none", "Send a note to a running agent (starts its next run)", "read"),
  "run.answer-question-by-policy": entry("system", "none", "Answer an agent's question with its own recommendation once nobody answered in time (starts its next run)", "read"),
  "run.stop": entry("member", "none", "Stop run"),
  "run.override-independence": entry("member", "direct", "Override independence"),
  "check.request": entry("member", "none", "Request checker attempt"),
  "check.recheck-override": entry("member", "direct", "Override a sticky checker fail"),
  "runtime.report-status": entry("agent-via-daemon", "none", "Probe runtime"),
  "runtime.report-agent-updates": entry("agent-via-daemon", "none", "Probe runtime (agent updates)"),
  "runtime.request-agent-update": entry("member", "none", "Request an agent CLI update (an administrator; runs between runs)"),
  "runtime.cancel-agent-update": entry("member", "none", "Withdraw a waiting agent CLI update"),
  "runtime.take-agent-update": entry("agent-via-daemon", "none", "Take a requested agent CLI update"),
  "runtime.report-agent-update-result": entry("agent-via-daemon", "none", "Report an agent CLI update's result"),
  "usage.pause-provider": entry("member", "none", "Pause new runs on a provider (administrator)"),
  "usage.unpause-provider": entry("member", "none", "Resume a paused provider (administrator)"),
  "setup.record": entry("member", "none", "Record agent setup (seats and check-in)"),
  "decision.apply": entry("member", "direct", "Release; Verdict", "write"),
  "package.open-pr": entry("system", "none", "Record a draft pull request attempt for accepted work", "read"),
  "capture.from-issue": entry("member", "none", "Bring in a GitHub issue as an unclassified card"),
  "package.land-undo": entry("member", "none", "Take accepted work that landed in a local repository back out with a new commit"),
  "package.tidy": entry("member", "none", "Remove a finished card's worktree folder after saving its files as a checkpoint"),
  "package.fixup": entry("member", "none", "Start a follow-up card that fixes an accepted card's failing pull request checks or answers its review comments"),
  "package.redo": entry("member", "none", "Start a card that makes a conflicting pull request's change again on the latest code"),
  "verification.record-person": entry("member", "direct", "Record person verification"),

  // Preparation.
  "preparation.enroll": entry("member", "none", "Enroll, edit, resolve preparation", "write"),
  "preparation.edit": entry("member", "none", "Enroll, edit, resolve preparation", "write"),
  "preparation.resolve": entry("member", "none", "Enroll, edit, resolve preparation", "write"),
  "preparation.refresh-basis": entry("member", "none", "Enroll, edit, resolve preparation", "write"),
  "preparation.confirm": entry("member", "direct", "Confirm requirements"),

  // Startup data changes after migrations.
  "migration.backfill-tenancy": entry("system", "none", "Migration data change (ownership, members, credential records)"),
  "migration.backfill-checker-attempts": entry("system", "none", "Migration data change (checker attempts)"),

  // Administration (specification 10.2; services/api/src/admin.ts). A passkey stays on what protects
  // approval; project, folder, budget, member suspend/remove and delegation revoke are the owner's press
  // ("none"), and a passkey sent with one is still verified and recorded.
  "admin.org-create": entry("member", "direct", "Create organization"),
  "admin.member-enroll": entry("member", "direct", "Enroll Member"),
  "admin.member-invite": entry("member", "direct", "Enroll Member (new invitation)"),
  "admin.member-suspend": entry("member", "none", "Suspend Member"),
  "admin.member-reactivate": entry("member", "direct", "Suspend Member (reversal)"),
  "admin.member-remove": entry("member", "none", "Remove Member"),
  "admin.credential-revoke": entry("member", "direct", "Revoke authenticator credential"),
  "admin.qualification-issue": entry("member", "direct", "Issue SignerQualification"),
  "admin.qualification-revoke": entry("member", "direct", "Revoke SignerQualification"),
  "admin.delegation-create": entry("member", "direct", "Delegate"),
  "admin.delegation-revoke": entry("member", "none", "Revoke delegation"),
  "admin.project-create": entry("member", "none", "Create project"),
  "admin.project-update": entry("member", "none", "Update or archive a workspace project (a press)"),
  "admin.project-update-signed": entry("member", "direct", "Set mode, default rigor, lanes, overlays"),
  "admin.project-set-autonomy": entry("member", "direct", "Set autonomy level"),
  "admin.project-set-signing-policy": entry("member", "direct", "Choose what needs a passkey"),
  "admin.default-signing-policy": entry("member", "direct", "Choose the default for what needs a passkey"),
  "admin.project-repoint": entry("member", "none", "Point a project at its repository folder"),
  "admin.repo-folders": entry("member", "none", "Choose Repo folders"),
  "admin.repo-bind": entry("member", "none", "Bind repository"),
  "admin.repo-unbind": entry("member", "none", "Unbind repository"),
  "admin.policy-propose": entry("member", "none", "Change policy set (proposal)"),
  "admin.policy-approve": entry("member", "direct", "Change policy set"),
  "admin.runtime-pin": entry("member", "direct", "Pin runtime"),
  "admin.daemon-enroll-key": entry("member", "direct", "Enroll daemon signing key"),
  "admin.daemon-retire-key": entry("member", "direct", "Retire daemon signing key"),
  "admin.scram-pull": entry("member", "none", "SCRAM (one press; signed when a passkey comes with it)"),
  "admin.scram-review": entry("member", "direct", "SCRAM (quarantine review)"),
  "admin.scram-restart": entry("member", "direct", "SCRAM (staged restart)"),
  "admin.runtime-rollback": entry("member", "direct", "Pin runtime (rollback)"),
  "admin.marking-propose": entry("member", "none", "Lower or declassify lane (change request)", "write"),
  "admin.marking-approve": entry("member", "direct", "Lower or declassify lane (approval)", "write"),
  "admin.budget-set": entry("member", "none", "Set budget"),
  "admin.chain-seal": entry("member", "direct", "Seal chain"),

  // Grants.
  "grant.issue": entry("system", "none", "Grant issue"),
  "grant.begin-use": entry("agent-via-daemon", "none", "Grant begin use"),
  "grant.finish-use": entry("agent-via-daemon", "none", "Grant finalize use"),
  "grant.revoke": entry("member-or-system", "none", "Grant revoke"),

  // Declarative workflow specs & custom packs.
  "workflow.spec-save": entry("member", "none", "Save declarative workflow spec"),
  "workflow.pack-save": entry("member", "none", "Save custom workflow pack"),
} as const satisfies Record<string, Entry>;

export type CommandName = keyof typeof COMMANDS;
