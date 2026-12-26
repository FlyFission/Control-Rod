# Plan: Governance ontology (CRGO), Build-Fast / Audit-Slow runtime, and Control Room HMI

Work is organized into four non-trust-surface phases delivered on branch `feat/governance-control-room`, followed by an explicit **Phase 4B Trust-Surface Follow-On Queue** separated for owner review and sole-maintainer sign-off.

## Phase 1 — CRGO v1.0 Ontology & Copyright/Honesty Gate

1. Author the Apache-2.0, clean-room Control Rod Governance Ontology in `governance/ontology.json` (9 families, 36 controls, 5-state honest status taxonomy, 5 runtime enforcement modes) constrained by JSON Schema Draft 2020-12 in `governance/schema.json` and documented in `governance/README.md`.
2. Document the three-tier copyright/license hygiene policy (Tier-1 federal public domain in `lineage`; bare-ID-only Tier-2/Tier-3 pointers in `orientation`) and non-compliance honesty rules in `docs/governance/copyright-and-honesty.md`.
3. Implement mechanical validation and deterministic computed summaries (`AGENTS.md` Rule 5) in `tools/check_governance_ontology.py` with unit tests in `tools/test_check_governance_ontology.py`.

## Phase 2 — Architecture & Overlay Specifications

1. Author the unified design specification in `docs/superpowers/specs/2026-12-10-control-room-terminal-and-audit-slow-design.md` covering:
   - Customer-Responsibility Control Plane (100% inside the customer's trust boundary, preserving inherited model-provider certifications).
   - Three-layer **Build Fast, Audit Slow** execution, blind cross-vendor verification, and universal stakes-based assurance pipeline.
   - Symmetric 4-Level ISA-101 Control Room HMI (L1 Site Overview & Annunciator, L2 Quiet Fleet/Plant, L3 30-Second Decision Instrument, L4 Forensic Vault & CRGO Matrix) and the 5 Non-Negotiable Control Room Laws.
   - Four-phase **Spillage Purge & Attested Reintegration** lifecycle with cryptographic tombstones.
2. Author the pluggable QA & Cybersecurity skill overlay contract (`controlrod.overlay.v1` and `controlrod.overlay.findings.v1`) in `docs/governance/overlay-contract.md` specifying read-only blind snapshots, SHA-256 content-digest pinning, Stage-1 grounding (`stage1_deterministic`, `stage2_blind_model_grounded`, `unverified_note`), deterministic fingerprint deduplication, and CRGO rollup semantics.

## Phase 3 — Non-Trust-Surface Core Runtime (Go Packages & Read-Only API)

1. **Pure-Go Pluggable Assurance & Stakes Policy (`daemon/internal/assurance/`):**
   - Implement canonical RFC 8785-style decision payload hashing and verification (`envelope.go`), stakes-tier policy evaluation (`policy.go`), and pure-Go OpenSSH `SSHSIG` hardware-key (`sk-ssh-ed25519@openssh.com`, `sk-ecdsa-sha2-nistp256@openssh.com` with touch/user-presence enforcement) plus `session`, `webauthn-fido2`, and `oidc-enterprise`/`piv-cac` verification contracts (`sshsig.go`, `assurance_test.go`).
2. **Pure-Go Governance, Flight Recorder, Firewall, Overlays, AIBOM & Audit-Slow Engine (`daemon/internal/governance/`):**
   - `ontology.go`: Load, validate, and hash `governance/ontology.json` against `governance/schema.json`.
   - `flightrecorder.go`: Agent-unwritable append-only hash-chained JSONL Flight Recorder supporting `metadata-only` and `content-masked` modes, chain verification (`VerifyChain`), and safe allow-listed `SpillagePurge` writing cryptographic `SpillageTombstone` records without mutating prior log links.
   - `firewall.go`: Standing Instruction & Memory Firewall (`CR-MEM-01`) scanning paths and unified diffs for modifications to instruction files (`CLAUDE.md`, `AGENTS.md`, hooks, MCP configs, trust-surface paths).
   - `overlays.go`: Pinned overlay manifest validation, Stage-1 grounding gate (downgrading unverified model claims to non-blocking `unverified_note`), and deterministic fingerprint deduplication.
   - `aibom.go`: Deterministic `controlrod.aibom.v1` generation, canonical JSON serialization, and digest verification.
   - `audit.go`: Oversight Health Gauge computation (override rate, median dwell time, blind catch rate, minimum-sample guard), CRGO 5-state live audit rollup, Markdown report rendering, and self-contained offline audit bundle export.
   - `governance_test.go`: Race-tested unit and integration suite covering all six modules.
3. **Read-Only Governance API Routes (`services/api/src/governance.ts`, `services/api/src/app.ts`, `services/api/test/governance.test.ts`):**
   - Mount four strictly read-only endpoints (zero DB writes, zero schema migrations): `GET /governance/ontology`, `GET /governance/matrix`, `GET /governance/oversight`, and `GET /packages/:id/aibom`.
   - Ensure live database signals annotate `evidenced-runtime`/`partial`/`gap` controls honestly without ever promoting `inherited-provider` or `yours-organizational` rows.

## Phase 4 — Symmetric Control Room HMI (Terminal TUI, Daemon Subcommands, Web Matrix) & Change Record

1. **Pure-Go ISA-101 Control Room TUI (`daemon/internal/tui/` & `daemon/cmd/controlrod/`):**
   - Implement 4-level ISA-101 rendering (`model.go`, `palette.go`, `render.go`, `client.go`, `runner.go`, `tui_test.go`) using pure Go stdlib, paired shape glyphs, `NO_COLOR=1` zero-ANSI safety, honest `UNAVAILABLE`/`NOT LIVE` degradation, exception folding above 40 rows, and daemon CLI wiring (`daemon/cmd/controlrod/tui_cmd.go`, `daemon/cmd/controlrod/governance_cmd.go`).
2. **Web Control Room Governance Matrix (`apps/web/src/`):**
   - Wire read-only API types and client helpers (`apps/web/src/api/types.ts`, `apps/web/src/api/client.ts`) and build the L4 Living CRGO 5-State Control Matrix and Oversight Health Gauge components with strict palette/glyph parity and explicit non-compliance framing.
3. **Change Record & Trust-Surface Verification (`.nuclear/changes/governance-ontology-control-room/`):**
   - Author this six-file change record (`risk.md`, `basis.md`, `plan.md`, `trace.md`, `verification.md`, `ship.md`), confirm zero `.github/CODEOWNERS` modifications, and validate against `check_owner_decisions.py`, `check_evidence_manifest.py`, `check_register.py`, `check_governance_ontology.py`, and `ng.py validate --strict-custody`.

## Phase 4B — Trust-Surface Follow-On Queue (Separate PRs, Held Pending Sole-Maintainer Sign-Off)

The following integrations touch `.github/CODEOWNERS` paths and are explicitly **out of scope** for `feat/governance-control-room`. Each requires its own focused PR and sole-maintainer recorded yes (`docs/collaboration.md#sole-maintainer-sign-off`) before editing:

1. `/spec/` (including `spec/api.tsp` and generated outputs): Formalize TypeSpec contracts for governance ontology/matrix/oversight, AIBOM, Flight Recorder `privacy_mode`, pluggable `AssuranceMethod`, Overlay manifests/findings, and Spillage tombstones; regenerate via `pnpm spec`.
2. `/kernel/` and `/services/api/kernel/`: Enforce Tier 2 assurance floors, blind-overlay blocking rules, and Spillage lock/reintegration state transitions in the Rust/WASM decision kernel and rebuild committed WASM artifacts.
3. `/services/api/src/auth.ts`: Wire `ssh-sk` (SSHSIG), `oidc-enterprise` step-up, and `piv-cac` verifiers alongside existing WebAuthn passkeys for Tier 2 decision signing.
4. `/daemon/internal/runner/`: Wire agent-unwritable Flight Recorder capture, synchronous Secret Guard, Standing Instruction & Memory Firewall pre-dispatch pinning, egress allow-list enforcement, and Spillage local purge into the live runner loop.
5. `/policies/`: Replace placeholder Cedar floors with enforceable policies for Stakes Tiers, data-lane disclosure routing, and mandatory QA/Cybersecurity overlays.
6. `/tests/redteam/`: Add adversarial regression fixtures for instruction-firewall bypass, secret-guard evasion, prompt-injected blind overlays, dwell-time spoofing, and spillage-tombstone forgery.
7. `/scripts/` (including `scripts/cr.mjs`): Expose `controlrod tui`, `controlrod governance ...`, and authorized `PURGED_SPILLAGE` tombstone recognition in `pnpm cr verify`.
8. `/.github/` (including `.github/workflows/ci.yml`) and `/packages/check-action/action.yml`: Add `python3 tools/check_governance_ontology.py` to CI `gates` and wire Audit-Slow overlay/AIBOM checks into CI and the GitHub Action.
9. `/docs/adr/`: Publish formal ADRs for CRGO 5-state ontology, Build-Fast/Audit-Slow overlays, Pluggable Assurance providers, ISA-101 Terminal TUI, and Spillage Cryptographic Tombstones.

## Required links

[Risk](risk.md), [basis](basis.md), [plan](plan.md), [trace](trace.md), [verification](verification.md), [ship](ship.md).

## Exit criteria

All non-trust-surface CRGO ontology, governance design specifications, Go assurance/governance/TUI packages, read-only API governance routes, and Control Room UI deliverables land cleanly on `feat/governance-control-room` with zero modifications to `.github/CODEOWNERS` trust surfaces; `check_governance_ontology.py`, `check_owner_decisions.py`, `check_evidence_manifest.py`, `check_register.py`, `check_public_claims.py`, `check_originality.py`, `ng.py validate --strict-custody`, Go race tests, and TypeScript/API/Web suites pass before merge.

## Source-lineage note

Local engineering evidence using the repository workflow, not a compliance certification. Workflow source map: https://github.com/FlyFission/nuclear-grade-context-engineering/blob/main/docs/00-standards-foundation/source-map.md.
