# Trace: first run needs no passkey while passkeys are off

| Requirement | Change | Tests and checks | Disposition |
|---|---|---|---|
| FR-01 With passkeys off, a first person is set up with a name and the setup code, once, under a lock, with founding authorities. | `setupFirstPerson`, `POST /auth/setup` | `first-run-no-passkey.test.ts` | implemented |
| FR-02 With passkeys on, the first person still registers a passkey. | `/auth/setup` refuses `passkey-required` | `first-run-no-passkey.test.ts` (passkeys on) | implemented |
| FR-03 A person with no passkey can do the work (setup, project, card, release, close, accept, admin press, sign out and in). | no server change needed; press-mode clients never call an options route | `passkeys-off.test.ts` both owners; `practice-no-passkey.test.ts`; `e2e/live/no-passkey.spec.ts` | implemented |
| FR-04 A session with no passkey stops counting when passkeys are turned on. | `sessionUser` | `first-run-no-passkey.test.ts`; `session-revoke.test.ts` | implemented |
| FR-05 Steps that need a passkey refuse in one sentence that says how to add one. | refusals, `assertionOptions` | `first-run-no-passkey.test.ts` | implemented |
| FR-06 The cost is stated. | `docs/threat-model.md`, `docs/getting-started.md` | review | implemented |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 to FR-06 are met: with passkeys off, a first person is set up with a name and the setup code and can do the work with no passkey; with passkeys on, a passkey is still the first step; the stated cost is in the threat model; the suites listed in verification pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
