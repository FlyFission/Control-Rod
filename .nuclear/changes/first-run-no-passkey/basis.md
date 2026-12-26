# Basis: first run needs no passkey while passkeys are off

**Change slug:** `first-run-no-passkey`
**Related risk record:** `risk.md`
**Owner:** Ben Huffer
**Date:** 2026-12-08
**Decision this basis supports:** whether the first person may be set up with a name and the one-time setup code, holding no passkey, while `CONTROLROD_PASSKEYS` is off.

## Mission / need

On a fresh install the owner reached the first-run screen, could not tell whether it wanted a password, a passkey or a code, and in the desktop app could not create a passkey at all. Passkeys are already deferred (`services/api/src/passkeys.ts`: a signed-in person's press stands in wherever a passkey was asked for), yet "set up" still meant "a passkey exists", so the first screen still demanded one.

## What changes

- Server: "set up" means a first person exists (a member), not a credential. New `POST /auth/setup` (name and setup code; refused while passkeys are on and once anyone is set up) founds the organization with the same founding authorities and ledger discipline the first passkey brings. A session may start with no passkey, only while passkeys are off, for an active member who holds none; `sessionUser` stops counting it when passkeys are turned on. The terminal sign-in link works for a person with no passkey while passkeys are off. `/auth/session` gains `has_passkey`. `assertionOptions` refuses with `no-passkey` when nobody can sign, instead of opening a prompt that cannot finish. Steps that always need a passkey refuse in one sentence that says to run `controlrod passkey add`.
- Web and desktop: name-and-Start first run when passkeys are off; the desktop window opens the setup page with the code in the address fragment.
- Docs: getting-started, owner-pilot, README, threat model (the cost).

Not changed: the setup code's strictness, the passkey path when passkeys are on, any signing of decisions, the ledger, the kernel.

## Owner decisions

| # | Decision | Owner's words | Given | Reading | Out of scope |
|---|---|---|---|---|---|
| D1 | First run should not be complicated: no passkey and no typed code when passkeys are off. | "I want to remove hurdles and give folks optionality." | 2026-12-08, chat session (relayed to the implementing agent by the coordinating agent) | Passkeys become optional and are added later; the first person types a name. The owner also asked, earlier in the same session, "Why are we making this complicated?" | Turning passkeys off by default on installs that set `CONTROLROD_PASSKEYS=on`; any change to what a passkey signs. |
| D2 | The implementing agent may edit `services/api/src/auth.ts` and `spec/` (and regenerated spec outputs) for this change. | "yes, continue, I want to remove hurdles and give folks optionality." | 2026-12-08, chat session (relayed by the coordinating agent; the agent recording this did not hear it from the owner directly) | Permission to edit those two paths for a no-passkey first run. | Every other trust surface. It is not the sole-maintainer sign-off for merging (see ship.md). |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 to FR-06 are met: with passkeys off, a first person is set up with a name and the setup code and can do the work with no passkey; with passkeys on, a passkey is still the first step; the stated cost is in the threat model; the suites listed in verification pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
