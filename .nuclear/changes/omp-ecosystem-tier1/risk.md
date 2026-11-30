# Risk Record: `omp-ecosystem-tier1`

## Selected mode

- **Mode:** Standard
- **Why this mode:** Four bounded, reversible UI/API/desktop slices (`C-001` through `C-004`) derived from the `repo-siphon` dossier across the `oh-my-pi` ecosystem. Zero trust surfaces changed (`policies/`, `tests/redteam/`, `.github/`, `spec/`, `kernel/`, `docs/adr/` are untouched) and zero new third-party dependencies added.

---

## Change

- **Slug:** `omp-ecosystem-tier1`
- **Branch:** `feat/omp-ecosystem-tier1`
- **Base commit:** `47a2955ec1ff1d81e6b17fcbaa9b0c0c81deda11`
- **Date:** 2026-11-30
- **Summary:** Four independent, zero-dependency slices implementing the surviving Tier 1 recommendations from the `oh-my-pi` ecosystem siphon dossier:
  - `C-001`: Scoped SSE invalidations in `apps/web/src/lib/live.ts`, org-scoped ephemeral `run-activity` SSE notifications from `services/api/src/work.ts` + `app.ts`, display-rate `eventCoalescer.ts`, and adaptive `RunTranscript` polling.
  - `C-002`: Tail-windowed `LogBody` (`apps/web/src/components/LogViewer.tsx`), `ResizeObserver` non-yanking bottom-pinning in `AgentPanel.tsx`, and bounded `StoryLine` text (`StoryLine.tsx`).
  - `C-003`: Responsive Unified/Split toggle, collapsible file sections + file jump bar, lazy JS-regex Shiki token highlighting (`highlighter.ts` + `codeLang`), and stale-guarded refresh in `DiffView.tsx` + `board.css`.
  - `C-004`: Electron desktop shell hardening (`will-redirect` / `will-frame-navigate` / `will-attach-webview` guards, global `ipcMain` sender guard, 60s-windowed `render-process-gone` crash recovery, preload listener `try/catch` isolation, persisted window bounds with offscreen rehoming, and macOS/Linux `electron-builder.config.mjs` trap fixes).

## Scope

- **Affected areas:** `services/api/src/`, `apps/web/src/`, `apps/desktop/src/`, `apps/desktop/electron-builder.config.mjs`, `.nuclear/changes/omp-ecosystem-tier1/`.
- **Trust surfaces touched:** None. (`policies/`, `tests/redteam/`, `.github/`, `spec/`, `kernel/`, `docs/adr/` are untouched.)
- **Dependencies added:** None.
- **Database migrations:** None.
- **Reversibility:** Instant (revert feature branch).

## Required proof

- `pnpm --filter @control-rod/web test`
- `pnpm --filter @control-rod/web typecheck`
- `pnpm --filter @control-rod/desktop test`
- `pnpm --filter @control-rod/desktop typecheck`
- `pnpm --filter @control-rod/api typecheck`
- `pnpm build`
- Fresh-context code review of the full diff before merge.
