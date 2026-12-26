# Ship: kernel WebAssembly rebuild for serde_json 1.0.157 and sha2 0.11.3

Release decision: **approved for merge: signed by the sole maintainer's recorded yes (see Signature).**

- **Proposed:** squash-merge pull request #409.
- **Not claimed:** why the binary grew by 8,460 bytes (409,645 to 418,105); it comes from the two upgraded crates, and which part was not traced. A review of the crates' code.

## Signature

Recorded under [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

| Field | Entry |
|---|---|
| Decision | Approve: pull request #409 as it stood at `cbab98b6` |
| Trust-surface files | `services/api/kernel/controlrod_kernel_bg.wasm` |
| Question | The paragraph quoted word for word below, asked by the agent in the owner's omp session on 2026-12-10, after the merge of #411 at 19:00:39 UTC and before 19:18 UTC (14:18 America/New_York) |
| Answer | "Yes, I approve pushing cbab98b6 to #409 and merging it. Record it, then merge once CI is green.", Ben Huffer, project owner and sole maintainer, in the same session, 2026-12-10, after the question and before 19:18:31 UTC (14:18 America/New_York); the chat does not carry a finer timestamp |
| Head when asked | `cbab98b6`, the commit the owner approved, on top of the Dependabot head `5903c520`. After the yes, only this record was added; it touches nothing under `services/api/kernel/` |
| Recorded by | An agent working for the owner in that session, from the owner's answer. Ben Huffer did not write this entry, and no signature or initials were typed for him |

The question, word for word:

> #409 (`serde_json` 1.0.154 to 1.0.157 and `sha2` 0.11.1 to 0.11.3, a four-line change to `Cargo.lock`) needs a rebuilt kernel binary, because the `kernel-wasm` check compares the committed `services/api/kernel/controlrod_kernel_bg.wasm` with a fresh build and they no longer match. That file is under `/services/api/kernel/`, a trust surface, and it is compiled from the Rust kernel with the two upgraded crates inside it. The rebuild is commit `cbab98b6`: that one file changes, from SHA-256 `406cd5a8865fb49227052e362dbf7f8a4d58bb33872465b4fec692b583194dba` to `2fed986e1a740b98e08f409ded262b6af33f85b107e4bfc241e734a5af804296`. Do you approve pushing `cbab98b6` to #409 and merging it?

## Rollback and monitoring

Rollback: revert the merge, which restores the previous binary and the previous crate versions together. Watch the next CI runs on `main`, in particular `kernel-wasm` and the API tests.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

The committed `services/api/kernel/controlrod_kernel_bg.wasm` equals what CI rebuilds from the source and lockfile on the final head, every CI job is green on that head, the owner's yes is recorded in the Signature table, and nothing else under `services/api/kernel/` or `kernel/` changes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
