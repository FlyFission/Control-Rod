/**
 * Refusals teach (workbench specification WB-03; plan task 1.11). Every reason code the API or the
 * kernel can answer with has a sentence a person can read and the one fact that would change the
 * answer. Floors (specification 11.2) are marked: no person, decision or setting lifts them.
 * A test reads every `new Refusal(...)` in the source and every kernel reason code, and fails when
 * one is missing here.
 */
export interface Reason {
  /** What happened, in words. */
  sentence: string;
  /** The one fact that would change the answer. For a floor, why nothing will. */
  change: string;
  /** Set for the floors of specification 11.2. */
  floor?: true;
}

import { STICKY_FAIL_CHANGE, STICKY_FAIL_REASON } from "./checker-attempts.js";

const r = (sentence: string, change: string): Reason => ({ sentence, change });
const floor = (sentence: string, change: string): Reason => ({ sentence, change, floor: true });

export const REASONS: Record<string, Reason> = {
  // Floors (specification 11.2). Each is fail closed.
  "not-human": floor("Only a person may take this action; an agent or a daemon never decides, clears, sets policy or approves its own baseline.", "Nothing changes this; a person signed in with a passkey must take the action."),
  "not-independent": floor("The checker is the author or shares the author's baseline, so the check would not be independent.", "Assign a checker with a different baseline, or have a qualified person sign an override for a shared runtime."),
  "hardware-key-required": floor("This decision needs a credentialed person signing with a hardware backed key, and the passkey used has no attestation from an approved hardware authenticator.", "Enroll an attested hardware security key from the organization's approved list and sign with it."),
  "lane-local-only": floor("Restricted work runs only on local runtimes.", "Nothing changes this for restricted work; run it on a local runtime."),
  "sealed-no-auto-merge": floor("A sealed deliverable is never merged automatically.", "A qualified person must clear and apply the change by hand."),
  "autonomy-floor": floor("Autonomy level 4 is never permitted.", "Nothing changes this; choose level 3 or lower."),

  // Kernel reason codes (kernel/src/decision.rs).
  "not-implemented": r("The kernel has no rule for this request yet, so it refuses rather than guess.", "This needs a reviewed kernel change that adds the rule."),
  "policy-error": r("A policy failed to evaluate, so the request was refused rather than allowed by mistake.", "Fix the policy so it evaluates; the request can then be tried again."),
  forbidden: r("A floor or policy forbids this request.", "Only a change to the governing policy, made by its own signed process, could allow it."),
  unsigned: r("This needs a verified passkey signature over the exact digest on record, and none was given.", "Sign the request with your passkey over the version you reviewed."),
  "wrong-state": r("The work is not in a state this action applies to.", "Wait for the work to reach the step this action belongs to, or choose the action for its current step."),
  "missing-pre-check": r("Acceptance was asked for before any pre-check exists.", "Let the agent pre-check finish, then decide."),
  "reason-required": r("This action needs a written reason.", "Write why, then try again."),

  // The card terminal (card-terminals.ts).
  "no-card-folder": r("This card has no folder of its own, so a terminal has nowhere to open.", "Cards made on a repository get their own folder; add the work from the repository prompt."),
  "card-folder-gone": r("This card's folder is no longer there.", "It may have been removed after the work was accepted; open a terminal from a card whose folder still exists."),
  "card-folder-moved": r("This card's folder now leads somewhere else through a link.", "Open a terminal of your own in the folder you mean; Control Rod opens only the card's real folder."),
  "no-question": r("This card is not waiting on that question any more.", "Open the card to see where it stands now."),
  "terminal-busy": r("The terminal is not taking input yet.", "Wait for the running command to finish or stop it with Ctrl+C, then type again."),
  "terminal-ended": r("This terminal has ended.", "Press Start again to open a new one in the card's folder."),
  "terminal-unsupported": r("The card terminal runs on macOS and Linux for now.", "Use a terminal of your own in the card's folder."),
  "too-many-terminals": r("Too many terminals are open at once.", "End a terminal you no longer need, then try again."),
  "daemon-missing": r("The run daemon's program was not found, so a terminal cannot start.", "Run controlrod doctor, or reinstall Control Rod."),

  // Sessions, passkeys and requests.
  "signed-out": r("You are not signed in.", "Sign in with your passkey."),
  unauthorized: r("This route is for the runner daemon and needs its token.", "Call it from the daemon, which holds the token."),
  "cross-origin": r("The request did not come from the Control Rod app, so it was refused to protect your session.", "Make the change from the Control Rod app itself."),
  "invalid-host": r("The request Host header is not an allowed local or configured Control Rod host, so it was refused to guard against DNS rebinding.", "Open Control Rod on localhost or add your host to CONTROLROD_ALLOWED_HOSTS."),
  "not-a-member": r("This passkey belongs to no member of the organization.", "Ask an administrator to enroll you, then register with their invitation."),
  "not-registered": r("No passkey is registered yet.", "Register a passkey first."),
  "registration-refused": r("The passkey registration was refused.", "Register again with an administrator's invitation, or add a passkey to your own account by signing with one you hold."),
  "invitation-invalid": r("The invitation is not valid: it was used, voided or has expired.", "Ask an administrator for a new invitation."),
  "own-account-only": r("You can add a passkey only to your own account.", "Ask an administrator to invite the other person; they register their own passkey."),
  "setup-code": r("The first passkey needs the one-time setup code Control Rod printed when it started.", "Type the code from the terminal, or from the file setup-code in Control Rod's folder."),
  "sign-in-link-expired": r("This sign-in link has expired or was already used.", "Run controlrod open again in a terminal on this Mac."),
  "no-passkey": r("Your account has no usable passkey, so a session cannot start.", "Run controlrod passkey add in a terminal on this Mac to register one."),
  "step-up-required": r("Adding a passkey needs a signature from a passkey you already hold.", "Sign with your existing passkey first."),
  "step-up-failed": r("That signature did not come from a passkey on your account.", "Sign with one of your own registered passkeys."),
  "signature-required": r("This command needs your passkey, and no passkey signature came with it.", "Sign it with your passkey."),
  "passkey-expired": r("The passkey prompt this signature answers has expired or was already used.", "Try again. Each try asks your passkey to sign a fresh prompt."),
  "passkey-unknown": r("The passkey that signed is not registered here, or it has been revoked.", "Sign with a passkey that is still registered to your account."),
  "passkey-other-person": r("The passkey that signed belongs to someone else.", "Sign with a passkey registered to your own account."),
  "passkey-origin": r("The passkey signed for a different web address from this Control Rod.", "Open Control Rod at the address it gave when it started, then sign again."),
  "passkey-counter": r("The passkey's use count did not go forward. A passkey that was copied to another device can do this.", "If you did not expect this, revoke that passkey and sign with another one. If you did, sign again."),
  "passkey-overtaken": r("Another signature from the same passkey was accepted while this one was being checked.", "Check whether the other one did what you wanted. If not, sign again."),
  "passkey-not-verified": r("The passkey did not confirm it was you with a fingerprint, face or PIN.", "Try again, and confirm with your fingerprint, face or PIN when asked."),
  "passkey-bad-signature": r("The passkey signature did not check out.", "Try again. If it keeps failing, sign with another passkey registered to you."),
  "signature-mismatch": r("The signature does not cover this exact request.", "Request a fresh prompt for the request as it now stands and sign that."),
  "signature-revoked": r("The passkey that signed this is no longer valid.", "Sign with a passkey that is still registered to you."),
  "policy-required": r("Control Rod takes this step on its own only when your signing settings let it.", "Take the step yourself, or change what needs your passkey in Setup."),
  "policy-signature-revoked": r("The passkey that signed your signing settings is no longer valid.", "Choose what needs your passkey again in Setup, with a passkey that is still registered to you."),
  "precondition-required": r("This edit must say which version it started from.", "Send the draft's current ETag in If-Match; the app does this when you edit from the page."),
  stale: r("The record changed since you opened it.", "Reload, review the current version and save again."),
  changed: r("The package changed since you opened it.", "Reload and review the current version before deciding."),
  conflict: r("That already exists.", "Use the existing record, or choose a different name or id."),
  invalid: r("The request is missing something or has a value outside what is allowed.", "Correct the field named in the message and send it again."),
  "not-found": r("Nothing by that id exists here.", "Check the id, or reload to see what exists now."),
  "reference-missing": r("Something this refers to does not exist in your organization.", "Create or choose an existing record to refer to."),
  "too-large": r("What was sent is over the size limit.", "Send a smaller file or split it."),
  "too-many-attachments": r("A capture carries more attachments than the limit.", "Attach fewer files, or send them in more than one capture."),
  "not-json": r("The request body is not JSON that Control Rod can read.", "Send the JSON the message describes."),
  "too-many-lines": r("Too many log lines were sent in one batch.", "Send the log in smaller batches."),
  "duplicate-output": r("Two outputs have the same name.", "Give each output a unique name."),

  // Members, authority and administration.
  "member-inactive": r("Your membership is not active.", "An administrator must reactivate your membership."),
  "member-not-active": r("That member is not active.", "An administrator must reactivate them first."),
  "member-retired": r("A removed member stays removed.", "Enroll the person again as a new member."),
  "member-has-passkey": r("This member already has a passkey; invitations are only for a first passkey.", "The member adds more passkeys themselves, signing with one they hold."),
  "authority-missing": r("Your qualification does not include the authority this needs.", "An administrator must issue you a qualification with that authority."),
  "qualification-missing": r("Your qualification does not cover this signature.", "Have your qualification reissued with the role, grade, discipline or license the message names."),
  "role-missing": r("You can delegate only a role you hold.", "Hold the role yourself first, or ask someone who holds it to delegate."),
  "discipline-missing": r("You can delegate only within a discipline you hold.", "Choose a discipline your qualification includes."),
  "invalid-dates": r("A delegation must run forward from its start, for at most a year.", "Choose an end date after the start and within a year of it."),
  "already-revoked": r("This is already revoked.", "Nothing to do; it no longer grants anything."),
  "last-administrator": r("This would leave the organization with no active administrator.", "Give another member administrator authority first."),
  "bootstrap-authorities": r("The first qualification must carry both administrator and policy authority.", "Include both; only a member holding them can issue anyone else a qualification."),
  "last-qualification-issuer": r("This would leave no active member with both administrator and policy authority, and only such a member can issue qualifications.", "Issue another active member a qualification with both administrator and policy authority first."),
  "last-credential": r("This is the member's last usable passkey.", "Add another passkey before revoking this one."),
  "multi-organization-later": r("Control Rod runs one organization until the multi-organization phase.", "Nothing changes this before that phase."),
  "autonomy-ceiling": r("The organization's policy caps autonomy below the level asked for.", "Ask a person with policy authority to raise the ceiling through a policy change request."),
  "unknown-setting": r("That policy setting is not one Control Rod understands.", "Use one of the settings the policy page lists."),
  "invalid-setting": r("That policy setting has an invalid value.", "Use a value the setting allows."),
  "unknown-theme": r("Only bundled office themes can be selected.", "Pick one of the themes in the list."),
  "not-proposed": r("This change request is no longer open.", "Propose a new change request."),
  "proposal-mismatch": r("The proposal no longer matches the digest it was proposed with.", "Propose the change again."),

  // Workspace project preferences and archive.
  "mode-immutable": r("The project's engineering mode is fixed after creation.", "Create a project in the engineering mode you need."),
  "pending-signatures": r("Work in this project is waiting for verification or signature.", "Resolve the outstanding reviews before archiving the project."),
  "practice-only": r("The practice agents work only on the practice project.", "Pick a real agent for this project, or try the practice run from Setup."),
  "practice-fixed": r("The practice project keeps its sample, its agents and its settings.", "Make a project of your own for real work."),
  "practice-not-started": r("There is no practice project yet.", "Start the practice run from Setup. It needs your passkey, as any new project does."),

  // Markings and disclosure.
  "lowering-needs-change-request": r("Lowering a data lane is a declassification.", "Propose a declassification; a person with lane authority approves it with a passkey."),
  "not-lower": r("A declassification only lowers a lane, and this one would not.", "Choose a lane less sensitive than the current one."),
  "marking-changed": r("The marking changed after the change request named its version.", "Propose the declassification again for the current version."),
  "impact-changed": r("What depends on this changed after the change request listed it.", "Propose the declassification again so the impact list is current."),
  "publishing": r("A draft pull request is being opened for this card right now, and its lane cannot be raised while that may still send.", "Wait a minute and raise the lane again; if the pull request opened, close it and delete its branch on GitHub."),
  "provenance-cycle": r("Two packages would each draw on the other, so a change to either one's lane could never settle.", "Remove one of the two citations, so only one package draws on the other."),
  "unclassified-source": r("A source has no classified data lane, so nothing derived from it may use it yet.", "Have a person with lane authority classify the source first."),
  "mixed-lane-export": r("The export's lane does not cover every part it would carry.", "Export at a lane at least as sensitive as every part, or leave the more sensitive parts out."),

  // Packages, dependencies and runs.
  "unknown-dependency": r("This package depends on a package that does not exist.", "Name an existing package, or remove the dependency."),
  "invalid-dependency": r("This dependency is not allowed: a package cannot wait on itself, and two packages cannot wait on each other.", "Remove the dependency that closes the loop."),
  "invalid-setup": r("This setup could not be saved: it names an agent Control Rod does not know, lists one twice, or leaves out when to check with you.", "Choose each agent once and answer when we should check with you, then press Looks right."),
  "preparation-edit-required": r("This package is under preparation, so its contract and criteria are edited together there.", "Edit it from the preparation view."),
  "outcome-unknown": r("This run's outcome is unknown: its process may still be running somewhere.", "Restart the daemon so it can report from its receipt, or reconcile the run with your passkey and a reason."),
  "not-unknown": r("This run's outcome is not unknown, so there is nothing to reconcile.", "Requeue or review the run instead."),
  "superseded": r("A later attempt of this run has started, so this attempt can no longer report.", "Nothing to do; the later attempt carries the work."),
  "receipt-mismatch": r("The spawn receipt does not match the one on record for this run.", "Report from the daemon that started the run, with its own receipt."),
  "artifact-not-qualified": r("No passing probe has seen this runtime artifact, so it cannot be pinned.", "Install that version and let a daemon probe it ready, then pin it."),
  "no-pin": r("Nothing is pinned for this runtime and role.", "Pin a version first."),
  "no-previous-pin": r("There is no earlier pin to roll back to.", "Pin the version you want directly."),
  "scram-stopped": r("SCRAM has stopped this work; nothing in its scope is claimed, requeued or released.", "A person with administrator authority restarts it, signed, once its quarantine is reviewed and no outcome is unknown."),
  "scram-quarantined": r("SCRAM stopped this run, so what it reported is quarantined: kept privately with its digests and never applied.", "A person reviews the quarantined run, signed, and decides to discard or retain it."),
  "quarantine-changed": r("The stopped run reported more after you looked, so your signature does not cover it.", "Look at the run again and sign for every batch it has now."),
  "pin-changed": r("The pins changed after you looked, so the rollback you signed no longer describes what would happen.", "Look at the Roster again and sign the rollback it shows now."),
  "not-in-scope": r("That package or discipline is not in what this SCRAM holds.", "Choose a package it holds, or a discipline one of them records."),
  "mixed-scope": r("This installation records more than one organization in one chain, so a proof from it cannot be exported yet.", "Verify the record on the Records page; exportable proofs need a chain per organization."),
  "cap-unenforceable": r("A hard cap needs a unit Control Rod can reserve before work starts, and only minutes of agent run time can be.", "Cap minutes of run time, or track or alert on tokens or money instead."),
  "head-mismatch": r("The event you would seal is not the one recorded at that position.", "Reload the Records page and seal the chain as it stands now."),
  "restart-blocked": r("This restart is not safe yet: something in its scope is still running, has an unknown outcome, or has unreviewed quarantine.", "Reconcile or review what the message lists, then restart."),
  "already-restarted": r("Everything this SCRAM stopped has already been restarted.", "Nothing to do."),
  "already-reviewed": r("This quarantined run has already been reviewed.", "Nothing to do."),
  "still-running": r("This run has not stopped yet.", "Review it once it has stopped."),
  "not-requeueable": r("This run cannot be requeued in its current state.", "Only a failed, lost or stopped run can be requeued."),
  "sticky-fail": r(STICKY_FAIL_REASON, STICKY_FAIL_CHANGE),
  "check-active": r("A check of this package is already queued or running.", "Wait for that check to finish, or stop it, before asking for another."),
  "override-unused": r("An unused override already covers this deliverable.", "Use that override, or stop the check it pays for, before signing another."),
  "recheck-running": r("A recheck of this deliverable is already queued or running.", "Wait for that check to finish before signing another override."),
  "not-running": r("The run is not running.", "Nothing to stop; check its current state."),
  "run-lost": r("The run's lease expired, so a late report cannot revive it.", "Requeue the run."),
  "daemon-outdated": r("The daemon on this computer is older than Control Rod, so it could not read the work it would be handed.", "Restart Control Rod so its daemon is the same version; the work then starts."),
  "stale-claim": r("The runner reporting this does not hold the run's claim.", "Only the runner that claimed the run may report on it."),
  stopped: r("The run was stopped, so its output cannot advance the package.", "Requeue the run if the work should continue."),
  "already-complete": r("This run already has a different completion on record.", "Nothing to do; the first completion stands."),
  "unsupported-run-role": r("This run needs its own approved execution and custody path, and the general path refuses it.", "Run it through the path its role requires."),
  "invalid-runtime": r("The runtime kind is not one Control Rod knows.", "Use a supported runtime."),
  "invalid-trace": r("The execution trace is invalid.", "Fix the trace so it matches the contract."),
  "output-changed": r("The author's deliverables are missing or no longer match their recorded digests.", "Run the author again so the deliverables and their digests agree."),
  "output-required": r("No author deliverable is available for acceptance.", "Let the author run produce its deliverables first."),
  "verifier-is-originator": r("You originated this work, so your verification would not be independent.", "Ask a qualified checker who did not capture or edit this work to verify it."),
  "verification-incomplete": r("A person's verification must cover every mandatory criterion.", "Verify every mandatory criterion the message lists, then sign."),
  "evidence-changed": r("The checker's evidence no longer matches its retained digest.", "Run the check again so fresh evidence is retained."),

  // Preparation.
  "not-enrolled": r("This package has no preparation.", "Enroll the package in preparation first."),
  "already-enrolled": r("This package already has preparation.", "Open its current preparation instead."),
  "already-resolved": r("This item already has a recorded resolution.", "Raise a new question for the changed basis."),
  "item-not-found": r("No such question or escalation.", "Reload the preparation to see its current items."),
  "resolved-item-immutable": r("A resolved question cannot change.", "Create a new question."),
  "human-resolution-required": r("Resolutions are recorded only through the human resolution action.", "Use the resolve action on the item."),
  "id-kind": r("A requirement or criterion id cannot change kind.", "Give the new item a new id."),
  "retired-id": r("A retired requirement or criterion id cannot be reused.", "Give the item a new id."),
  "duplicate-id": r("Preparation ids must be unique across item kinds.", "Rename the duplicate."),
  "unknown-source": r("The resolution refers to a source the preparation does not have.", "Cite one of the preparation's recorded sources."),
  "verification-controlled": r("The verification assignment is controlled by the package lifecycle.", "Change it through the package's release, not by editing."),
  "preparation-disabled": r("Manual preparation enrollment is not enabled.", "The owner can enable guided preparation in the settings."),
  "prepared-release-disabled": r("Prepared release is not enabled.", "The owner can enable prepared release in the settings."),
  "preparation-blocked": r("Preparation has open blockers.", "Resolve the blockers the message lists."),
  "requirements-blocked": r("The requirements cannot be confirmed while blockers remain.", "Resolve the blockers the message lists, then confirm."),
  "preparation-stale": r("An enrolled run cannot fall back to the legacy path.", "Run it through preparation."),
  "preparation-corrupt": r("Stored preparation no longer matches its recorded digest.", "Restore the preparation from its last verified revision; report this, as stored records should never change."),
  "capture-basis": r("The original capture must stay bound to this preparation.", "Keep the capture in the controlled basis."),
  "attachment-basis": r("An original attachment is missing from the controlled basis.", "Add the attachment back to the basis."),
  "basis-unverified": r("Only SHA-256 source pins are supported.", "Pin the source by its SHA-256 digest."),
  "design-input-basis": r("A design input must pin exactly one source at its declared revision.", "Pin one source at the declared revision."),
  "design-input-revision": r("A design input's current revision differs from the one declared.", "Revise the declared input explicitly, then refresh."),
  "design-input-unaccepted": r("A package this one uses as an input is not accepted yet.", "Wait for that package to be accepted."),
  "design-input-unavailable": r("A configured input source is unavailable or over its budget.", "Make the source available or raise its budget, then refresh."),
  "design-input-unverified": r("An accepted input package's author output is missing.", "Restore that package's accepted output."),
  "invalid-manifest": r("The preparation release manifest is incomplete.", "Release the package again so the manifest is complete."),
  "manifest-missing": r("The prepared checker run needs its release manifest.", "Release the package through preparation."),
  "manifest-mismatch": r("The criterion results name a different released basis.", "Check against the current release."),
  "criterion-role": r("Only the assigned checker can submit criterion results.", "Submit them from the checker run."),
  "criterion-results-required": r("Prepared verification must record every controlled criterion and check.", "Record a result for each criterion and check."),
  "criterion-results-corrupt": r("The results no longer match their recorded verification.", "Run the check again."),
  "criterion-evidence-changed": r("Retained checker evidence changed, so acceptance is blocked.", "Run the check again so fresh evidence is retained."),
  "invalid-criterion-results": r("The criterion results are not valid.", "Correct the results the message names."),

  // Preparation grants (the controller file broker).
  "grant-token-required": r("A valid credential for this preparation grant is required.", "Use the grant credential issued to this run."),
  "grant-exists": r("This run already has a grant, and a grant is never reissued.", "Use the existing grant."),
  "grant-stale": r("The run, lease, preparation or input behind this grant is no longer current.", "Start a new run for the current preparation."),
  "grant-budget": r("This grant's operation budget is used up.", "Start a new run if more work is needed."),
  "grant-input-budget": r("The assigned inputs exceed the supported resource budget.", "Assign fewer or smaller inputs."),
  "grant-input": r("This input is not assigned to the grant.", "Use only the inputs the grant assigns."),
  "grant-intent": r("The result does not match this permit's intent.", "Submit a result for the permit's declared intent."),
  "grant-replay": r("This permit already has a different result.", "Nothing to do; the first result stands."),
  "grant-pending": r("Every pending operation slot is in use.", "Wait for a pending operation to finish."),
  "grant-proposal-exists": r("This grant already has its one admitted proposal.", "Nothing to do; one proposal per grant."),
  "grant-content": r("The proposal encoding is not canonical base64.", "Encode the proposal as canonical base64."),
  "grant-busy": r("The authority did not acknowledge in time.", "Retry the same request."),
  "grant-database-version": r("Controller grants need PostgreSQL 17 or newer.", "Upgrade PostgreSQL to version 17 or newer."),

  // Workspace repositories & governed outfall.
  "invalid-repo": r("The repository name is not valid.", "Use owner/name for GitHub or a safe local folder name."),
  "invalid-branch": r("The branch name is not valid.", "Choose a valid Git branch name without '..' or trailing slashes."),
  "project-needs-passkey": r("This repository has no project yet.", "Make the project from the board with one press; prompts after that go straight to it."),
  "repo-not-in-folders": r("That repository is not inside one of your Repo folders.", "Choose a repository from the list, or add its folder under Repo folders in Setup."),
  "repo-folder-unavailable": r("The Repo folder holding that repository cannot be read right now.", "Connect the drive the folder is on, then try again."),
  "invalid-repo-folder": r("That folder cannot be a Repo folder: it was not found, or it is your home folder, the whole disk, a hidden folder or a system folder.", "Choose a folder that holds your repositories, such as ~/projects, and connect its drive first if it is on one."),
  "invalid-workspace-root": r("The workspace root must be a folder inside your home directory or one of your Repo folders.", "Choose a folder inside your home directory, or add its folder under Repo folders in Setup."),
  "invalid-repo-path": r("The repository path must stay inside the workspace root.", "Specify a repo_path inside the configured workspace root."),
  "invalid-worktree-path": r("Both worktree_path and repo_path are required.", "Provide both paths and retry."),
  "unsafe-worktree-path": r("Refusing to remove a protected or out-of-bounds directory.", "Target only a worktree directory inside the workspace root."),
  "repo-not-found": r("The local repository directory does not exist.", "Clone or materialize the repository first."),
  "workspace-exists": r("A workspace or worktree already exists at that target path.", "Choose another branch name or remove the existing worktree."),
  "checkout-not-linked-worktree": r("A card can only work in its own git worktree. A fresh clone or a branch in your main clone keeps Git's own files inside the folder, where the agent could change them.", "Prepare the card's workspace as a new git worktree, which is what New Work and Quick add do."),
  "repo-identity-mismatch": r("An existing folder at that path points to a different repository.", "Use a clean folder or choose a different workspace root."),
  "invalid-strategy": r("The workspace strategy must be 'worktree', 'fresh-clone', or 'branch'.", "Choose one of worktree, fresh-clone, or branch."),
  "worktree-dirty": r("The worktree has uncommitted changes.", "Commit, capture a checkpoint, or pass force=true."),
  "worktree-in-use": r("A run is working in this worktree.", "Wait for the run to finish, or stop it, then remove the worktree."),
  "worktree-not-found": r("The worktree directory was not found.", "Verify the worktree_path and retry."),
  "git-failed": r("The host Git operation failed.", "Read the Git error detail and retry."),
  "invalid-verdict": r("A verdict requires package_id, freeze_digest, and signer_id.", "Provide all required verdict fields."),
  "invalid-clearance": r("Clearance requires target and authorizer_id.", "Provide a valid target and retry."),
  "invalid-application": r("Application requires external_ref and artifact_digest.", "Provide external_ref and artifact_digest."),
  "verdict-not-accepted": r("Outfall clearance cannot be issued for a rejected verdict.", "Submit an accepted verdict before issuing clearance."),
  "invalid-scope": r("The workflow scope or target id is not valid.", "Use project, package, or default as the scope with a matching non-empty id."),

  // The server itself.
  error: r("Something went wrong on the server.", "The cause is in the server log; try again once it is fixed."),
};

/** The sentence and change for a reason code, or a plain fallback for a code not listed. */
export function teach(code: string): Reason {
  return REASONS[code] ?? { sentence: "The request was refused.", change: "Read the message for what to change." };
}
