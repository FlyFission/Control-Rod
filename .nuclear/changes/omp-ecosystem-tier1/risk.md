# Quick Risk: `omp-ecosystem-tier1`

## Selected mode

- **Mode:** Quick
- **Why this mode:** Four bounded, reversible UI/API/desktop slices (`C-001` through `C-004`) derived from the `repo-siphon` dossier across the `oh-my-pi` ecosystem. Zero trust surfaces changed (`policies/`, `tests/redteam/`, `.github/`, `spec/`, `kernel/`, `docs/adr/` are untouched) and zero new third-party dependencies added.

---

## Change

- Slug: omp-ecosystem-tier1
- PR / issue: PR #274 on branch `feat/omp-ecosystem-tier1`
- Owner: Ben Huffer
- Date: 2026-11-30
- Summary: Four independent, zero-dependency slices implementing the surviving Tier 1 recommendations from the `oh-my-pi` ecosystem siphon dossier (`C-001` scoped SSE invalidation + org-scoped ephemeral `run-activity` push + display-rate coalescer; `C-002` tail-windowed `LogViewer` + `ResizeObserver` bottom-pinning + bounded `StoryLine`; `C-003` responsive Unified/Split `DiffView` + lazy Shiki token highlighting; `C-004` Electron desktop navigation/IPC guards, 60s crash recovery, preload isolation, persisted window bounds, and `electron-builder` trap fixes).

## Scope

- Affected files/configs/docs: `services/api/src/{events,work,app}.ts`, `apps/web/src/lib/{live,live.test,eventCoalescer,eventCoalescer.test,diffPairs,diffPairs.test}.*`, `apps/web/src/components/{AgentPanel,LogViewer,LogViewer.test,DiffView,diff-view.test}.*`, `apps/web/src/components/viewers/highlighter.ts`, `apps/web/src/features/board/board.css`, `apps/web/src/features/case/StoryLine.tsx`, `apps/desktop/src/main/{index,crash-recovery,crash-recovery.test,ipc-guard,ipc-guard.test,window-bounds,window-bounds.test}.ts`, `apps/desktop/src/preload/index.cts`, `apps/desktop/electron-builder.config.mjs`, and this change record.
- Controlled items touched: None (`policies/`, `tests/redteam/`, `.github/`, `spec/`, `kernel/`, `docs/adr/` are untouched).
- User-visible behavior changed? yes (faster live run updates, bounded log rendering, split/highlighted diffs, hardened desktop shell).
- Dependency/model/API/prompt/tool permission changed? no
- Release or rollback posture changed? no

## Quick-mode screen

| Question | Answer |
|---|---|
| Consequence if wrong | UI rendering glitches or overly aggressive desktop navigation blocking; zero kernel, policy, or audit-chain risk. |
| Reversibility | Instant: revert PR #274. |
| Detectability | High: covered by 42 desktop tests, 1,140 web tests, 41 office contract tests, typechecks, and CI. |
| Exposure | Local web workspace, local API SSE stream, and local Electron desktop shell. |
| Uncertainty | Low: every slice is bounded, unit-tested, and independently reviewed. |
| Why Quick is enough | No trust surface, contract, dependency, database schema, or security-floor claim changes. |

## Required proof

- `pnpm --filter @control-rod/desktop test`, `typecheck`, `build`
- `pnpm --filter @control-rod/api typecheck`, `build`
- `pnpm --filter @control-rod/web typecheck`, `test`, `build`
- Fresh-context code review of the full diff verifying zero trust-surface edits and org-scoped SSE filtering.

## Exit criteria

- Every file touched is listed in Scope and none is a trust surface.
- All desktop, API, and web typechecks, tests, and builds exit 0.
- Fresh-context code review returns PASS.

## Required links

- [Proof](proof.md)
- PR #274 (`feat/omp-ecosystem-tier1`)

## Source-lineage note

Original Nuclear-grade template inspired by public ideas on software test documentation, verification, work records, and keeping the approved version under control, mapped in `docs/00-standards-foundation/source-map.md` and `docs/01-field-guide/source-to-concept-crosswalk.md`. No compliance claim is made.
