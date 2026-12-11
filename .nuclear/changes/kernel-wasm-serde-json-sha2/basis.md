# Basis: kernel WebAssembly rebuild for serde_json 1.0.157 and sha2 0.11.3

**Change slug:** `kernel-wasm-serde-json-sha2`
**Related risk record:** `risk.md`
**Owner:** Ben Huffer
**Date:** 2026-12-10
**Decision this basis supports:** whether pull request #409 (Dependabot) is merged.

## Mission / need

Dependabot bumps `serde_json` 1.0.154 to 1.0.157 and `sha2` 0.11.1 to 0.11.3 in `Cargo.lock` (four lines). Both crates are compiled into the Rust kernel, so the WebAssembly the control plane runs (`services/api/kernel/controlrod_kernel_bg.wasm`) changes when they do, and the `kernel-wasm` CI job, which rebuilds the binary and compares it with the committed one, failed on the Dependabot head. Upstream notes: `serde_json` 1.0.157 validates `RawValue` contents when deserializing from a map and prevents a stack overflow on nested `RawValue`; 1.0.155 and 1.0.156 are a precision fix, a buffering change and a UTF-8 error-message fix; `sha2` 0.11.3 fixes the aarch64 and riscv backends.

## Scope

In scope: the rebuilt `services/api/kernel/controlrod_kernel_bg.wasm`, the four `Cargo.lock` lines Dependabot changed, and this packet. Out of scope: any change to `kernel/` source, to the JavaScript binding beside the binary (unchanged by the rebuild), or to the build script.

## Fixed inputs

The binary is generated, never edited by hand: `scripts/build-kernel-wasm.sh` with the Rust version pinned in `mise.toml` (1.97.0) and `wasm-bindgen-cli` 0.2.104. The CI job `kernel-wasm` rebuilds it from the Rust source and fails on any difference.

## Assumptions and invalidation triggers

| Assumption | Basis | Invalidation trigger |
|---|---|---|
| The pinned tools here build what CI builds. | The same tools rebuilt main's committed binary with no difference (E-02), and CI rebuilds and compares on the final head (E-01). | A `kernel-wasm` failure on the final head. |
| The two crates are the upstream releases Dependabot named. | `Cargo.lock` carries their checksums; the lockfile diff is four lines (E-04). | A checksum or version in the lockfile that differs from the crates.io release. |

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md). Sign-off rule: [sole-maintainer sign-off](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Exit criteria

The committed `services/api/kernel/controlrod_kernel_bg.wasm` equals what CI rebuilds from the source and lockfile on the final head, every CI job is green on that head, the owner's yes is recorded in the Signature table, and nothing else under `services/api/kernel/` or `kernel/` changes.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
