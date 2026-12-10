# Plan: kernel WebAssembly rebuild for serde_json 1.0.157 and sha2 0.11.3

1. Rebuild the binary on the Dependabot branch with the pinned tools, after checking that the same tools reproduce main's committed binary byte for byte (E-02).
2. Run the kernel tests locally (E-03) and keep the old and new digests and the dependency diff (E-04).
3. Ask the owner about the pull request and the exact commit; record the yes in the Signature table on the pull request branch.
4. Push, wait for every CI job on the final head including `kernel-wasm` (E-01), then squash-merge.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

The committed `services/api/kernel/controlrod_kernel_bg.wasm` equals what CI rebuilds from the source and lockfile on the final head, every CI job is green on that head, the owner's yes is recorded in the Signature table, and nothing else under `services/api/kernel/` or `kernel/` changes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
