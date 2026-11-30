# Quick Risk: `omp-ecosystem-phases-2-4`

## Selected mode

- **Mode:** Quick
- **Why this mode:** Implements Phase 2 quick wins (`C-005`, `C-006`, `C-009`, `C-010`) and the non-trust-surface foundations for Phase 3 (`C-007` `omp` adapter in `AwaitingConfinement`, `C-008` repo-local resource scanner/trust store) and Phase 4 (`C-011` TOCTOU-free Ed25519 signed artifact & full-tree coverage verifier). Zero trust surfaces (`policies/`, `tests/redteam/`, `.github/`, `spec/`, `kernel/`, `docs/adr/`) and zero dependencies are changed.

---

## Change

- Slug: omp-ecosystem-phases-2-4
- PR / issue: PR #275 on branch `feat/omp-ecosystem-phases-2-4` (stacked on PR #274)
- Owner: Ben Huffer
- Date: 2026-11-30
- Summary: Seven bounded, zero-dependency slices (`C-005` API `Host` header DNS-rebinding allowlist; `C-006` Markdown BiDi/remote-image/link hygiene; `C-009` workspace-aware desktop notifications + cross-tab retraction; `C-010` interactive `DiffView` file filter; `C-007` Go `ompAdapter` registered fail-closed in `AwaitingConfinement` with RPC JSONL normalizer & flag-injection guard; `C-008` symlink-safe repo-local code-bearing resource scanner & `TrustStore`; `C-011` TOCTOU-free Ed25519 signed artifact & full-tree coverage verifier).

## Scope

- Affected files/configs/docs: `services/api/src/{host-guard,host-guard.test,app,refusals}.ts`, `apps/web/src/components/viewers/{MarkdownView,markdown-view.test}.tsx`, `apps/web/src/lib/{attention,attention.test}.ts`, `apps/web/src/components/{DiffView,diff-view.test}.tsx`, `apps/desktop/src/main/{notify-policy,notify-policy.test,notifications,signed-artifact,signed-artifact.test}.ts`, `daemon/internal/runner/{adapter,adapter_test,adapter_omp,adapter_omp_test,repo_trust,repo_trust_test}.go`, and this change record.
- Controlled items touched: None (`policies/`, `tests/redteam/`, `.github/`, `spec/`, `kernel/`, `docs/adr/` are untouched).
- User-visible behavior changed? yes (Markdown remote-image blocking, multi-file diff path filter, keyed desktop notifications).
- Dependency/model/API/prompt/tool permission changed? no (`ompAdapter` stays in `AwaitingConfinement` and is refused before launch).
- Release or rollback posture changed? no

## Quick-mode screen

| Question | Answer |
|---|---|
| Consequence if wrong | Host-header false positive on a custom proxy host (configurable via `CONTROLROD_ALLOWED_HOSTS`) or UI filter glitch; `ompAdapter` fails closed by construction. |
| Reversibility | Instant: revert PR #275. |
| Detectability | High: covered by Go `-race` tests, 72 desktop tests, 12 API host-guard tests, 1,147+ web tests, and CI across Linux + macOS. |
| Exposure | Local API, web UI, desktop main process, and Go daemon runner registry. |
| Uncertainty | Low: every slice is pure, unit-tested, and independently reviewed. |
| Why Quick is enough | No trust surface, contract, dependency, database schema, or active runtime confinement boundary changes. |

## Required proof

- `pnpm --filter @control-rod/desktop test`, `typecheck`, `build`
- `pnpm --filter @control-rod/api exec vitest run src/host-guard.test.ts`, `typecheck`, `build`
- `pnpm --filter @control-rod/web typecheck`, `test`, `build`
- `go -C daemon test ./internal/runner/...`, `vet`, `-race`
- Fresh-context code review of the full diff verifying zero trust-surface edits and security invariants.

## Exit criteria

- Every file touched is listed in Scope and none is a trust surface.
- All Go, desktop, API, and web checks exit 0.
- All findings from fresh-context oversight review are resolved and regression-tested.

## Required links

- [Proof](proof.md)
- PR #275 (`feat/omp-ecosystem-phases-2-4`), stacked on PR #274 (`feat/omp-ecosystem-tier1`)

## Source-lineage note

Original Nuclear-grade template inspired by public ideas on software test documentation, verification, work records, and keeping the approved version under control, mapped in `docs/00-standards-foundation/source-map.md` and `docs/01-field-guide/source-to-concept-crosswalk.md`. No compliance claim is made.
