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

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

LF-01 to LF-08 are implemented and tested, and the API, daemon, desktop and check Action tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
