# Trace: Passkeys only where they protect approval

| Need | Change | Evidence |
| --- | --- | --- |
| Fourteen commands take a press | `ADMIN_COMMANDS` in admin.ts | admin.test.ts "keeps the passkey on exactly the commands that protect approval, and takes a press on the rest", "takes a demoted command with a session press and no passkey" |
| Kept commands still need a passkey | unchanged `direct` entries | admin.test.ts "refuses a Direct command with no passkey" (member.enroll), and the existing seals, runtimes, scram and daemon-key refusals |
| A press may not set a policy | `POLICY_KEYS`, create refusal | admin.test.ts "still refuses a press that carries a signing preset, without a valid passkey assertion", "changes workspace settings with a press, and refuses a press that would set a signing policy" |
| Default policy governs plain projects | `governingPolicy`, `policyForProject` | default-signing-policy.test.ts (before, signed with passkey, governs, Nuclear-grade, own policy wins, revoked passkey); prompt.test.ts "expected_to_start follows the owner's signed default" |
| Sliding 90-day session | `startSession`, `sessionUser` | sessions.test.ts "session lifetime" |
| Sign out everywhere | `/auth/logout-all` | sessions.test.ts "sign out everywhere"; shell.test.tsx |
| 5173 only in development | `appOrigins` | host-guard.test.ts "appOrigins"; sessions.test.ts "origins" |
| Strict CSP on the app HTML | `APP_CSP` | static.test.ts; E-02 browser check |
| The web asks for no passkey where none is needed | PromptBar, ProjectModal, BoardView, RepoFolders, practice | prompt-bar, signing-default, board, newwork, repo-folders and practice web tests |
| Owner sets the default once | `DefaultSigningSettings` | default-signing-settings.test.tsx |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An agent on this Mac can never approve its own work or change what counts as approval, and the owner's approval can be proven later; everything else is a press by the signed-in owner. The listed commands take a session press with no passkey; every other command still refuses without one; one signed default policy governs projects with none of their own (never Nuclear-grade); sessions last 90 days, sliding, and can be ended everywhere; `http://localhost:5173` is accepted only in development; the app's HTML loads under a strict Content-Security-Policy with no violations. API, web and typecheck gates pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
