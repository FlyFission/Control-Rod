# Trace: kernel WebAssembly rebuild for serde_json 1.0.157 and sha2 0.11.3

| ID | Requirement | Tests | Disposition |
|---|---|---|---|
| T-01 | The committed binary equals the build from the source and lockfile. | CI job `kernel-wasm` on the final head; local rebuilds | checked (E-01, E-02) |
| T-02 | The kernel still decides as before. | Kernel table test, `cargo test --locked`, `kernel-boundary` | checked (E-03) |
| T-03 | Only the binary and the four lockfile lines change. | `evidence/cargo-lock.diff`, `evidence/wasm-digests.txt` | checked (E-04) |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

The committed `services/api/kernel/controlrod_kernel_bg.wasm` equals what CI rebuilds from the source and lockfile on the final head, every CI job is green on that head, the owner's yes is recorded in the Signature table, and nothing else under `services/api/kernel/` or `kernel/` changes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
