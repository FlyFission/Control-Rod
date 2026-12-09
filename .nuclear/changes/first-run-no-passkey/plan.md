# Plan: first run needs no passkey while passkeys are off

1. Spec: `POST /auth/setup` and `has_passkey`; regenerate (`pnpm spec`).
2. API: `isRegistered` by member; `setupFirstPerson`; `startSessionWithoutPasskey`; `sessionUser` rule; terminal links; `assertionOptions` refusal; clearer passkey-only refusals; command catalog and inventory.
3. Web: name-and-Start screen, sign-in screens by `has_passkey`, the members line.
4. Desktop: window opens the setup page with the code in the fragment.
5. Tests at each layer, including an owner with no passkey doing the work.
6. Docs and the stated cost; this record.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 to FR-06 are met: with passkeys off, a first person is set up with a name and the setup code and can do the work with no passkey; with passkeys on, a passkey is still the first step; the stated cost is in the threat model; the suites listed in verification pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
