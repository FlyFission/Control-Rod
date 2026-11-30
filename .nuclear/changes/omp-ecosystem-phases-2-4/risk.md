# Risk Record: `omp-ecosystem-phases-2-4`

## Selected mode

- **Mode:** Standard
- **Why this mode:** Implements Phase 2 quick wins (`C-005`, `C-006`, `C-009`, `C-010`) and the non-trust-surface foundations for Phase 3 (`C-007` `omp` adapter in `AwaitingConfinement`, `C-008` repo-local resource scanner/trust store) and Phase 4 (`C-011` TOCTOU-free Ed25519 signed artifact & full-tree coverage verifier). Zero trust surfaces (`policies/`, `tests/redteam/`, `.github/`, `spec/`, `kernel/`, `docs/adr/`) and zero dependencies are changed.

---

## Change

- **Slug:** `omp-ecosystem-phases-2-4`
- **Branch:** `feat/omp-ecosystem-phases-2-4` (stacked on `feat/omp-ecosystem-tier1`)
- **Date:** 2026-11-30
- **Summary:**
  - **Phase 2 (`C-005`, `C-006`, `C-009`, `C-010`):** API `Host` header DNS-rebinding allowlist (`services/api/src/host-guard.ts`), Markdown BiDi/remote-image/link hygiene (`MarkdownView.tsx`), workspace-aware desktop notification policy + cross-tab retraction (`notify-policy.ts`, `notifications.ts`, `attention.ts`), and interactive file-path filtering in `DiffView.tsx`.
  - **Phase 3 Foundation (`C-007`, `C-008`):** Go `ompAdapter` registered as `AwaitingConfinement` (fail-closed per ADR 0021 until outer sandbox + single-vendor pinning are qualified) with RPC JSONL event normalization and flag-injection guard (`daemon/internal/runner/adapter_omp.go`), plus pure symlink-safe `ScanCodeBearingResources` & `TrustStore` (`daemon/internal/runner/repo_trust.go`).
  - **Phase 4 Foundation (`C-011`):** Zero-dependency TOCTOU-free Ed25519 signed artifact & full-tree coverage verifier (`apps/desktop/src/main/signed-artifact.ts`).

## Scope

- **Trust surfaces touched:** None (`policies/`, `tests/redteam/`, `.github/`, `spec/`, `kernel/`, `docs/adr/` are untouched).
- **Dependencies added:** None.
- **Database migrations:** None.
- **Reversibility:** Instant (revert feature branch).

## Required proof

- `go -C daemon test ./internal/runner/...`
- `pnpm --filter @control-rod/desktop test && pnpm --filter @control-rod/desktop typecheck && pnpm --filter @control-rod/desktop build`
- `pnpm --filter @control-rod/api typecheck && pnpm --filter @control-rod/api build` + Vitest unit test for `host-guard.test.ts`
- `pnpm --filter @control-rod/web typecheck && pnpm --filter @control-rod/web test && pnpm --filter @control-rod/web build`
- Fresh-context oversight code review of full diff.
