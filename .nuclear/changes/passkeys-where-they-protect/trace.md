# Trace: Passkeys only where they protect approval

| Need | Change | Evidence |
| --- | --- | --- |
| Thirteen commands take a press (`project.update` stays signed) | `ADMIN_COMMANDS` in admin.ts | admin.test.ts "keeps the passkey on exactly the commands that protect approval, and takes a press on the rest", "takes a demoted command with a session press and no passkey" |
| Kept commands still need a passkey | unchanged `direct` entries | admin.test.ts "refuses a Direct command with no passkey" (member.enroll), and the existing seals, runtimes, scram and daemon-key refusals |
| A press may not set a policy | `POLICY_KEYS`, create refusal | admin.test.ts "still refuses a press that carries a signing preset, without a valid passkey assertion", "changes workspace settings with a press, and refuses a press that would set a signing policy" |
| Default policy governs plain projects | `governingPolicy`, `policyForProject` | default-signing-policy.test.ts (before, signed with passkey, governs, Nuclear-grade, own policy wins, revoked passkey); prompt.test.ts "expected_to_start follows the owner's signed default" |
| Sliding 90-day session | `startSession`, `sessionUser` | sessions.test.ts "session lifetime", "clears the cookie, and does not set it again, when a stale session signs out" |
| Sign out everywhere | `/auth/logout-all` | sessions.test.ts "sign out everywhere"; shell.test.tsx |
| 5173 only in development | `permittedOrigins`, `appOrigins` (`CONTROLROD_DEV=1`) | host-guard.test.ts "appOrigins", "the dev origin in a built app"; sessions.test.ts "origins" |
| Strict CSP on the app HTML | `APP_CSP` | static.test.ts; E-03 browser check of the viewers (E-02 superseded) |
| The web asks for no passkey where none is needed | PromptBar, ProjectModal, BoardView, RepoFolders, practice | prompt-bar, signing-default, board, newwork, repo-folders and practice web tests |
| Which policy governs a project is told to the web | `effectiveSigning`, `effective_signing` on the project list; `projectSteps`, `signingSource` | default-signing-policy.test.ts "tells the web which policy governs each project"; signing.test.tsx |
| The default never lets an agent check its own vendor's work | `governingPolicy` `ownOnly`, `policySameAgentCheck` | default-signing-policy.test.ts "lets a project's own policy beat the install default, and the default never lets an agent check its own vendor's work" |
| Lowering or creating below the standard lane needs a passkey | `laneOf`, `FLOOR_LANE` | admin.test.ts "refuses an unknown lane outright, and makes a project below the starting lane only with a passkey"; signing-default.test.tsx |
| The signed default can be audited | version row keyed by policy id and version, with the signed payload | default-signing-policy.test.ts "keeps each signed version with the exact payload the passkey signed, so its subject can be recomputed" |
| Owner sets the default once | `DefaultSigningSettings` | default-signing-settings.test.tsx |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An agent on this Mac can never approve its own work or change what counts as approval, and the owner's approval can be proven later; everything else is a press by the signed-in owner. The listed commands take a session press with no passkey; every other command still refuses without one; one signed default policy governs projects with none of their own (never Nuclear-grade); sessions last 90 days, sliding, and can be ended everywhere; `http://localhost:5173` is accepted only in development; the app's HTML loads under a strict Content-Security-Policy with no violations. API, web and typecheck gates pass. While passkeys are deferred (`CONTROLROD_PASSKEYS` not `on`, the default from 2026-12-02), a press by the signed-in owner stands in for the passkey on decisions and administrative commands, and that first guarantee rests on no agent reaching a session or the terminal token; with `CONTROLROD_PASSKEYS=on` every rule above holds as written.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
