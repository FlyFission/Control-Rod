# Basis: Passkeys only where they protect approval

On 2026-12-02 the owner asked for passkeys to protect only approval, after two reviews (Fable, Codex) of the first proposal. The design is [docs/superpowers/specs/2026-12-02-passkey-simplification-design.md](../../../docs/superpowers/specs/2026-12-02-passkey-simplification-design.md).

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | Keep the passkey only where it protects approval and changes to what counts as approval; make everything else a press by the signed-in owner. | "keep it as simple as possible … we don't want bugs or anything faulty" and "We're putting safeguards in, in the worst way possible, and there's probably an easier way." | 2026-12-02, the owner's chat with the agent (quoted in the design) | The requirement sentence in the design: an agent on this Mac can never approve its own work or change what counts as approval, and the owner's approval can be proven later. Rules 1 to 5 serve that sentence. | Deleting the Electron desktop app; changing light or custom policies that accept automatically; the GitHub sign-off status. |
| D2 | One signed default policy for the install, set with a passkey, followed by every project with no policy of its own, never by a Nuclear-grade project. | none: authoring agent's choice, open to the owner | 2026-12-02, this record | The design's Rule 2, chosen over session-only commands because the reviewers showed a session could otherwise switch accept to automatic. The storage (a `settings` row) and command name (`settings.default-signing-policy`) are the agent's. | Auto-signing a default for the owner; a default that covers Nuclear-grade work. |
| D3 | If the owner has not signed a default, a project made by a press has no policy and every step is signed, and the interface points at Setup. | none: authoring agent's choice, open to the owner | 2026-12-02, this record | Nothing is signed on the owner's behalf; the cost is one extra passkey tap per step until the default is set once. | Any automatic signing. |
| D4 | `http://localhost:5173` is accepted only when the server is started with `CONTROLROD_DEV=1`, and is stripped from the origin list otherwise, even as the primary origin. | Controller ruling, fix round 2 (replaces the earlier `NODE_ENV=development` choice) | 2026-12-02, this record | `NODE_ENV` is set by many tools and by accident; a dedicated flag is an explicit statement that this is a development server. | `NODE_ENV=development`. |

## Scope

In scope: `services/api` (admin commands, signing policy, auth sessions, origins, CSP, catalog), `apps/web` (press calls, Setup default, sign out everywhere), `spec/api.tsp` and its generated output, one CLI message, docs that say where the passkey is asked, tests and this record.

Out of scope: `docs/adr/`, the kernel and policies, the Electron app, and the commands that keep the passkey.

## Assumptions and invalidation triggers

- An agent on this Mac cannot read the browser's session cookie. If a run can reach it, the demoted commands are exposed and this record must be reopened.
- If the diff changes after the owner's sign-off question is asked, ask again.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

An agent on this Mac can never approve its own work or change what counts as approval, and the owner's approval can be proven later; everything else is a press by the signed-in owner. The listed commands take a session press with no passkey; every other command still refuses without one; one signed default policy governs projects with none of their own (never Nuclear-grade); sessions last 90 days, sliding, and can be ended everywhere; `http://localhost:5173` is accepted only in development; the app's HTML loads under a strict Content-Security-Policy with no violations. API, web and typecheck gates pass. While passkeys are deferred (`CONTROLROD_PASSKEYS` not `on`, the default from 2026-12-02), a press by the signed-in owner stands in for the passkey on decisions and administrative commands, and that first guarantee rests on no agent reaching a session or the terminal token; with `CONTROLROD_PASSKEYS=on` every rule above holds as written.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
