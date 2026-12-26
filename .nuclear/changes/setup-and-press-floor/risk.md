# Risk: package setup and the press floor

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | An author run has no network, but the next round's package setup runs on the host with network and fetches from whatever the checkout's manifests and lockfiles name. An earlier round can write an address that carries workspace data (a Go module path, a Cargo git URL, a lockfile tarball URL). | A setup step runs only when every file that decides what it fetches and from where (go.mod/go.sum/go.work, Cargo.toml anywhere/Cargo.lock, package.json and the JavaScript lockfile, pyproject.toml/uv.lock) is as in the bound commit. Otherwise that step is skipped with a plain notice; other steps still run. | A setup step that ran after one of its inputs changed. |
| R-02 | With passkeys off (the default), a person's press decided Safety and Material work, which needs an attested hardware key. The listing already refused it; the decision path checked the key only when a passkey assertion came. | An unsigned decision on Safety or Material work is refused with hardware-key-required, the same answer the listing gives. | Safety or Material work released, accepted, returned or rejected without an attested key. |
| R-03 | Fewer installs: a round after an agent added a dependency starts without installing it. | Accepted: the notice says why and that committing the change brings install back; JavaScript steps were already skipped once node_modules existed. | A report that cards stall for lack of packages. |

## Selected mode

- **Mode:** Standard
- Basis: touches `daemon/internal/runner/` (a trust surface) and a decision rule; reversible by revert; no spec or wire change.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

SP-01 and SP-02 are implemented and tested, the runner suite and the whole API suite pass.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
