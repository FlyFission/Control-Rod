# Risk: first run needs no passkey while passkeys are off

- **Mode:** Standard
- Execution owner: Claude Code under the coordinator's brief of 2026-12-08.
- Decision owner: Ben Huffer. This touches sign-in: `services/api/src/auth.ts` and `spec/` are trust surfaces.
- Scope: `services/api/src/auth.ts`, `app.ts`, `refusals.ts`, `commands/catalog.ts`, `admin.ts`, `work.ts`, `person-verification.ts`; `spec/api.tsp` and its generated outputs; `apps/web`; `apps/desktop`; docs; this record.

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | Without a passkey, whoever can read `setup-code` before the first person exists, or `cli.token` later, becomes or signs in as the owner. | Stated plainly in `docs/threat-model.md`; both files are mode 0600 and hidden from agent runs; the setup code check is exactly as strict as before; `/auth/setup` is refused while passkeys are on. | A path that sets up or signs in without the code or the token. |
| R-02 | Two setups at once make two owners. | One advisory lock shared with the passkey path, and the member check inside it; test with two concurrent calls. | Two members after concurrent setup. |
| R-03 | A credential-less session survives turning passkeys on. | `sessionUser` ignores a session naming no passkey while passkeys are on, unless its person holds a passkey (the sessions from before sessions named theirs are like that). | A person with no passkey signed in with passkeys on. |
| R-04 | A person with no passkey is locked out of ordinary work (`assertionOptions` now refuses). | Press-mode clients never call an options route (traced in verification); tests run the whole passkeys-off scenario for an owner with no passkey, and the practice loop through accept. | Any press-mode step refused for lack of a passkey. |
| R-05 | "Set up means a member exists" changes who counts as set up. | Every caller of `isRegistered` and every credentials lookup was audited (verification E-06). | A caller that still asks "is there a credential?" about setup. |

## Selected mode

- **Mode:** Standard
- Basis: reversible by revert; no migration; no ledger format change; the passkey-on path is unchanged.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

FR-01 to FR-06 are met: with passkeys off, a first person is set up with a name and the setup code and can do the work with no passkey; with passkeys on, a passkey is still the first step; the stated cost is in the threat model; the suites listed in verification pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
