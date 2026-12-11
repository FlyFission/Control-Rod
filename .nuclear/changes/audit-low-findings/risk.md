# Risk: close the low findings of the December security review

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | The signing policy could accept, with no person, a change that rewrites the instructions later agents follow. | A change whose patch touches an agent instruction file is never accepted by policy; the binding sentence names the files. | A policy accept of such a change. |
| R-02 | A Codex author round could start in a checkout whose `.codex` folder an earlier round wrote. | The Codex author launch refuses unless every `.codex` folder up to the repository root is committed and unchanged. | A Codex author launch with an uncommitted `.codex`. |
| R-03 | A truncated flight recorder log still verified. | A head anchor beside the log; verify and open fail when the log ends before it or disagrees with it. | A shortened log that verifies. |
| R-04 | Some agent instruction names were not held by the firewall. | Names added to the Go firewall list. | A listed name that passes. |
| R-05 | CI checkouts kept the job token in the Git config, tool installers were unpinned, and desktop main-process and CLI files had no code owner. | `persist-credentials: false`, a pinned mise and Node, and CODEOWNERS entries. | A checkout that keeps the token. |
| R-06 | The check Action fell back to the previous commit's criteria when no base was known. | It refuses with an error verdict instead. | A check run against HEAD~1 criteria. |
| R-07 | Desktop builds left Node debugging switches on. | Electron fuses turn off inspect arguments and load only from the app archive. | A build without the fuses. |
| R-08 | A legitimate change to agent instructions, or a repository that commits a changed `.codex`, now needs a person. | Accepted: that is the point of R-01 and R-02. The refusal says what to do. | A report that the refusal blocks committed, unchanged settings. |

## Selected mode

- **Mode:** Standard
- Basis: touches trust surfaces (`.github/`, `packages/check-action/action.yml`, `daemon/internal/runner`, `daemon/internal/governance`) and what the signing policy may accept on its own; reversible by revert; no spec or wire change.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

LF-01 to LF-08 are implemented and tested, and the API, daemon, desktop and check Action tests pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
