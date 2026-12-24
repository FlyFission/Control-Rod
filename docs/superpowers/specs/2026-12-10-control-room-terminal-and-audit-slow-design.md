# Control Room Terminal (`controlrod tui`) and Build Fast, Audit Slow Architecture

Design specification, 2026-12-10. Branch: `feat/governance-control-room`.

This specification extends the visual language and instrument rules established in [`2026-11-24-control-room-redesign.md`](2026-11-24-control-room-redesign.md) and [`2026-11-23-plant-view-design.md`](2026-11-23-plant-view-design.md) into a unified, customer-hosted governance architecture:

1. A **Customer-Responsibility Control Plane** running entirely inside the customer's trust boundary.
2. A three-layer **Build Fast, Audit Slow** execution, blind verification, and stakes-based assurance pipeline.
3. A **Symmetric 4-Level ISA-101 Control Room HMI** shared across Terminal (`controlrod tui`) and Web (`apps/web/`).
4. **Spillage Purge & Attested Reintegration**, extending SCRAM for sensitive-data incidents.
5. An explicit **Trust-Surface Sign-Off Queue** mapping every `.github/CODEOWNERS` touchpoint to sole-maintainer sign-off ([`docs/collaboration.md`](../../collaboration.md#sole-maintainer-sign-off)).

> **Boundary and honesty notice (see [`docs/boundary.md`](../../boundary.md) and [`docs/qa-standards.md`](../../qa-standards.md)).**
> Control Rod is not a quality assurance program, is not certified or assessed against any regulatory standard, and makes no compliance claim on behalf of any deployment. Throughout this document, **runtime technical evidence** (what Control Rod records, checks, hashes, and signs locally) is kept strictly distinct from **inherited provider certifications** (third-party vendor programs under the customer's own contracts) and **organizational controls** (what the customer's QA, security, legal, and audit teams own and decide).

## Document status legend

| Status | Meaning |
| --- | --- |
| **Built** | Implemented on `main` with tests (see [`docs/status.md`](../../status.md)). |
| **Partial** | Present in part on `main`; gaps named inline. |
| **Proposed (non-trust-surface)** | Buildable in a normal PR once approved, outside `.github/CODEOWNERS` paths. |
| **Proposed (CODEOWNERS)** | Touches a protected trust surface; requires a `.nuclear/changes/<slug>/` record and sole-maintainer recorded sign-off before editing (Section 5). |

---

## 1. Shared Responsibility & Customer-Responsibility Control Plane

### 1.1 The customer-side custody gap

Organizations adopting coding agents already procure frontier models through enterprise agreements with Anthropic, OpenAI, Google, AWS Bedrock, GCP Vertex, Azure OpenAI, or self-hosted inference clusters. Under those agreements, model providers hold their own audited attestations (for example, SOC 2 Type II, ISO/IEC 27001, ISO/IEC 42001, HIPAA Business Associate Agreements, or FedRAMP authorizations for eligible government clouds).

Those provider-side programs do not answer the questions an internal auditor, quality assessor, or incident responder asks on the **customer side** of the shared-responsibility boundary:

- Which agent runtime binary and model touched which repository revision?
- Under what OS confinement policy, data lane, and egress rules did the session run?
- Did an independent agent from a different vendor verify the diff blindly, without reading the author's persuasive rationale?
- Which deterministic checks ran, with what recorded inputs, outputs, and digests?
- Which qualified human reviewed the bound digest, under what authentication strength, and when?

Control Rod is designed to fill that customer-side custody and technical-evidence gap without inserting FlyFission into the customer's data path.

### 1.2 100% inside the customer's trust boundary

- **No FlyFission SaaS dependency:** The control plane (`services/api/`), database (PostgreSQL per [ADR 0006](../../adr/0006-postgres-everywhere.md)), web UI (`apps/web/`), Go run daemon (`daemon/`), and Terminal Control Room (`controlrod tui`) run entirely on customer-controlled hardware (developer workstation, self-hosted VPC, or on-premises enclave).
- **Zero telemetry exfiltration and zero cloud lock-in:** Control Rod sends no prompts, diffs, event-chain entries, or usage metadata to FlyFission. Model API traffic flows directly from the customer's environment to the customer's contracted model endpoints (or local Ollama / self-hosted inference), preserving the customer's existing provider agreements and inherited vendor certifications intact.
- **Offline verification:** Exported inclusion proofs and time-window bundles verify offline via `pnpm cr verify` with Node 22 and a trusted signer key SHA-256, requiring no running Control Rod database or network access ([`docs/auditing.md`](../../auditing.md)). For disconnected enclaves, Control Rod is designed to operate with local inference and offline verification with no external network requirement.

### 1.3 Shared Responsibility Matrix

| Control Domain | Inherited Provider Certifications & Agreements (Vendor / Cloud Host) | Runtime Technical Evidence Plane (Control Rod — Customer-Hosted) | Organizational Controls (Customer QA / Security / Legal — "Yours") |
| --- | --- | --- | --- |
| **Model hosting & data handling** | Provider infrastructure security, ZDR / enterprise API terms, SOC 2, ISO 27001/42001, HIPAA BAA, FedRAMP (per customer's contract with Anthropic, OpenAI, Google, etc.) | Data-lane disclosure gate ([ADR 0021](../../adr/0021-native-cli-sandboxes.md)) routing each lane only to customer-approved endpoints; planned egress allow-list enforcement; signed run attestations | Vendor qualification, contract/BAA execution, deciding which providers are authorized for each data lane |
| **Execution confinement** | N/A (runs on customer host) | Native OS confinement drivers ([ADR 0010](../../adr/0010-sandbox-drivers.md)), isolated git worktrees, synchronous secret guard, instruction/memory firewall, honest recording of unenforced boundaries | Host hardening, OS patch management, endpoint EDR, defining allowable tool permissions |
| **Custody & audit trail** | Provider API billing/access logs | Agent-unwritable Flight Recorder (`metadata-only` / `content-masked`), append-only hash-chained event log, passkey/hardware seals, offline `pnpm cr verify` | Retention schedule, legal hold, external witnessing / backup vaulting, periodic independent audits |
| **Verification & QA** | Provider model safety testing & model cards | Blind cross-vendor Audit-Slow verification, Stage-1 deterministic claim checks, digest-pinned QA & Cybersecurity overlays, signed AIBOM, drift probes | Formal QA program (e.g., 10 CFR 50 App. B / NQA-1 / ISO 9001 orientation per [`docs/qa-standards.md`](../../qa-standards.md)), tool qualification, nonconformance disposition |
| **Human authority & sign-off** | Customer IdP availability (Entra, Okta, PKI) | Human-only kernel decisions, stakes-based pluggable assurance (Session, WebAuthn, SSH-SK, OIDC step-up, PIV/CAC), Oversight Health Gauge | Signer qualification & training, separation of duties, organizational approval policy, final release / IFC authority |
| **Incident & spillage response** | Vendor deletion / incident SLA under enterprise contract | SCRAM & Spillage trip, Flight Recorder blast-radius manifest, local purge + cryptographic tombstones, signed vendor-deletion packet, attested reintegration | Breach determination, regulatory notification, submitting vendor deletion requests, root-cause corrective action |

### 1.4 Trust boundary topology

```mermaid
flowchart LR
  subgraph CUSTOMER["Customer Trust Boundary (Workstation / VPC / Enclave — Zero FlyFission Cloud)"]
    DEV["Human Engineer / Reviewer"]
    TUI["controlrod tui (Terminal HMI)"]
    WEB["apps/web (Web HMI)"]
    API["Control Plane + Kernel (Fastify + WASM + Postgres)"]
    DAEMON["Go Run Daemon + Flight Recorder (Agent-Unwritable)"]
    WT["Isolated Worktree + OS Confinement"]
    AS["Audit-Slow Pipeline (Blind Checker + Overlays + Stage-1)"]
    VAULT["Append-Only Event Chain + AIBOM + Seals"]

    DEV --> TUI
    DEV --> WEB
    TUI --> API
    WEB --> API
    TUI -. "Local SSH-SK / PIV Sign" .-> DAEMON
    API --> VAULT
    API --> DAEMON
    DAEMON --> WT
    DAEMON --> VAULT
    VAULT --> AS
    AS --> VAULT
  end

  subgraph PROVIDERS["Customer-Contracted Model Providers (Preserved Vendor Certs & Terms)"]
    P1["Anthropic / Claude"]
    P2["OpenAI / Codex"]
    P3["Google / Gemini"]
    P4["Local / Enclave Inference (Ollama / vLLM)"]
  end

  subgraph AUDITOR["Independent Auditor (Offline)"]
    CLI["pnpm cr verify --trusted-key ..."]
  end

  WT -- "Disclosure-Gated API Traffic" --> P1
  WT -- "Disclosure-Gated API Traffic" --> P2
  AS -- "Cross-Vendor Blind Check" --> P3
  WT -- "Restricted / Sovereign Lane" --> P4
  VAULT -- "Sealed Export Bundle" --> CLI
```

---

## 2. Build Fast, Audit Slow Architecture

Governance breaks down in two opposite failure modes:

1. **Synchronous approval overload:** Interrupting developers with popups for reversible local edits trains them to click "approve" blindly.
2. **Self-graded automation:** Letting the authoring agent summarize its own work and declare tests passing without deterministic checks or an independent cross-vendor lens masks subtle regressions and confabulations.

Control Rod resolves both by splitting execution into three layers: **Layer 1 (Build Fast)** for low-friction, synchronously confined work; **Layer 2 (Audit Slow)** for out-of-band blind verification and evidence synthesis; and **Layer 3 (Universal Stakes-Based Assurance)** for proportional human cryptographic sign-off.

### 2.1 Layer 1 — Build Fast (Zero-Friction Synchronous Preventive Confinement)

Build Fast supports both single-agent interactive loops and concurrent multi-agent fleets across the six built-in runtimes (`claude`, `codex`, `antigravity`, `grok`, `opencode`, `ollama` from `apps/web/src/lib/agents.ts`) plus user-configured runtimes.

#### Synchronous preventive confinement controls

All Layer 1 controls are designed to execute synchronously at the daemon/worktree boundary with negligible developer friction and zero approval popups for reversible local work:

1. **OS Confinement Driver** (*Partial — ADR 0010, ADR 0021, ADR 0022*): Invokes the active platform confinement mechanism (`seatbelt` on macOS, `bwrap`/`landlock` on Linux, or container driver) and binds the exact confinement policy digest into the daemon's signed run attestation. Control Rod never claims stronger isolation than the active driver enforces: if an in-run probe is not implemented or an OS feature is unavailable, the attestation records that fact explicitly (for example, `in_run_probe: "not-run"`).
2. **Worktree Isolation** (*Built*): Each agent run executes in its own git worktree (represented as a double-walled work bay in the Plant). Concurrent agents cannot overwrite each other's working trees or pollute the human's active checkout.
3. **Egress Allow-List** (*Proposed — CODEOWNERS in `/daemon/internal/runner/`*): Designed to route agent outbound connections through a daemon-managed local proxy or network namespace restricted to the customer's declared endpoints for the active data lane. Until active enforcement is built and verified on a host, run records continue to state `endpoint not enforced` honestly (matching [`docs/qa-standards.md`](../../qa-standards.md) Appendix B XIII).
4. **Secret Guard** (*Proposed — CODEOWNERS in `/daemon/internal/runner/`*): Synchronous pre-egress and pre-commit scanner combining high-entropy detection, known credential/key formats, and customer-configured regexes. Blocks raw secrets from leaving a worktree or entering commits/prompts and emits a structured `SecretGuardBlocked` event (recording digest + rule ID, never the raw secret value). Critical matches can auto-trigger a Spillage trip (Section 4).
5. **Export-Control & Sovereignty Data Lanes** (*Partial — ADR 0021*): Humans assign data-lane classifications to projects or work packages (e.g., `public`, `internal`, `confidential`, `export-controlled`, `sovereign-eu`, `us-persons-only`). Control Rod does not decide classification; once set, the disclosure gate enforces lane-to-endpoint eligibility before dispatch so restricted lanes route exclusively to approved sovereign clouds or local inference.
6. **Instruction & Memory Firewall** (*Proposed — CODEOWNERS in `/daemon/internal/runner/` and `/tests/redteam/`*): Separates untrusted inputs (repository code, PR comments, issue text, web fetches, tool outputs) from privileged governance artifacts (`AGENTS.md`, pinned skills, acceptance criteria, Cedar policies). Pins governance files by SHA-256 at run start and mounts policy/record directories read-only or inaccessible to the agent so an agent cannot edit its own acceptance criteria, weaken confinement, or inject instructions into sibling runs.

#### Silent, Agent-Unwritable Flight Recorder

Running out-of-process in the Go daemon (`daemon/`), the Flight Recorder captures structured telemetry to a daemon-owned store to which the agent's confined process has zero write, rename, or delete permissions.

| Field Group | `metadata-only` (Default for regulated / sensitive lanes) | `content-masked` (Opt-in forensic mode) |
| --- | --- | --- |
| **Identity & Binary** | Runtime binary SHA-256, reported model ID, agent baseline, permission mode, worktree base/head SHAs | Same |
| **Confinement & Lane** | OS driver ID, policy digest, data lane, egress allow-list status (`enforced` / `endpoint not enforced`), firewall digest | Same |
| **Activity & Tooling** | Tool call names, timestamps, exit codes, touched file paths, diff/blob SHA-256 digests, byte counts, secret-guard rule hits | Same + redacted tool arguments/outputs |
| **Prompt & Model Body** | **Not stored** (SHA-256 digest and token count only) | Stored **only after** deterministic secret & PII masking |
| **Attestation** | Daemon Ed25519 signature over the Flight Recorder manifest + `privacy_mode` enum | Same |

The active `privacy_mode` (`metadata-only` or `content-masked`) is displayed in L2/L3/L4 instruments and recorded in every run attestation so an auditor always knows what was intentionally omitted versus missing.

---

### 2.2 Layer 2 — Audit Slow (Asynchronous Out-of-Band Blind Verification)

Audit Slow runs asynchronously whenever a Build Fast session emits a candidate diff, pushes a branch, or submits a work package for verification. It never blocks the developer from continuing local iteration on another branch or task.

1. **Blind Cross-Vendor Verification** (*Built for pre-checks; extended here for overlays*):
   - Enforced by the kernel: the verifying agent must use a different model provider and agent baseline than the authoring agent (unless a qualified owner signs an explicit written override).
   - The blind checker receives an immutable read-only snapshot: base commit, unified diff, touched files, acceptance criteria, and deterministic build/test outputs. Author chat transcripts, self-explanations, and persuasive commit narratives are stripped so the checker evaluates code and evidence rather than rhetoric.
2. **Stage-1 Deterministic Claim Checking** (*Partial — built for CI scripts; generalized in Audit-Slow runner*):
   - In alignment with `AGENTS.md` Rule 5 ("No engineering number is typed by a model"), deterministic verifiers validate every concrete claim before LLM commentary is surfaced: compiler/test exit codes, diff line-range existence, license allowlist, dependency/SBOM deltas, `tools/check_public_claims.py`, and reproducible script digests.
   - Any model finding lacking Stage-1 verification is tagged `unverified_note` and cannot block a gate or satisfy a control on its own.
3. **Pluggable QA & Cybersecurity Skill Overlays** (*Proposed — contract in [`docs/governance/overlay-contract.md`](../../governance/overlay-contract.md)*):
   - Domain-specific read-only overlays (`qa`, `cybersecurity`, `governance`) execute in parallel in the Audit-Slow lane. Each overlay is pinned by SHA-256 content digest, consumes the blind read-only snapshot, emits Stage-1 grounded findings, deduplicates by fingerprint, attaches to PR receipts / L3 Decision Instruments, and rolls up into the CRGO Control Matrix.
4. **Signed AIBOM Generation** (*Proposed — CODEOWNERS for `spec/` schema*):
   - Produces a structured, signed AI Bill of Materials per accepted package and release, capturing:
     - Author and checker agent baselines, runtime binary SHA-256s, and reported model IDs/providers.
     - SHA-256 digests of `AGENTS.md`, skills, context packs, and every Audit-Slow overlay applied.
     - Data lane, Flight Recorder `privacy_mode`, confinement policy digest, and Stage-1 deterministic check digests.
     - Signed by the daemon/control-plane key and chained into the append-only event log.
   - Schema aligns with permissive-licensed CycloneDX/SPDX extension conventions without copying non-permissive code (`AGENTS.md` Rule 4).
5. **Continuous Model & CLI Drift Detection** (*Proposed — aligns with [ADR 0023](../../adr/0023-role-casting.md)*):
   - Detects and records three distinct drift classes:
     - *Binary drift:* Runtime CLI executable SHA-256 changed since last pinned approval.
     - *Model identifier drift:* Provider returned a different model version/snapshot string than configured.
     - *Behavioral drift:* Periodic or on-change deterministic calibration probes (role trials) regress past recorded baseline thresholds.
   - Drift never silently downgrades assurance; it surfaces as `INPUT CHANGED` (`◆`) or `DEGRADED` in the CRGO matrix and L3 Decision Instrument until re-baselined or acknowledged.
6. **Living CRGO 5-State Evidence Rollup** (*Proposed — non-trust-surface UI/evaluator; canonical catalog in [`governance/ontology.json`](../../../governance/ontology.json)*):
   - The **Control Rod Governance Ontology (CRGO)** organizes 36 technical and governance controls across 9 families (`CR-INV` Inventory, `CR-CON` Confinement, `CR-FLW` Data Flow & Lanes, `CR-LOG` Custody & Logging, `CR-MEM` Instruction & Memory Firewall, `CR-SEP` Independent Separation & Overlays, `CR-OVR` Human Oversight & Sign-Off, `CR-SUP` AIBOM & Supply-Chain Drift, `CR-INC` SCRAM, Spillage & Reintegration).
   - Every CRGO control carries one of **five canonical ownership/evidence states** (`governance/schema.json#/$defs/statusCode`), paired with live runtime freshness/verdict badges so stale or failing telemetry is never hidden:

| CRGO 5-State Taxonomy (`statusCode`) | Meaning & Responsibility Boundary | Palette & Glyph | Live Runtime Evidence Behavior |
| --- | --- | --- | --- |
| `evidenced-runtime` | Automated runtime technical evidence is produced and verified by Control Rod | Neutral slate + cyan dot `●` (`--plant-core-glow`) when fresh & passing | Drops to amber `▲ DEGRADED` (active override / soft drift), red `■ FAILED` (deterministic failure / blocking finding), or hatched `░░ STALE · as of <time>` if evidence exceeds freshness TTL |
| `partial` | Part of the technical control is built; named gaps remain | Warm amber `▲` (`--plant-needs-you`) | Shows both passing runtime checks and explicit remaining gap text (never inflated to full coverage) |
| `gap` | Planned technical control not yet built or active on this host | Neutral slate + `?` / `[GAP]` (or red `■` if required by a signed policy floor) | Explicitly states `not-built` or `not-enforced` (e.g., `CR-CON-03` when egress filtering is inactive) |
| `inherited-provider` | Covered by the customer's contracted model/cloud provider (SOC 2, ISO 27001/42001, HIPAA BAA, FedRAMP) | Neutral slate + `◇` / `[PROVIDER]` | Links to customer-recorded provider agreement / ZDR documentation; never asserted automatically by Control Rod |
| `yours-organizational` | Owned strictly by the customer's QA, security, legal, or audit program ("Yours" in [`docs/qa-standards.md`](../../qa-standards.md)) | Neutral slate + `○` / `[YOURS]` | Requires customer-side attestation or external QA record; never conflated with automated runtime checks |

---

### 2.3 Layer 3 — Universal Stakes-Based Assurance

Human judgment is the scarcest resource in an agentic workflow. Control Rod classifies every action by **reversibility**, **blast radius**, and **trust-surface impact** so sign-off friction scales monotonically with real risk:

| Stakes Tier | Classification Criteria | Build Fast UX | Audit Slow Requirement | Required Assurance & Sign-Off |
| --- | --- | --- | --- | --- |
| **Tier 0 — Local & Reversible** | Local worktree edits, exploratory spikes, local test runs in non-restricted lanes | Zero popups; synchronous Layer 1 confinement + silent Flight Recorder | Optional on-demand overlays | None (local session identity recorded in Flight Recorder) |
| **Tier 1 — Moderate / Shared** | Merge to shared branch, PR creation, non-trust-surface source changes, `internal` lane | Asynchronous PR dossier; zero interruption to other branches | Blind cross-vendor pre-check + Stage-1 deterministic checks + AIBOM fragment | Human review via L3 30-Second Decision Instrument; `session` (dev/low-risk org policy) or `webauthn-fido2` / `ssh-sk` |
| **Tier 2 — High-Stakes / Irreversible / Policy** | `.github/CODEOWNERS` trust surfaces, production deployment/release, `export-controlled` or high-consequence rigor tier, policy or signer-qualification edits, overriding a failed blind check, SCRAM/Spillage reintegration | Hard hold in Main Control Room (`WAITING ON YOU`, amber lamp `▲`); cannot auto-advance | Full Audit-Slow suite + required QA/Cybersecurity overlays + signed AIBOM + drift check | Mandatory step-up cryptographic signature bound to exact revision & evidence digest (`webauthn-fido2`, `ssh-sk`, `oidc-enterprise` step-up, or `piv-cac`) |

#### Pluggable Assurance Provider Contract

Every signed decision binds the same canonical payload regardless of the underlying authenticator:

```text
DecisionPayload = canonical_json({
  action,                        // release | accept | return | reject | override | scram | reintegrate
  target_id,                     // package_id | policy_id | scram_id
  revision_digest,               // sha256 of exact diff / artifact reviewed
  evidence_bundle_digest,        // sha256 of Audit-Slow receipt + overlay findings + AIBOM
  assurance_method,              // session | webauthn-fido2 | ssh-sk | oidc-enterprise | piv-cac
  signer_id,                     // mem_...
  signer_qualification_version,  // immutable version ID from policies
  challenge_nonce,               // short-lived single-use server challenge
  issued_at                      // RFC 3339 timestamp
})
```

| `assurance_method` | Eligible Tiers | Primary Surface | Verification Mechanism | Status |
| --- | --- | --- | --- | --- |
| `session` | Tier 1 (if org policy permits) | Web & TUI | Authenticated session token + explicit confirmation; **prohibited for Tier 2** | Built (non-signing reads) / Proposed (policy-gated Tier 1) |
| `webauthn-fido2` | Tier 1, Tier 2 | Web (and TUI via browser handoff) | FIDO2/WebAuthn assertion over `sha256(DecisionPayload)` | **Built** (`services/api/src/auth.ts`) |
| `ssh-sk` | Tier 1, Tier 2 | Terminal (`controlrod tui`) | Hardware-backed SSHSIG (`sk-ssh-ed25519@openssh.com`, `sk-ecdsa-sha2-nistp256@openssh.com`, physical touch required) verified against member's enrolled public key | **Proposed (CODEOWNERS)** |
| `oidc-enterprise` | Tier 1, Tier 2 | Web & TUI (device/PKCE flow) | Enterprise OIDC step-up (`acr_values` phishing-resistant MFA, `max_age<=60`) with Entra ID / Okta / Keycloak; ID token `nonce` bound to `sha256(DecisionPayload)` | **Proposed (CODEOWNERS)** |
| `piv-cac` | Tier 1, Tier 2 | Web & TUI (local PKCS#11 bridge) | X.509 PIV/CAC smartcard signature over `DecisionPayload`; cert chain and OCSP/CRL check snapshot stored in receipt | **Proposed (CODEOWNERS)** |

---

## 3. Symmetric 4-Level ISA-101 Control Room HMI (Terminal + Web)

Engineers live in the terminal; engineering managers, QA reviewers, and auditors often live in the browser. Both surfaces MUST tell the exact same truth from the exact same API and event stream, obeying identical visual hierarchy, alarm laws, and staleness semantics.

### 3.1 The 5 Non-Negotiable Control Room Laws

1. **Law 1 — Dark Board / Management by Exception:**
   - A healthy, running plant is visually quiet and near-monochrome blue-slate. Normal `working` agents use restrained Cherenkov cyan; normal `waiting` uses a neutral pause glyph (`⏸`), never an alarm hue.
   - Warm amber (`--plant-needs-you`) appears **only** when a human decision is required (`WAITING ON YOU` / `DEGRADED`). Trip red (`--plant-trip`) appears **only** for stuck/failed blockers and active SCRAM/Spillage trips.
   - Preserves the measured healthy warm-pixel cap (`< 0.5%` on the Web Plant canvas from `2026-11-24-control-room-redesign.md` Section 10; exact equivalent cell-share check in TUI golden tests).
2. **Law 2 — Honest Instruments (Freshness & Unknown States):**
   - Every instrument reads exclusively from recorded data. Missing, loading, or disconnected telemetry is **never** rendered as `0`, "all clear", or `PASSING`.
   - Matching `2026-11-23-plant-view-design.md` Section 6: if the live stream is down or the last successful read exceeds the 30 s refresh interval plus 10 s grace (checked every 10 s, so flagged within 50 s worst-case), the header displays `NOT LIVE · as of HH:MM:SS`, lamps dim by one step, and the Rod Gauge switches to hatched `UNKNOWN` if SCRAM state cannot be confirmed.
   - Drills render with a striped `/// DRILL ///` plate and outline rods — never the red trip palette.
3. **Law 3 — Alarm Rationalization Against Approver Flooding:**
   - The L1 Annunciator holds a fixed set of **four primary tiles** (`WAITING ON YOU`, `STUCK`, `INPUT CHANGED`, `SCRAM`). Spillage escalates inside the `SCRAM` hazard band with an explicit `SPILLAGE` tag rather than spawning extra flashing tiles.
   - Duplicate overlay/checker findings collapse by deterministic `fingerprint` before reaching L1/L2/L3.
   - Above `EXCEPTIONS_AT` (40 active items, matching `apps/web/src/features/office/exceptions.ts`), healthy rows fold into a single quiet summary count while every exception remains expanded and actionable.
4. **Law 4 — Oversight Health Gauge:**
   - Measures the integrity of human oversight itself from recorded event-chain timestamps and decisions — never fabricated scores:
     - **Override Rate:** `overrides / total_decisions` over the selected rolling window (e.g., 7d / 30d), showing exact numerator and denominator.
     - **Median Decision Dwell Time:** Median seconds between opening an L3 Decision Instrument (`review_opened_at`) and submitting a signature (`signed_at`), flagging rubber-stamp bursts (for example, rapid approvals under a customer-configured floor, starting target 5 s, calibrated per organization) as `DEGRADED`.
     - **Blind Catch Rate:** `packages_with_stage1_verified_blind_catch / packages_checked`, measuring whether Audit Slow is catching defects prior to human sign-off.
   - When sample counts fall below minimum significance (`n < configured_min`, starting target `n < 10`), the gauge displays `INSUFFICIENT DATA (n=...)` rather than a misleading percentage.
5. **Law 5 — Strict Palette & Glyph Parity (Terminal + Web):**
   - Both `apps/web/` and `controlrod tui` consume the exact color roles extracted into [`design/art/palette.json`](../../../design/art/palette.json) and generated into [`apps/web/src/design/plant-palette.css`](../../../apps/web/src/design/plant-palette.css).
   - Every color role pairs with a mandatory shape/text glyph so meaning survives monochrome SSH, `NO_COLOR=1`, color-vision deficiency, and CSS `forced-colors`.

#### Palette & Glyph Parity Contract

| Semantic Role | Token (`plant-palette.css`) | Hex (`palette.json`) | Terminal TrueColor / ANSI-256 | Mandatory Glyph / Text (`NO_COLOR` & `forced-colors` safe) |
| --- | --- | --- | --- | --- |
| Site ground | `--plant-ground` | `#000e23` | `RGB(0,14,35)` / `233` | Background canvas |
| Console surface | `--plant-surface` | `#091930` | `RGB(9,25,48)` / `17` | Machined panel fill (`InstrumentFrame` / box border) |
| Structural linework | `--plant-linework` | `#255375` | `RGB(37,83,117)` / `24` | `┌─┐│└┘` (TUI) / 1 px rule + 8 px corner notches (Web) |
| Active / Running / Passing | `--plant-core-glow` / `--plant-screen` | `#6bd8f0` / `#3b95b7` | `RGB(107,216,240)` / `81` | `●` / `[RUN]` / `[PASSING]` |
| Attention / Needs You / Degraded | `--plant-needs-you` | `#fbc246` | `RGB(251,194,70)` / `221` | `▲` / `[ATTN]` / `[DEGRADED]` |
| Stuck / Failed / SCRAM / Spillage | `--plant-trip` | `#db535f` | `RGB(219,83,95)` / `167` | `■` / `[STUCK]` / `[SCRAM]` / `[SPILLAGE]` |
| Normal Waiting (non-alarm) | Neutral text/border | Muted slate | Dim default / `245` | `⏸` / `[WAIT]` (shape only — never amber/red) |
| Input Changed / Drift | Neutral text/border | Muted slate | Default / `250` | `◆` / `[CHG]` (shape only — never warm hue) |
| Look-Ahead (Budget Near) | Neutral text/border | Muted slate | Default / `250` | `△` / `[NEAR]` (shape only — never warm hue) |
| Drill Mode | Neutral striped | Neutral slate | Reverse / `///` | `/// DRILL ///` (never trip red) |
| Stale / Unknown | Dimmed neutral | Muted slate | Dim `░░░` | `░░░ UNAVAILABLE` or `as of HH:MM:SS` |

---

### 3.2 Symmetric 4-Level Navigation & Interaction Model

> **Terminal amended 2026-12-12 by §3.8** (type-first room). Where this table and §3.8 differ for `controlrod`, §3.8 governs: SCRAM, `!`, Enter, the L1 strip height and L2 ordering.

| ISA-101 Level | Purpose | Terminal (`controlrod tui`) | Web (`apps/web/`) | Shared Keyboard Controls |
| --- | --- | --- | --- | --- |
| **L1 — Site Overview** | 5-second plant health, rod position, 4 annunciator tiles, reserves, oversight health | Persistent machined top strip (5 lines) | Persistent Shell top bar + `InstrumentFrame` (`ShiftAnnunciator`, `RodGauge`, `UsageLimits`) | `1` focus L1; `w`/`s`/`i`/`!` jump to annunciator window |
| **L2 — Quiet Fleet / Plant** | Default working canvas: who is running, what needs you, where exceptions sit | Attention-first Quiet Fleet Table grouped by Plant zone (default body view) | Plant (`PlantScene` radial cutaway) + Quiet Board (`Board.tsx`) + `ControlRoom.tsx` grid | `2` L2 view; `j`/`k` move; `/` filter; `Enter` open L3 |
| **L3 — 30-Second Decision Instrument** | High-signal review & cryptographic signing without losing fleet context | Full-width split cockpit pane (left: evidence/findings, right: diff/criteria, bottom: pinned decision bar) | `BoardReviewDrawer` / Inbox Review Drawer cockpit (`2026-11-24-control-room-redesign.md` §7.6) | `3` or `Enter` open; `Tab` switch panes; `a` accept, `r` return, `x` reject, `o` override; `Esc` back to L2 |
| **L4 — Forensic Vault & CRGO Matrix** | Living 5-state CRGO control matrix, Flight Recorder & event-chain vault, AIBOM, auditor export | Dedicated tab (`controlrod tui --audit` or key `4`) with CRGO matrix, event inspector, and offline export trigger | `Records.tsx` + CRGO Control Matrix panel + Auditor Export (`GET /records/export`) | `4` L4 view; `v` verify chain; `e` export sealed bundle |
| **Emergency** | Immediate organization/project stop or Spillage trip | `Shift+S` opens SCRAM / Spillage confirmation modal | Shell `ScramBanner` & SCRAM trigger (renders across all screens within 1 s target of live event) | `Shift+S` (requires explicit confirm; never single-accidental-key) |

---

### 3.3 Level 1 — Machined Annunciator + Rod Gauge + Reserve Meters

#### Terminal (`controlrod tui`, 120-col standard; compacts gracefully to 80-col)

```text
┌─[ CONTROL ROD · SITE: acme-core ]──────────────────────────────[ LIVE · 14:32:08 UTC ]─┐
│ RODS [│   │] WITHDRAWN   │ ▲ WAITING ON YOU  2 │ · STUCK          0 │ ◆ INPUT CHG   1 │
│ CORE  ● 6 WORKING        │ · SCRAM        NONE │ RESERVES 74% [───] │ OVERSIGHT  ● OK │
│ LANE  internal/sovereign │ FLIGHT REC: META    │ △ codex NEAR (86%) │ OVR 1/28 · 42s  │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

*Stale / Disconnected state (Law 2 — honest degradation, never zero):*

```text
┌─[ CONTROL ROD · SITE: acme-core ]────────────────────[ ░░ NOT LIVE · as of 14:31:12 ]──┐
│ RODS [░░░░░] UNAVAILABLE │ ░░ WAITING ON YOU ? │ ░░ STUCK         ? │ ░░ INPUT CHG  ? │
│ CORE  ░░ STATUS UNAVAIL  │ ░░ SCRAM    UNAVAIL │ RESERVES  UNAVAIL  │ OVERSIGHT   ░░  │
└────────────────────────────────────────────────────────────────────────────────────────┘
```

*Active SCRAM / Spillage state (trip red `#db535f` border, rods dropped, glow out):*

```text
╔═[ ■ SCRAM IN FORCE · SPILLAGE · PROJECT: payments-api ]════════[ STOPPED 14:33:01 UTC ]╗
║ RODS [█████] PROJ BANK   │ ▲ WAITING ON YOU  1 │ ■ STUCK          0 │ ■ SPILLAGE    1 ║
║ CORE  ■ HALTED (SCOPE)   │ ■ SCRAM    ACTIVE   │ HOLD YARD: 2 WORKTREES QUARANTINED   ║
╚════════════════════════════════════════════════════════════════════════════════════════╝
```

#### Web (`apps/web/`) Parity

- Uses the dimensioned `InstrumentFrame` (`apps/web/src/design/instruments/InstrumentFrame.tsx`), 18x56 px `RodGauge` (`RodGauge.tsx`, supporting all 5 `RodPosition` values), and four 160x56 px backlit `AnnunciatorTile` windows (`AnnunciatorTile.tsx` / `ShiftAnnunciator.tsx`).
- Reserve Meters reuse `UsageLimits.tsx` + `RefuelTimeline.tsx` with the neutral outline triangle (`△`) for `budget_near_percent`.
- Oversight Health mounts as a compact readout inside the L1 Shift Brief / `ControlRoom.tsx` module strip, linking directly to L4 oversight telemetry.
- On phone (`< 1024 px`), L1 stacks compactly: core + rod gauge row, 2x2 annunciator grid, and compact reserve/oversight readout, with >= 44 px touch targets and zero horizontal scroll.

---

### 3.4 Level 2 — Quiet Fleet Table (Terminal) & Plant / Board (Web)

#### Terminal (`controlrod tui`)

Attention-first ordering: items waiting on human judgment (`▲`) and stuck/blocked (`■`) rise stably to the top of the table, followed by running (`●`) and normal waiting (`⏸`). Healthy rows above `EXCEPTIONS_AT` (40) collapse into `+ N healthy running (press f to expand)`.

```text
┌─[ L2 · FLEET (6 RUNNING · 2 WAITING ON YOU · 1 DRIFT) ]────────[ Filter: all · / search ]┐
│ ST  PKG      ZONE          TITLE                          AUTHOR/CHK      LANE     AGE   │
│ ▲   WP-0142  CONTROL ROOM  Add SSH-SK signature adapter   claude/codex    internal 18m   │
│ ▲   WP-0148  CONTROL ROOM  Rotate webhook signing key     codex/claude    confid   09m   │
│ ◆   WP-0139  VERIFICATION  Audit-Slow overlay runner      gemini/claude   internal 04m   │
│ ●   WP-0151  WORK BAY 1    Writing TUI golden tests       claude/—        internal 12m   │
│ ●   WP-0152  WORK BAY 2    Refactor worktree cleanup      codex/—         public   06m   │
│ ●   WP-0153  WORK BAY 3    Ollama local-lane fallback     ollama/—        export   03m   │
│ ⏸   WP-0150  STAGING YARD  Awaiting dependency WP-0142    —/—             internal 21m   │
├──────────────────────────────────────────────────────────────────────────────────────────┤
│ Selected: WP-0142 · Tier 2 (CODEOWNERS: /services/api/src/auth.ts) · FlightRec: META     │
│ [Enter] Open L3 Decision  [4] CRGO & Vault  [Shift+S] SCRAM  [?] Keys                    │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

#### Web (`apps/web/`) Parity

- **Plant View (`PlantScene`):** Radial isometric cutaway (`2026-11-24-control-room-redesign.md` §6) with the lit Cherenkov core at center, inner ring (Main Control Room, Verification, Review Board, Work Control), outer arc (6 double-walled work bays), and outside-the-fence Staging Yard, Records Vault, and striped Hold Yard. Only the Main Control Room glows warm amber when `needs_me > 0`.
- **Quiet Board (`Board.tsx`) & Control Room (`ControlRoom.tsx`):** Dense, quiet columns and `SeatStrip` / `LiveRunsModule` / `HoldQueueModule` showing `Run.label`, elapsed time, author/checker glyphs, data lane badge, and indeterminate 2 px progress cue (static under `prefers-reduced-motion`).
- Selecting any figure, seat, or card opens L3 with identical data bindings.

---

### 3.5 Level 3 — 30-Second Decision Instrument / Review Drawer

Designed so a qualified reviewer verifies custody, deterministic checks, blind overlay findings, and the diff in ~30 seconds (target calibrated via dwell telemetry) before signing the bound digest.

#### Terminal (`controlrod tui` L3 Split Cockpit)

```text
┌─[ L3 · DECISION INSTRUMENT · WP-0142 · TIER 2 (CODEOWNERS) ]─────────────[ Dwell: 00:19 ]┐
│ CUSTODY  Author: claude (Anthropic) ≠ Blind Checker: codex (OpenAI)   LANE: internal     │
│ CHECKS   ● Tests 142/142  ● Types OK  ● Secrets 0  ● Overlays 3/3 (0 blocking, 1 note)   │
│ DRIFT    ● Binaries pinned  ● Models match  FLIGHT REC: metadata-only (attested)         │
├────────────────────────────────────────────┬─────────────────────────────────────────────┤
│ EVIDENCE & OVERLAY FINDINGS (Tab to focus) │ DIFF · services/api/src/auth.ts (+48 / -6)  │
│                                            │                                             │
│ ● [STAGE-1] unit-tests-auth                │ @@ -112,6 +112,18 @@                        │
│   digest: sha256:9f41...c20e · exit 0      │   verifyChallenge(payload, sig) {           │
│                                            │ +   if (sig.method === "ssh-sk") {          │
│ ● [STAGE-1] overlay/owasp-auth-v1.2        │ +     return verifySshSkAssertion(          │
│   0 critical, 0 high, 0 medium             │ +       payload, sig, member.skKeys         │
│                                            │ +     );                                    │
│ · [NOTE]    overlay/nqa1-trace-v1.0        │ +   }                                       │
│   Advisory: add REQ-AUTH-014 link in test  │     return verifyWebAuthn(payload, sig);    │
│   (unverified note — non-blocking)         │   }                                         │
│                                            │                                             │
│ CRITERIA (3/3 met)                         │ BOUND DIGESTS                               │
│ [x] Hardware touch flag enforced on sk-*   │ Revision: sha256:3a8b...19f0                │
│ [x] Unit tests reject non-sk SSH keys      │ Evidence: sha256:7d12...4e0a                │
│ [x] CODEOWNERS sign-off recorded           │ AIBOM:    sha256:c044...88b1                │
├────────────────────────────────────────────┴─────────────────────────────────────────────┤
│ ASSURANCE: Tier 2 requires hardware touch [SSH-SK READY · YubiKey #4f2a]                  │
│ [a] Sign & Accept   [r] Return   [x] Reject   [o] Override (reason)   [Esc] Back to L2   │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

#### Web (`apps/web/`) Parity

- Maps 1-to-1 to the single-layout `BoardReviewDrawer` / Inbox Review Drawer cockpit (`2026-11-24-control-room-redesign.md` §7.6 & §8):
  - Compact top Overview strip (Custody, Lane, Stakes Tier, Pre-Check, Stage-1 checks, Flight Recorder privacy mode, Drift status).
  - Left column: Deduplicated Overlay Findings + Stage-1 deterministic evidence digests (with explicit `STAGE-1`, `BLIND-MODEL`, and `NOTE` pills).
  - Right column: Unified diff viewer (`+`/`-` signs and accessible tints, never color alone) + Acceptance Criteria checklist.
  - Pinned bottom Decision Bar: Bound revision & evidence digests rendered in `JetBrains Mono` inside an instrument readout above `Accept`, `Return`, `Reject`, and `Override` buttons, showing the active Tier 2 assurance method (`Passkey`, `OIDC Step-Up`, or `PIV/CAC`).
  - Below `1024 px`: stacked sections in the same order with the Decision Bar pinned at the bottom.

---

### 3.6 Level 4 — Forensic Vault + Living CRGO Control Matrix + Auditor Export

#### Terminal (`controlrod tui` Tab 4 / `controlrod audit`)

```text
┌─[ L4 · CRGO CONTROL MATRIX & FORENSIC VAULT ]───────────[ CHAIN: ● INTACT · SEAL #48 ]──┐
│ [a] CRGO Matrix   [b] Event Chain & Flight Rec   [c] AIBOMs   [d] Auditor Export        │
├──────────────────────────────────────────────────────────────────────────────────────────┤
│ CONTROL ID   CONTROL              CRGO STATE             LIVE STATUS    EVIDENCE / AGE   │
│ CR-CON-01    Confinement Preflt   evidenced-runtime      ● PASSING      sha256:41a · 2m  │
│ CR-CON-03    Egress Filtering     gap                    ? NOT ENFORCED endpoint_open    │
│ CR-LOG-01    Hash-Chained Log     evidenced-runtime      ● PASSING      seal #48 · 1m    │
│ CR-SEP-01    Blind Pre-Check      evidenced-runtime      ● PASSING      sha256:9f4 · 4m  │
│ CR-SEP-03    Graded QA Overlays   partial                ▲ DEGRADED     1 override · 12m │
│ CR-OVR-01    Digest Human Sign    evidenced-runtime      ● PASSING      webauthn+sk · 9m │
│ CR-OVR-02    Anti-Rubber-Stamp    evidenced-runtime      ● PASSING      ovr 1/28 · 42s   │
│ CR-SUP-02    Model/CLI Drift      partial                ◆ STALE        codex Δ · 11:02  │
│ CR-FLW-04    Vendor ZDR / Certs   inherited-provider     ◇ PROVIDER     BAA/SOC2 ref     │
│ CR-LOG-04    Record Retention     yours-organizational   ○ YOURS        customer QA      │
├──────────────────────────────────────────────────────────────────────────────────────────┤
│ BOUNDARY NOTE: Runtime technical evidence only. Control Rod does not assert compliance. │
│ [v] Verify Full Chain   [s] Seal Chain Head   [e] Export Window Bundle (pnpm cr verify) │
└──────────────────────────────────────────────────────────────────────────────────────────┘
```

#### Web (`apps/web/`) Parity

- Extends `Records.tsx` with three synchronized panels:
  1. **Living CRGO Control Matrix:** Filterable by CRGO family (`CR-INV` through `CR-INC`) and canonical 5-state taxonomy (`evidenced-runtime`, `partial`, `gap`, `inherited-provider`, `yours-organizational`). Clicking any runtime-evidenced `PASSING`/`DEGRADED`/`FAILED` row opens its underlying run attestation, overlay receipt, or signed override.
  2. **Forensic Vault:** Event-chain explorer (`GET /events`), Flight Recorder metadata/masked trace viewer, signed AIBOM viewer, and one-click `GET /records/verify`.
  3. **Auditor Export:** Time-window and package inclusion-proof download (`GET /records/export`, `WP-XXXX-inclusion-proof.json`), displaying the exact offline verification command (`pnpm cr verify --trusted-key <sha256> <bundle.json>`) and the explicit "What the records cannot prove yet" limits from [`docs/auditing.md`](../../auditing.md).

### 3.7 Terminal Architecture & Parity Verification

- **Package location:** `daemon/internal/tui/` (outside `.github/CODEOWNERS` trust surfaces, so UI iteration does not require trust-surface sign-off) and `daemon/cmd/controlrod/tui.go` (inside the protected `daemon/cmd/controlrod/` directory: changes there need the owner's signature).
- **License discipline (`AGENTS.md` Rule 4):** Built with permissive-licensed Go dependencies only (for example, MIT-licensed Bubble Tea / Lip Gloss).
- **Single source of truth:** `controlrod tui` consumes the exact same Control Plane REST + live event stream as `apps/web/` (30 s poll fallback + 10 s staleness check) and shares a local daemon Unix socket for hardware `ssh-sk` / `piv-cac` signing.
- **Cross-surface parity test suite:** Shared deterministic JSON fixtures (`healthy`, `needs-you`, `busy-40`, `scram-org`, `scram-project`, `spillage`, `drill`, `stale`) drive both Web Playwright tests (`apps/web/e2e/visual-bar.spec.ts`) and Go TUI golden snapshot tests at `80x24`, `120x40`, and `NO_COLOR=1`, asserting identical rod states, annunciator counts, staleness strings, and CRGO 5-state rollups.

### 3.8 Terminal Interaction Contract (amendment, 2026-12-12)

The owner's first use of `controlrod` (Dec 12) was overwhelming, and leaving for a shell looked like the app had quit. This section settles focus, keys and session words for the terminal, agreed with an independent review (two rounds). The web keeps §3.2.

**Focus.** The room has three focus states: *compose* (the task prompt, the initial focus), *navigate* (the work list or the current level), and *overlay* (help, the command menu, history, confirmations). Every footer is generated from the key table of the current focus, and names what Enter does.

**Compose (initial focus).**
- Printable characters, including `j k a r x o 1-4 ? ! S`, insert text. Bracketed paste inserts without sending.
- `Enter` sends a non-empty draft. An empty Enter does nothing.
- `Esc` or `Tab` moves to navigate and keeps the draft.
- `Up`/`Down` with an empty draft and no history browsing in progress move into the work list. Once history browsing starts, they stay in history (through the empty draft) until an explicit focus change or cancel, and the original draft is restored on cancel.
- A leading `/` opens the command menu: `/code`, `/shell`, `/quit`, `/help`, `/scram`. `//` types a literal leading slash.
- `Ctrl+R` opens task history; choosing inserts text and never sends.
- `F1` opens help. `Ctrl+C` cancels the active operation or clears the draft; it never quits on its own.

**Navigate.**
- `j`/`k` or arrows move; `1`-`4` select levels; `3` opens review of the selected work.
- `Enter` in the work list: review when the work needs the owner, else resume its session when one exists, else details. The footer names which.
- `/` filters the current list (`Esc` clears the filter first, then leaves).
- `]`/`[` jump to the next/previous work needing the owner, with a message at the end of the list.
- On L1, `w`, `s`, `i`, `!` focus WAITING ON YOU, STUCK, INPUT CHANGED and SCRAM. `!` only focuses; it never requests a trip.
- `q` or `/quit` opens a summary naming what keeps running and what ends; `Enter` confirms, `Esc` cancels.

**L3.** `a`/`r`/`x`/`o` start accept/return/reject/override; `Tab` switches evidence and diff; arrows and paging scroll the focused pane; `Ctrl+G` opens its full content; `Esc` leaves without deciding. No numbered decision shortcuts (they collide with level keys).

**L4.** `j`/`k` move; `Enter` opens evidence; `v` verifies; `e` opens export choices; `Tab` changes section.

**Emergency.** `S` opens the SCRAM confirmation in navigate focus. `F2` opens it from any room-owned screen, including compose. The confirmation starts on Cancel and needs a deliberate choice of scope. While a child session (shell or agent) has the terminal, keys belong to the child; reaching SCRAM from there waits on the session contract (below).

**Child sessions (`/code`, `/shell`).** All input goes to the child except `Ctrl+]`, which returns to the room while the session keeps running. In the room, `Ctrl+]` `Ctrl+]` resumes the last session; inside a session `Ctrl+]` `]` sends one literal `Ctrl+]`. An unmatched prefix is resolved on the next key, also across keyboard-read boundaries; the escape key is configurable. The words are fixed: *back to the room* (session keeps running), *resume*, *end* (the session exits). `CONTROLROD_SESSION` marks a child as inside Control Rod, and `controlrod` refuses to nest within it.

**L1 strip (amends §3.3 height).** When all is clear, L1 is one line with real values (project, freshness, work count, reserves with provider and window), dashes when unknown. It grows to show only the lit tiles. Stale, unknown, disconnected and active-trip states always stay explicit, even with no tile lit. The tiles are the canonical four: WAITING ON YOU, STUCK, INPUT CHANGED, SCRAM. Audit trips and lane/egress blocks count once in STUCK, with the cause on the row. Rod, SCRAM and oversight detail stay one key away in L1 focus. "First-out" is used only when the event record proves order; otherwise the line says "first observed".

**L2 order (amends §3.4 attention-first).** Rows keep their place once shown, and new work (including work that needs the owner) is appended at the bottom. Selection follows the work's package ID across refreshes; folding never hides the selected row. Attention is found with the count, the row glyphs and `]`/`[`.

**Freshness.** Each API source keeps its own last good reading and time. Past the refresh interval plus 10 s grace a source reads unknown; live work stays visible marked `NOT LIVE · as of HH:MM:SS`. Losing the sign-in drops kept readings. Reads never block keys, and collection continues while a child session has the terminal.

**L3 pinning.** Opening review pins the package ID, revision and evidence digests, findings, checks and diff. Background refreshes never replace reviewed content. If the revision or evidence changes, the work disappears, or the reading loses freshness, the review stays visible, marked, with decisions disabled until an explicit reload.

---

## 4. Spillage Purge & Attested Reintegration

Standard SCRAM stops agent execution and quarantines output when something goes wrong. A **data spillage** incident — for example, an `export-controlled` file, customer secret, or restricted medical/financial record entering an unapproved worktree, prompt, or external provider call — requires structured containment, local sanitization without destroying audit integrity, vendor notification artifacts, and attested return to service.

### 4.1 Four-Phase Spillage Lifecycle

```mermaid
stateDiagram-v2
  [*] --> Normal
  Normal --> SpillageTrip : Secret Guard critical hit / Lane breach / Manual SCRAM --spillage
  SpillageTrip --> ExposureInventory : Rods dropped & worktrees moved to Hold Yard
  ExposureInventory --> LocalPurgeAndPacket : Blast-radius manifest sealed
  LocalPurgeAndPacket --> AttestedReintegration : Local bytes purged (tombstones written) + Vendor packet generated
  AttestedReintegration --> Normal : Tier 2 signed SpillageReintegrationAttestation verified by kernel
```

#### Phase 1 — Trip & Containment (`SCRAM: SPILLAGE`)

- **Triggers:** Automatic trip on a critical Secret Guard / Data Lane boundary violation, OR manual trip by an authorized Member (`controlrod scram --spillage --scope <project|org> --reason "..."` or Web SCRAM modal).
- **Immediate action:**
  - Drops control rods for the affected scope (target: visible in L1/L2 within 1000 ms of live event receipt on Web and TUI).
  - Terminates active runs in scope and moves affected worktrees into the Hold Yard (`quarantine`) with read-only permissions for investigation.
  - Appends a signed `SpillageDeclared` event to the hash-chained event log containing the incident ID, scope, triggering digest/rule ID (never the raw spilled secret), and timestamp.

#### Phase 2 — Exposure Identification (Blast-Radius Inventory)

- The daemon and control plane query the agent-unwritable Flight Recorder to build a deterministic, digest-pinned **Exposure Manifest** (`spillage-exposure-manifest.json`):
  - **Local footprint:** Affected worktree paths, git object/commit SHAs, staged files, cached evidence blobs, and any `content-masked` transcripts whose time window overlaps the spillage.
  - **External footprint:** Every outbound provider endpoint, model ID, request timestamp, and provider request ID (when returned by the API) recorded during the exposed runs.
  - **Honest blind-spot disclosure:** Explicitly lists instrumentation gaps (for example, `egress_enforcement: "endpoint not enforced"` or `privacy_mode: "metadata-only" — prompt body not captured locally`) so investigators never mistake missing telemetry for proof of non-exposure.

#### Phase 3 — Local Purge, Cryptographic Tombstones & Vendor-Deletion Packet

1. **Local Purge & Sanitization:**
   - Removes quarantined worktrees, unreferenced git objects (`git gc --prune=now` on isolated staging refs), temporary caches, and any local evidence payload blobs containing the spilled bytes.
   - **Audit-chain integrity preservation:** Control Rod never rewrites or truncates the append-only event chain. Instead, purged payload blobs in `CONTROLROD_EVIDENCE_STORE` are replaced with a signed **Spillage Tombstone** record:
     ```json
     {
       "status": "PURGED_SPILLAGE",
       "spillage_id": "spl_01...",
       "original_sha256": "sha256:...",
       "purged_at": "2026-12-10T15:04:00Z",
       "purged_by_daemon": "dmn_...",
       "authorization_event_seq": 412
     }
     ```
   - `pnpm cr verify` is extended (CODEOWNERS) to recognize authorized tombstones as `PURGED_SPILLAGE (authorized at seq 412)` — keeping unauthorized deletions cleanly flagged as `INCOMPLETE` or `TAMPERED`.
2. **Vendor-Deletion & Incident Packet:**
   - Generates a signed `spillage-incident-packet.tar.gz` (JSON + human-readable Markdown summary) containing:
     - Affected provider names, endpoints, timestamps, and API request IDs.
     - Affected artifact SHA-256 digests and classification lane (never raw contraband payload).
     - Checklist for the customer's security/legal officer to submit deletion/zero-retention confirmation requests under the customer's provider contract.
   - **Honest boundary:** Control Rod can purge local bytes under its daemon's control and generate the vendor packet, but cannot cryptographically verify deletion inside a third-party provider's infrastructure. Vendor confirmation is recorded as an external organizational attachment by a qualified human.

#### Phase 4 — Attested Reintegration

- The affected project or organization remains locked (rods inserted) until a qualified Member completes a **Tier 2 step-up cryptographic signature** (`SpillageReintegrationAttestation`) binding:
  1. `exposure_manifest_digest`
  2. `local_purge_verification_digest` (fresh Secret Guard / lane re-scan confirming zero residual contraband matches in active worktrees)
  3. `vendor_packet_digest` and organizational disposition reference (e.g., ticket ID / legal sign-off / "local-only, no external egress recorded")
  4. Optional Corrective Action link (addressing [`docs/qa-standards.md`](../../qa-standards.md) Appendix B XVI)
- Only after the kernel verifies the Tier 2 signature and signer qualification does the SCRAM/Spillage lock lift and rods withdraw.

---

## 5. Trust-Surface Sign-Off Queue

Per `AGENTS.md` Rules 1–2 and [`.github/CODEOWNERS`](../../../.github/CODEOWNERS), no agent or contributor may edit protected trust surfaces without an open change record under `.nuclear/changes/<slug>/` and sole-maintainer recorded sign-off ([`docs/collaboration.md`](../../collaboration.md#sole-maintainer-sign-off), [ADR 0025](../../adr/0025-sole-maintainer-sign-off.md)).

### 5.1 Protected Trust-Surface Changes (Blocked Until Recorded Sign-Off)

| Queue ID | CODEOWNERS Path | Proposed Change | Why It Is a Trust Surface | Change Record & Sign-Off Needed |
| --- | --- | --- | --- | --- |
| **TS-01** | `/spec/` | Additive TypeSpec contracts for Flight Recorder `privacy_mode`, `AssuranceMethod` enum, CRGO 5-state schema, `OverlayManifest` / `OverlayFinding`, signed `AibomRecord`, and `Spillage` / `PurgedTombstone` events | Contracts in `spec/` are the single source of truth across API, kernel, web, and daemon | `.nuclear/changes/governance-contracts/` + maintainer yes |
| **TS-02** | `/kernel/` and `/services/api/kernel/` | Enforce Tier 2 assurance requirements, blind-checker overlay blocking rules, and Spillage lock/reintegration state machine transitions in the Rust/WASM kernel | Kernel enforces human-only authority, independent verification, and irreversible state transitions | `.nuclear/changes/kernel-stakes-spillage/` + maintainer yes |
| **TS-03** | `/policies/` | Replace placeholder Cedar floors with enforceable policies for Stakes Tiers (0/1/2), Data-Lane disclosure routing, and mandatory QA/Cybersecurity overlay gates | Cedar policies define non-overridable authorization floors | `.nuclear/changes/cedar-governance-floors/` + maintainer yes |
| **TS-04** | `/services/api/src/auth.ts` | Add pluggable Tier 2 assurance verifiers: `ssh-sk` (SSHSIG), `oidc-enterprise` step-up (`acr_values`/`nonce`), and `piv-cac` (X.509 PKCS#11) alongside existing WebAuthn | Controls human authentication and cryptographic decision binding | `.nuclear/changes/pluggable-assurance/` + maintainer yes |
| **TS-05** | `/daemon/internal/runner/` | Implement agent-unwritable Flight Recorder capture (`metadata-only` / `content-masked`), synchronous Secret Guard, Instruction/Memory Firewall pinning, optional Egress Allow-List proxy, and Spillage local purge | Runner controls agent confinement, attestation integrity, and local sanitization | `.nuclear/changes/runner-confinement-recorder/` + maintainer yes |
| **TS-06** | `/tests/redteam/` | Add adversarial test cases for instruction-firewall bypass, secret-guard evasion, blind-overlay prompt injection, rubber-stamp dwell spoofing, and spillage-tombstone forgery | Red-team catalog validates security invariants against regressions | `.nuclear/changes/governance-redteam/` + maintainer yes |
| **TS-07** | `/docs/adr/` | Record formal ADRs for Terminal TUI architecture, CRGO 5-state ontology, Pluggable Assurance providers, and Spillage Cryptographic Tombstones | ADRs are governed architectural commitments | `.nuclear/changes/governance-adrs/` + maintainer yes |
| **TS-08** | `/.github/`, `/scripts/`, `/packages/check-action/action.yml` | Wire Audit-Slow overlay checks, signed AIBOM verification, and cross-surface TUI/Web parity tests into CI and GitHub Action | CI workflows and check-action govern merge and release gates | `.nuclear/changes/governance-ci/` + maintainer yes |

### 5.2 Parallel Non-Trust-Surface Work (Normal PRs, Green CI)

The following slices do **not** touch `.github/CODEOWNERS` paths and can proceed in parallel behind feature flags or against fixture contracts while the queue above awaits maintainer review:

- `daemon/internal/tui/` and `daemon/cmd/controlrod/tui.go`: 4-level ISA-101 Terminal Control Room (`controlrod tui`) and Go golden snapshot tests (`80x24`, `120x40`, `NO_COLOR=1`).
- `apps/web/src/pages/` and `apps/web/src/components/control-room/`: Oversight Health Gauge component, L4 CRGO 5-state matrix UI, Spillage hazard banner state, and L3 overlay finding viewer.
- `docs/governance/`: Overlay contract ([`overlay-contract.md`](../../governance/overlay-contract.md)), CRGO control catalog documentation, and auditor guides.
- Read-only advisory overlay definitions and offline Stage-1 deterministic verifier scripts outside `/scripts/` and `/daemon/internal/runner/`.
