# Ship: Governance ontology (CRGO), Build-Fast / Audit-Slow runtime, and Control Room HMI

Release decision: **pending final Wave 3 verification, verbatim owner-quote review in [basis](basis.md), green CI, and owner review on branch `feat/governance-control-room`. No release is authorized by this record.**

## Scope, limits, and rollback

- **Trust surfaces touched on this branch:** None. Zero files under `.github/CODEOWNERS` paths are modified or added on `feat/governance-control-room`.
- **Rollback:** Close the PR or revert/delete branch `feat/governance-control-room`. Zero database migrations, zero TypeSpec contract changes, zero kernel/WASM edits, and zero policy-file edits exist on this branch.
- **Limits:**
  1. Final full-suite verification (full `daemon/...` tests including Wave 3 `cmd/controlrod` wiring, PostgreSQL-backed `@control-rod/api` tests including `services/api/test/governance.test.ts`, and `@control-rod/web` Vitest + `check:dist`) completes after Wave 3 finishes and runs again in GitHub Actions CI.
  2. Live enforcement of pluggable Tier 2 assurance (`ssh-sk`, `oidc-enterprise`, `piv-cac`), runner-embedded Flight Recorder / Secret Guard / Instruction Firewall / Egress enforcement, Cedar policy floors, Spillage kernel state transitions, and CI ontology gating awaits the Phase 4B follow-on PRs listed below.
  3. Verbatim owner quotes for `D1`–`D7` in [basis](basis.md) should be substituted from the 2026-12-10 chat transcript by the orchestrator or owner before merge if verbatim attribution is desired; until then, they are honestly marked `none: authoring agent's choice, open to the owner` with zero fabricated quotes.
- **Monitoring after merge:** Confirm `GET /governance/ontology`, `GET /governance/matrix`, `GET /governance/oversight`, and `GET /packages/:id/aibom` return strictly read-only responses with valid SHA-256 digests and never promote `inherited-provider` or `yours-organizational` rows; confirm `controlrod tui` renders `UNAVAILABLE` / `NOT LIVE` cleanly when the API is stopped and emits zero ANSI escape codes under `NO_COLOR=1`.

## Pending Trust-Surface Sign-Off Table (Phase 4B Follow-On Queue)

Every `.github/CODEOWNERS` path below is **untouched on `feat/governance-control-room`**. Any future PR that modifies a path below requires its own change record and a sole-maintainer recorded yes under [`docs/collaboration.md#sole-maintainer-sign-off`](../../../docs/collaboration.md#sole-maintainer-sign-off) before editing or merging.

| Queue ID | `.github/CODEOWNERS` Path (Untouched Here) | Deferred Phase 4B Work Requiring Sole-Maintainer Recorded Yes | Status on `feat/governance-control-room` |
|---|---|---|---|
| TS-01 | `scripts/cr.mjs` (under `/scripts/`) | Expose `controlrod tui` / `controlrod governance` wrappers and extend offline `pnpm cr verify` to recognize authorized `PURGED_SPILLAGE` tombstones | **Untouched** — pending follow-on PR + maintainer yes |
| TS-02 | `spec/api.tsp` (and `/spec/`) | Add canonical TypeSpec contracts for governance ontology/matrix/oversight, `controlrod.aibom.v1`, Flight Recorder `privacy_mode`, `AssuranceMethod`, `OverlayManifest`/`OverlayFinding`, and Spillage tombstones; regenerate `spec/generated` | **Untouched** — pending follow-on PR + maintainer yes |
| TS-03 | `kernel/` | Enforce Tier 2 assurance floors, blind-overlay blocking rules, and Spillage lock/reintegration transitions in the Rust decision kernel | **Untouched** — pending follow-on PR + maintainer yes |
| TS-04 | `services/api/kernel/` | Rebuild committed WebAssembly kernel build from `kernel/` via `scripts/build-kernel-wasm.sh` matching `kernel/` changes | **Untouched** — pending follow-on PR + maintainer yes |
| TS-05 | `services/api/src/auth.ts` | Integrate pluggable Tier 2 verifiers (`ssh-sk` SSHSIG, `oidc-enterprise` step-up, `piv-cac`) alongside existing WebAuthn passkeys | **Untouched** — pending follow-on PR + maintainer yes |
| TS-06 | `daemon/internal/runner/` | Wire agent-unwritable Flight Recorder capture, synchronous Secret Guard, Instruction/Memory Firewall pinning, egress allow-list proxy, and Spillage local purge into live agent execution | **Untouched** — pending follow-on PR + maintainer yes |
| TS-07 | `policies/` | Replace placeholder Cedar floors with enforceable policies for Stakes Tiers (0/1/2), data-lane routing, and mandatory QA/Cybersecurity overlays | **Untouched** — pending follow-on PR + maintainer yes |
| TS-08 | `tests/redteam/` | Add adversarial red-team test cases for instruction-firewall bypass, secret-guard evasion, blind-overlay prompt injection, dwell-time spoofing, and spillage-tombstone forgery | **Untouched** — pending follow-on PR + maintainer yes |
| TS-09 | `.github/workflows/ci.yml` (and `/.github/`) | Run `python3 tools/check_governance_ontology.py` in the CI `gates` job and add cross-surface TUI/Web parity checks | **Untouched** — pending follow-on PR + maintainer yes |
| TS-10 | `packages/check-action/action.yml` | Surface Audit-Slow overlay findings and signed AIBOM digests in the repository check action | **Untouched** — pending follow-on PR + maintainer yes |
| TS-11 | `docs/adr/` | Record formal ADRs for CRGO 5-state ontology, Build-Fast/Audit-Slow overlays, Pluggable Assurance providers, ISA-101 Terminal TUI, and Spillage Cryptographic Tombstones | **Untouched** — pending follow-on PR + maintainer yes |

## Signature

No `.github/CODEOWNERS` trust surface was edited on branch `feat/governance-control-room`, so no human trust-surface signature is required for this branch and no signature, initials, or recorded yes is fabricated here. Any follow-on Phase 4B PR that touches one or more paths in the table above must obtain and record the sole maintainer's explicit yes word for word in its own `ship.md` `Signature` table per [`docs/collaboration.md#sole-maintainer-sign-off`](../../../docs/collaboration.md#sole-maintainer-sign-off).

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

All non-trust-surface CRGO ontology, governance design specifications, Go assurance/governance/TUI packages, read-only API governance routes, and Control Room UI deliverables land cleanly on `feat/governance-control-room` with zero modifications to `.github/CODEOWNERS` trust surfaces; `check_governance_ontology.py`, `check_owner_decisions.py`, `check_evidence_manifest.py`, `check_register.py`, `check_public_claims.py`, `check_originality.py`, `ng.py validate --strict-custody`, Go race tests, and TypeScript/API/Web suites pass before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
