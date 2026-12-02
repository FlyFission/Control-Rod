# Ship: Passkeys only where they protect approval

Release decision: **approved by the owner** on 2026-12-02 (see Signature below); merge once CI is green.

- Rollback: revert the merge. No migration. A signed default policy stays as a `settings` row (`default_signing_policy:<org>`) and is ignored by the older code.
- Monitoring after merge: the first week of use. A step that asks for a passkey where a press was expected, or the reverse, is the signal.
- Limits: the CSP was checked on 15 pages and the DOCX, PDF (text only), code and map viewers, not on every state (a SCRAM drill, a PDF with JPEG 2000 images). Sessions already open keep their old end until used once.
- Limits (owner rulings 2026-12-02): `policy.propose` and `marking.propose-declassification` stay `none` (proposals); the design's rule 3 says so, and the approve commands are the signed ones. Signing the default does not release drafts already waiting; drafts that were waiting before the default was first signed need one manual start. A project made by a press has no policy until the default is signed, so every step asks for a passkey meanwhile.
- Limits: A repository's lane is not tracked across projects or captures: a press can put a repository that a higher-lane project uses into an internal project, and a capture can name any allowed repository (this second path is also true before this change). The passkey covers lowering a project's own lane and creating a project below internal.
- Trust surfaces changed: `services/api/src/auth.ts`, `spec/api.tsp` and `spec/generated/`, `scripts/lib/cards.mjs` and `scripts/test/prompt-cli.test.mjs`; after `254f3a59` also `scripts/cr.mjs` and further changes to `auth.ts` and `spec/` (terminal sign-in, the `passkeys` session field). The owner signed off on those later changes at `2a4c4aee` (second Signature below).
- Deferred (Codex review on #283): re-signing the default policy with the same preset after its signing passkey is revoked is not offered by Setup (choose another preset and back); `controlrod passkey add` opened in a browser that is already signed in lands on the board instead of registering (sign out first). Both are passkey paths, unused while passkeys are deferred.
- Passkeys deferred: to ask for passkeys again, start Control Rod with `CONTROLROD_PASSKEYS=on`. Limits while off: an agent that can read `~/.controlrod/cli.token` can sign in and accept work; overrides, lost-run settles and chain seals still need the passkey in a browser.

## Signature

| Field | Entry |
|---|---|
| Decision | **Approved.** Merge of pull request #283 with its trust-surface changes. Recorded by the agent (Claude); not the owner's signature. |
| Question | "Sign-off for PR #283 (passkeys only where they protect approval: sign in once for 90 days, one signed default policy, accepting work keeps the passkey, setup becomes a click), at head 254f3a59. It changes these trust surfaces: services/api/src/auth.ts (sessions last 90 days and extend with use; 'sign out everywhere'; the dev-only localhost:5173 origin needs CONTROLROD_DEV=1); spec/api.tsp and spec/generated/openapi/openapi.json (additive: the sign-out-everywhere route, the effective policy on each project, and the passkey becoming optional on setup commands); scripts/lib/cards.mjs and scripts/test/prompt-cli.test.mjs (one message: 'one press' instead of 'one passkey tap'). Fable and Codex reviewed it independently over four fix rounds, and CI is green. Two limits are written down: a repository's lane isn't tracked across projects, and drafts waiting before you first sign the default need one manual start. Do you sign off on merging #283 as it stands at 254f3a59?" |
| Answer | "Yes, sign off and merge" (option chosen in the owner's chat with the agent) |
| When and where | 2026-12-02 about 3:26 PM America/New_York (UTC-05:00), the owner's Claude Code session with the agent |
| Head when asked | `254f3a59` |

## Signature (second, after the terminal sign-in and passkey deferral)

| Field | Entry |
|---|---|
| Decision | **Approved.** Merge of pull request #283 at `2a4c4aee`, including its later trust-surface changes, with `--admin` past the GitHub rule. Recorded by the agent (Claude); not the owner's signature. |
| Question | "Do you sign off on merging PR #283 at head 2a4c4aee, which defers passkeys (a click stands in until CONTROLROD_PASSKEYS=on) and has the desktop app sign itself in? Since your last yes it changes these protected files: services/api/src/auth.ts (one-time sign-in links), scripts/cr.mjs (controlrod open signs you in; controlrod passkey add), and spec/api.tsp plus spec/generated/openapi/openapi.json (sign-in link routes, the passkeys on/off field). GitHub's rules block your account from approving its own PR, so merging means I use --admin to get past them." |
| Answer | "Yes, sign off and merge with --admin" (option chosen in the owner's chat with the agent) |
| When and where | 2026-12-02 about 5:07 PM America/New_York (UTC-05:00), the owner's Claude Code session with the agent |
| Head when asked | `2a4c4aee` (this commit adds only this record) |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An agent on this Mac can never approve its own work or change what counts as approval, and the owner's approval can be proven later; everything else is a press by the signed-in owner. The listed commands take a session press with no passkey; every other command still refuses without one; one signed default policy governs projects with none of their own (never Nuclear-grade); sessions last 90 days, sliding, and can be ended everywhere; `http://localhost:5173` is accepted only in development; the app's HTML loads under a strict Content-Security-Policy with no violations. API, web and typecheck gates pass. While passkeys are deferred (`CONTROLROD_PASSKEYS` not `on`, the default from 2026-12-02), a press by the signed-in owner stands in for the passkey on decisions and administrative commands, and that first guarantee rests on no agent reaching a session or the terminal token; with `CONTROLROD_PASSKEYS=on` every rule above holds as written.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
