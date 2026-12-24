# Trace: close the low findings of the December security review

| Requirement | Code | Tests | Disposition |
|---|---|---|---|
| LF-01 Policy never accepts a change to agent instruction files; the binding sentence names them. | `services/api/src/work.ts` autoDecide, `binding.ts`, `inbox.ts` | `signing-policy.test.ts` "under Light, leaves a change to agent instruction files for a person" | implemented and tested |
| LF-02 A Codex author launch refuses an uncommitted, changed, ignored or linked `.codex`. | `daemon/internal/runner/adapter_codex.go` codexProjectConfigRefusal | `codex_project_config_test.go` | implemented and tested |
| LF-03 A truncated or altered flight log fails verify and open. | `daemon/internal/governance/flightrecorder.go` | `governance_test.go` Case E | implemented and tested |
| LF-04 The added instruction names are held. | `daemon/internal/governance/firewall.go` | `governance_test.go` firewall list | implemented and tested |
| LF-05 CI checkouts drop the token; tools pinned; owners named. | `.github/workflows/*.yml`, `mise.toml`, `.github/CODEOWNERS`, `docs/collaboration.md` | YAML parse; CI on the pull request | implemented |
| LF-06 No HEAD~1 criteria fallback. | `packages/check-action/action.yml` | `action.test.mjs` base-criteria case | implemented and tested |
| LF-07 Desktop fuses set. | `apps/desktop/electron-builder.config.mjs` | `packaging.test.ts` | implemented and tested |
| LF-08 API low findings. | `terminal-socket.ts`, `usage-limits.ts`, `sshsig.ts` | `terminal-socket.test.ts`, `admin.test.ts`, `sshsig.test.ts` | implemented and tested |
| LF-09 Fixes from the independent Codex review: the card terminal opens only for the install owner; a verify during appends never reports a healthy flight log as cut; a clean monorepo's nested manifests match the bound commit, so setup runs; Safety and Material buttons ask for a signature with passkeys off; TypeScript and Go firewalls hold the same names; a Codex author run also refuses a .codex changed since the bound commit or holding a link. | `app.ts`, `flightrecorder.go`, `setup.go`, `work.ts`, `instruction-firewall.ts`, `firewall.go`, `adapter_codex.go` | `card-terminal-routes.test.ts`, `governance_test.go` TestFlightRecorderVerifyDuringAppends, `setup_test.go` TestSetupInputChangesComparesNestedManifests, `passkeys-off.test.ts`, `governance.test.ts`, `codex_project_config_test.go` | implemented and tested |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

LF-01 to LF-09 are implemented and tested, and the API, daemon, desktop and check Action tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
