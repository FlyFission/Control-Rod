# Risk: Passkeys only where they protect approval

- **What gets weaker.** Fourteen commands stop asking for a passkey: Repo folders, project create/update/repoint/archive (workspace and plain), practice start, repository bind/unbind, budgets, member suspend and remove, and delegation revoke. Anyone holding a signed-in session can now do them. The session is a cookie on this Mac; an agent in a run holds none, and the daemon, CLI and runner credentials cannot reach `/admin/commands` (the person guard refuses them). If a browser session is stolen, the thief could re-point a project, change Repo folders or suspend a member without a passkey. They still cannot accept, release by hand, change a signing policy, change autonomy, enrol a person or passkey, issue a qualification or revoke a passkey: those keep the passkey.
- **Lane and agent changes by press.** A project's data lane and agent picks (`project.workspace-update`) were passkey-signed except agent picks. They are now a press. Lowering a project's default data lane (`project.workspace-update` `lane`, or `project.update` `lanes`) still needs a passkey assertion; raising or keeping it, and every other edit, is a press.
- **The default policy is a new standing authority.** One signed policy now governs every project without its own. Checks kept: Nuclear-grade projects never take it (`routinePackage` refuses them), high-consequence and non-routine lanes never take it, and every consumer re-checks that the passkey that signed it is still a live credential, as for a project policy. Until the owner signs one, projects made by a press have no policy and every step is signed.
- **A press carrying a policy.** `project.workspace-create` with `signing_preset`, and `project.workspace-update` with `signing_preset`, `signing_policy`, `autonomy_level` or `approvers`, are refused unless a valid assertion came with them.
- **Sessions last longer.** 7 days becomes 90 days sliding, written at most once an hour. A longer-lived cookie is a bigger theft window; mitigations are sign-out, **Sign out everywhere**, and revocation of the session's passkey or suspension of the member, which already end it.
- **Origins and page hardening.** `http://localhost:5173` is no longer accepted by a normal start (only a server started with `CONTROLROD_DEV=1`). The app HTML gains a Content-Security-Policy; `style-src-attr 'unsafe-inline'` stays because Shiki sets style attributes on code. A page the policy would wrongly block shows as a blank or broken view; the check below covered 15 pages.
- **Trust surfaces touched:** `services/api/src/auth.ts` (session life, sign out everywhere), `spec/` (additive fields and one route; CODEOWNERS asks for review), `scripts/lib/cards.mjs` (one message). They need the owner's recorded sign-off before merge.
- **Not changed:** the kernel, policies, red-team fixtures, workflows, `docs/adr/`, the daemon, and every command in the "keeps the passkey" list.

## Selected mode

- **Mode:** Standard, with trust-surface edits awaiting the owner's recorded sign-off under [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).
- Basis: reversible by revert; one additive storage use (a `settings` row, no migration).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An agent on this Mac can never approve its own work or change what counts as approval, and the owner's approval can be proven later; everything else is a press by the signed-in owner. The listed commands take a session press with no passkey; every other command still refuses without one; one signed default policy governs projects with none of their own (never Nuclear-grade); sessions last 90 days, sliding, and can be ended everywhere; `http://localhost:5173` is accepted only in development; the app's HTML loads under a strict Content-Security-Policy with no violations. API, web and typecheck gates pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
