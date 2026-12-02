# Ship: Passkeys only where they protect approval

Release decision: **pending the owner's sign-off** (see Signature below). Do not merge before it is recorded.

- Rollback: revert the merge. No migration. A signed default policy stays as a `settings` row (`default_signing_policy:<org>`) and is ignored by the older code.
- Monitoring after merge: the first week of use. A step that asks for a passkey where a press was expected, or the reverse, is the signal.
- Limits: the CSP was checked on 15 pages and the DOCX, PDF (text only), code and map viewers, not on every state (a SCRAM drill, a PDF with JPEG 2000 images). Sessions already open keep their old end until used once.
- Limits (owner rulings 2026-12-02): `policy.propose` and `marking.propose-declassification` stay `none` (proposals); the design's rule 3 says so, and the approve commands are the signed ones. Signing the default does not release drafts already waiting; drafts that were waiting before the default was first signed need one manual start. A project made by a press has no policy until the default is signed, so every step asks for a passkey meanwhile.
- Limits: A repository's lane is not tracked across projects or captures: a press can put a repository that a higher-lane project uses into an internal project, and a capture can name any allowed repository (this second path is also true before this change). The passkey covers lowering a project's own lane and creating a project below internal.
- Trust surfaces changed: `services/api/src/auth.ts`, `spec/api.tsp` and `spec/generated/`, `scripts/lib/cards.mjs` and `scripts/test/prompt-cli.test.mjs`.

## Signature

| Field | Entry |
|---|---|
| Decision | Pending. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An agent on this Mac can never approve its own work or change what counts as approval, and the owner's approval can be proven later; everything else is a press by the signed-in owner. The listed commands take a session press with no passkey; every other command still refuses without one; one signed default policy governs projects with none of their own (never Nuclear-grade); sessions last 90 days, sliding, and can be ended everywhere; `http://localhost:5173` is accepted only in development; the app's HTML loads under a strict Content-Security-Policy with no violations. API, web and typecheck gates pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
