# Trace: close the audit review's sign-in and release follow-ups

| Requirement | Code | Tests | Disposition |
|---|---|---|---|
| AF-01 The command-line token acts only as the active owner. | `services/api/src/auth.ts` cliUser | `cli-token.test.ts` "stops when the owner is suspended" | implemented and tested |
| AF-02 With passkeys on, a session that names no passkey never counts. | `services/api/src/auth.ts` sessionUser | `session-revoke.test.ts` "never honours an unnamed session" | implemented and tested |
| AF-03 A release builds only a commit on the default branch. | `.github/workflows/desktop-installers.yml` resolve | YAML parse; workflow timeout check | implemented |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

AF-01 to AF-03 are implemented and tested, and the API tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
