# Risk: kernel WebAssembly rebuild for serde_json 1.0.157 and sha2 0.11.3

- **Mode:** Standard
- Execution owner: Dependabot (the dependency bump); an agent (omp) for the owner (the rebuild and this packet).
- Decision owner: Ben Huffer. Trust surface touched: `services/api/kernel/` (the generated kernel WebAssembly), signed under sole-maintainer sign-off (see [ship](ship.md)).
- Scope: see [basis](basis.md).

| ID | Risk | Control | Stop condition |
|---|---|---|---|
| R-01 | The new crates change a decision the kernel makes. | The kernel table test (3/3), `cargo test --locked` (all crates pass) and the API's `kernel-boundary` tests (6/6) pass on the rebuilt binary (E-03); the CI `kernel-wasm` job also runs the table test. | Any failing kernel test. |
| R-02 | The committed binary is not what the source builds. | Built twice locally with the same digest, matches CI's rebuild on the final head (E-01, E-02). | A `kernel-wasm` failure. |
| R-03 | The binary grew 8,460 bytes (about 2%) and the cause is unexplained. | Recorded here; the growth is inside the two upgraded crates' code, since the Rust source and the JavaScript binding did not change. It is not traced further. | An unexpected capability or import in the binary found on later review. |
| R-04 | A tool version differs between here and CI. | `rustc 1.97.0` and `wasm-bindgen-cli 0.2.104` are the pins; CI rebuilds with them and fails on any difference (E-01). | A `kernel-wasm` failure. |

## Selected mode

- **Mode:** Standard
- Basis: a rebuilt, generated kernel binary under a trust surface (`/services/api/kernel/`), after a dependency bump.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

The committed `services/api/kernel/controlrod_kernel_bg.wasm` equals what CI rebuilds from the source and lockfile on the final head, every CI job is green on that head, the owner's yes is recorded in the Signature table, and nothing else under `services/api/kernel/` or `kernel/` changes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
