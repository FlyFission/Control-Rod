# Passkeys only where they protect approval

Date: 2026-12-02. Owner direction (Ben): "keep it as simple as possible … we don't want bugs or anything faulty", "We're putting safeguards in, in the worst way possible, and there's probably an easier way." Reviewed adversarially by Fable and Codex before building (reviews in /Volumes/P7/dev/scratch/cr-passkey-review/).

## Requirement

An agent on this Mac can never approve its own work or change what counts as approval, and the owner's approval of work can be proven later.

Everything a passkey protects must serve that sentence. Everything else is a press by the signed-in owner.

## Rules

1. **Sign in with a passkey; the session lasts.** 90 days, sliding: each use pushes expiry out (write at most once an hour). A "Sign out everywhere" action ends every session of the signed-in user.
2. **One signed default policy for the install.** The owner signs it once (default preset Balanced: release auto, accept passkey). A project with no policy of its own is governed by it, except Nuclear-grade projects, which keep signing every step. Changing it is signed. The credential-still-valid check that applies to project policies applies to it too.
3. **Passkey stays (`signature: "direct"`) on:** sign-in, step-up before adding a passkey, accept and accept-with-findings, override independence, recheck override, reconcile, person verification, `project.set-signing-policy`, the new default-policy command, `member.enroll`, `member.invite`, `member.reactivate`, `qualification.issue`, `qualification.revoke`, `delegation.create`, `credential.revoke`, `project.set-autonomy`, `policy.approve`, `policy.propose`, `marking.propose-declassification`, `marking.approve-declassification`, `scram.restart`, `scram.review`, `chain.seal`, `daemon.enroll-key`, `daemon.retire-key`, `runtime.pin`, `runtime.rollback`, `org.create`.
4. **Becomes a press (`signature: "press-or-sign"`):** `settings.repo-folders`, `project.create`, `project.workspace-create`, `project.practice-start`, `project.workspace-update`, `project.workspace-archive`, `project.update`, `project.repoint`, `repo.bind`, `repo.unbind`, `budget.set`, `member.suspend`, `member.remove`, `delegation.revoke`. A passkey sent with them is still verified and recorded, as press-or-sign already does. Any payload of these that would set or change a signing policy, autonomy or who may approve must still carry a valid passkey assertion or be refused (for example a signing preset in `project.workspace-create` or `project.workspace-update`).
5. **Origins and page hardening.** `http://localhost:5173` is allowed (write check and WebAuthn) only in development. The app's HTML gets a strict Content-Security-Policy that the built web app loads under with no violations.

## Out of scope here

Deleting the Electron desktop app is a separate change. Light and custom policies that accept automatically remain the owner's choice; the GitHub sign-off status stays `success` only for a passkey accept.

## Approaches considered

- Browser hand-off for every passkey moment in the desktop window: rejected, adds new sign-in code in the most sensitive file for a window Chrome can replace.
- Session-only for all admin commands (first proposal): rejected by both reviewers; a session could switch accept to automatic or enroll a new approver, making the accept passkey bypassable, and projects made without a passkey would have no policy, so prompts would go up.
- Chosen: the rules above.
