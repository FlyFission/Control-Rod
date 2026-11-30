# Proof Record: `omp-ecosystem-phases-2-4`

- **Branch:** `feat/omp-ecosystem-phases-2-4` (stacked on `feat/omp-ecosystem-tier1` / PR #274)
- **Date:** 2026-11-30
- **Source dossier:** `/home/antigravity/FlyFission/siphon-reports/siphon-Control-Rod-from-oh-my-pi-ecosystem-2026-11-30.md`

## Automated Verification (all exit code 0)

| Command | Result |
|---|---|
| `pnpm --filter @control-rod/desktop test` | Exit 0 — 14 test files passed, 72 tests passed |
| `pnpm --filter @control-rod/desktop typecheck` | Exit 0 |
| `pnpm --filter @control-rod/desktop build` | Exit 0 |
| `pnpm --filter @control-rod/api exec vitest run src/host-guard.test.ts` | Exit 0 — 1 test file passed, 12 tests passed |
| `pnpm --filter @control-rod/api typecheck` | Exit 0 |
| `pnpm --filter @control-rod/api build` | Exit 0 |
| `pnpm --filter @control-rod/web exec vitest run src/components/viewers/markdown-view.test.tsx` | Exit 0 — 1 test file passed, 5 tests passed (includes backslash & newline protocol-relative regression tests) |
| `pnpm --filter @control-rod/web typecheck` | Exit 0 |
| `pnpm --filter @control-rod/web build` | Exit 0 (includes `check:themes`, `check:office`: 1 test file / 41 tests passed, `tsc --noEmit`, `vite build`) |
| `go -C daemon test ./internal/runner/...` | Exit 0 (`48.898s`) |
| `go -C daemon vet ./internal/runner/...` | Exit 0 |
| `go -C daemon test -race -run "TestOMP\|TestValidateSafeCLIArg\|TestScanCodeBearingResources\|TestTrustStore\|TestRegistry\|TestAwaitingConfinementIsRefused" ./internal/runner/...` | Exit 0 (`1.202s`) |

## Oversight Review Findings & Resolution

- **Fresh-context code review** audited the full diff against `feat/omp-ecosystem-tier1`:
  - **Trust surfaces:** PASS (zero edits to `policies/`, `tests/redteam/`, `.github/`, `spec/`, `kernel/`, `docs/adr/`, `package.json`, or `go.mod`).
  - **Fixed Medium security finding (`MarkdownView.tsx`):** Resolved `isRemoteImageSrc` against sentinel base `"https://x.invalid/"` so WHATWG backslash (`\\evil.com/pixel.png`) and embedded newline (`/\n/evil.com/pixel.png`) protocol-relative URLs are blocked, guarded `!src?.trim()`, and added regression tests.
  - **Fixed minor edge case (`signed-artifact.ts`):** Tightened `isStrictlyInsideDir` to `rel !== ".." && !rel.startsWith(".." + path.sep)` so legitimate filenames starting with `..foo` are not false-positived as `PATH_ESCAPE`.

## Remaining Human-Signed Trust-Surface Follow-Ups (Not Touched Here)

Per `AGENTS.md` Rule 2, these trust-surface follow-ups require sole-maintainer sign-off before editing:
1. Wiring `tests/redteam/` case **RT-026** against `daemon/internal/runner/repo_trust.go`
2. ADR 0021 outer sandbox bridge qualification + O6 single-vendor pinning before removing `AwaitingConfinement` from `ompAdapter`
3. `.github/workflows/` release signing / notarization & `@electron/fuses` CI wiring for `signed-artifact.ts`
