# Plan: Passkeys only where they protect approval

1. Tests first: a demoted command takes a press; a kept command refuses without a passkey; a press carrying a signing preset is refused; the default policy governs a plain project, not Nuclear-grade, not after its passkey is revoked; sliding expiry; sign out everywhere; 5173 refused outside development; CSP on the app HTML.
2. `services/api/src/admin.ts`: fourteen `direct` to `press-or-sign`; `POLICY_KEYS` refusal in `project.workspace-update`; a `signing_preset` press refusal in `project.workspace-create`; the new `settings.default-signing-policy` command.
3. `services/api/src/signing-policy.ts`: `defaultPolicyOf`, `policyForProject`; `governingPolicy` and the prompt's forecast fall back to it. `app.ts` returns `default_signing_policy` on `GET /admin`.
4. `services/api/src/auth.ts`: 90 days sliding, once an hour, cookie refreshed; `POST /auth/logout-all`.
5. `services/api/src/host-guard.ts`, `server.ts`: `appOrigins`; `app.ts`: `APP_CSP` on the app's HTML.
6. Web: press calls for project create, update, archive, Repo folders, repoint and practice start; no `signing_preset` in create; `DefaultSigningSettings` on Setup; notes that point at Setup; **Sign out everywhere**.
7. `spec/api.tsp` (`pnpm spec`), the command catalog and inventory, `docs/getting-started.md`, `docs/threat-model.md`.
8. Passkeys deferred: `services/api/src/passkeys.ts` (`passkeysOn()`), used by `admin.ts` (Direct takes a press; offered as a press), `work.ts` (a decision takes a press bound to `expected_subject_digest`; offered as a press) and `app.ts` (`passkeys` on `GET /auth/session`); the test harness sets it `on`; `test/passkeys-off.test.ts`. Web: `signAdmin` presses when the session says `off`; a passkey step in the desktop window says to use the browser. Desktop: `apps/desktop/src/main/sign-in.ts` signs the window in and **Open in Browser** opens signed in.
9. Check the built app in Chrome for CSP violations on 15 pages, and with the DOCX, PDF, code and map viewers open.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An agent on this Mac can never approve its own work or change what counts as approval, and the owner's approval can be proven later; everything else is a press by the signed-in owner. The listed commands take a session press with no passkey; every other command still refuses without one; one signed default policy governs projects with none of their own (never Nuclear-grade); sessions last 90 days, sliding, and can be ended everywhere; `http://localhost:5173` is accepted only in development; the app's HTML loads under a strict Content-Security-Policy with no violations. API, web and typecheck gates pass. While passkeys are deferred (`CONTROLROD_PASSKEYS` not `on`, the default from 2026-12-02), a press by the signed-in owner stands in for the passkey on decisions and administrative commands, and that first guarantee rests on no agent reaching a session or the terminal token; with `CONTROLROD_PASSKEYS=on` every rule above holds as written.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
