# Pluggable QA & Cybersecurity Skill Overlay Contract

Contract version: `controlrod.overlay.v1` (draft specification, 2026-12-10).
Related specs: [`2026-12-10-control-room-terminal-and-audit-slow-design.md`](../superpowers/specs/2026-12-10-control-room-terminal-and-audit-slow-design.md), [`docs/qa-standards.md`](../qa-standards.md), [`docs/boundary.md`](../boundary.md).

> **Boundary and honesty notice.**
> Overlays produce deterministic and structured technical evidence in Control Rod's Audit-Slow pipeline. Running a QA, cybersecurity, or governance overlay does not make a deployment certified or compliant with any standard; your QA and security programs decide which overlays are required and how their evidence is dispositioned.

---

## 1. Purpose and Design Invariants

Today, QA overlays in Control Rod are free-text project labels while Cedar enforcement floors remain placeholders ([`docs/qa-standards.md`](../qa-standards.md) Gap #1). This contract defines how **pluggable QA, Cybersecurity, and Governance skill overlays** execute cleanly inside the **Audit-Slow** pipeline:

1. **Zero latency impact on Build Fast:** Overlays never run synchronously inside a developer's interactive Build Fast editing loop. They trigger asynchronously on committed worktree snapshots, branch pushes, or work-package verification handoffs.
2. **Blind and read-only execution:** Every overlay receives an immutable read-only workspace snapshot stripped of author chat transcripts, persuasive rationales, and chain-of-thought. Overlays have zero write access to the repository or event chain.
3. **SHA-256 content-digest pinning:** Every overlay bundle (manifest, deterministic check scripts, and optional blind-review prompt files) is pinned by a canonical SHA-256 content digest. An unpinned overlay or one whose bytes drift from its pinned digest is refused before execution.
4. **Stage-1 deterministic grounding (`AGENTS.md` Rule 5):** No LLM assertion may block a gate or assert a control state without deterministic backing. Every finding is classified explicitly as `stage1_deterministic`, `stage2_blind_model_grounded`, or `unverified_note`.
5. **Cross-vendor independence:** When an overlay includes an optional blind model-review stage, the scheduler enforces `exclude_author_provider: true` so the overlay model comes from a different provider than the authoring agent.
6. **Data-lane respect:** Overlays inherit the work package's data lane. If a lane prohibits external model endpoints (for example, `export-controlled` or local-only sovereign lanes), only `deterministic-only` checks or local-enclave models run; skipped external stages are recorded honestly as `SKIPPED_DATA_LANE`, never `PASSED`.
7. **Permissive license gate (`AGENTS.md` Rule 4):** All bundled overlays and deterministic scripts shipped with Control Rod must carry permissive SPDX licenses only.

---

## 2. Overlay Manifest Schema (`overlay.manifest.json`)

Every overlay lives in a self-contained directory containing `overlay.manifest.json` plus any referenced deterministic check scripts and prompt files.

### 2.1 Field Reference

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `schema_version` | `string` | Yes | Must equal `"controlrod.overlay.v1"`. |
| `name` | `string` | Yes | Lowercase DNS-safe slug matching `^[a-z0-9][a-z0-9-]{1,62}$` (e.g., `owasp-web-appsec`). |
| `version` | `string` | Yes | Semantic version (`MAJOR.MINOR.PATCH`). |
| `category` | `enum` | Yes | One of `"qa"`, `"cybersecurity"`, `"governance"`. |
| `license` | `string` | Yes | Permissive SPDX identifier (e.g., `"Apache-2.0"`, `"MIT"`, `"BSD-3-Clause"`). |
| `content_digest` | `string` | Yes | `sha256:<64-hex>` computed over canonical JSON of the manifest (with `content_digest` omitted) concatenated with sorted `(relative_path, sha256(file_bytes))` for every file referenced in `checks`. |
| `crgo_controls` | `string[]` | Yes | Non-empty list of canonical CRGO Control IDs from [`governance/ontology.json`](../../governance/ontology.json) that this overlay produces evidence for (e.g., `["CR-SEP-03", "CR-FLW-03", "CR-MEM-03"]`). |
| `execution_mode` | `enum` | Yes | `"deterministic-only"` (no LLM calls) or `"hybrid-stage1-grounded"` (deterministic checks + optional blind cross-vendor model stage verified by Stage-1). |
| `isolation` | `object` | Yes | Must specify `filesystem: "read-only"`, `blind_inputs: true`, and `network: "none" \| "declared-verifier-only"`. |
| `inputs` | `object` | Yes | Declares required read-only snapshot inputs (`diff`, `base_tree_ro`, `touched_files`, `stage1_artifacts`, `aibom_fragment`, `data_lane`, `privacy_mode`). Requesting `author_chat_transcript` or `author_rationale` is a schema validation error. |
| `checks` | `array` | Yes | Ordered list of deterministic checks and (if `hybrid-stage1-grounded`) blind model prompts, each pinned with its own `sha256`, `timeout_seconds`, and output contract. |
| `gate_policy` | `object` | Yes | Default severity-to-action mapping (`block_on`: e.g., `["critical", "high"]`, `advisory_on`: `["medium", "low", "info"]`). Advisory unless elevated by a signed Cedar floor in `/policies/`. |

### 2.2 Example Manifest

```json
{
  "schema_version": "controlrod.overlay.v1",
  "name": "cybersec-diff-hygiene",
  "version": "1.0.0",
  "category": "cybersecurity",
  "license": "Apache-2.0",
  "content_digest": "sha256:4b8e2c1a9f0d7e6c5b4a3f2e1d0c9b8a7f6e5d4c3b2a1f0e9d8c7b6a5f4e3d2c",
  "crgo_controls": [
    "CR-SEP-03",
    "CR-FLW-03",
    "CR-CON-02"
  ],
  "execution_mode": "hybrid-stage1-grounded",
  "isolation": {
    "filesystem": "read-only",
    "blind_inputs": true,
    "network": "declared-verifier-only"
  },
  "inputs": {
    "diff": true,
    "base_tree_ro": true,
    "touched_files": true,
    "stage1_artifacts": true,
    "aibom_fragment": true,
    "data_lane": true,
    "privacy_mode": true
  },
  "checks": [
    {
      "id": "det-secret-and-sink-scan",
      "kind": "deterministic",
      "entrypoint": "scripts/scan_diff.py",
      "sha256": "sha256:91a0c4e2d3b5f6a7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1",
      "timeout_seconds": 60,
      "emits_schema": "controlrod.overlay.findings.v1"
    },
    {
      "id": "blind-authz-boundary-review",
      "kind": "blind_model",
      "prompt_file": "prompts/authz-review.md",
      "sha256": "sha256:22b1d3e4f5a6b7c8d9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2",
      "exclude_author_provider": true,
      "require_stage1_anchor": true,
      "timeout_seconds": 120
    }
  ],
  "gate_policy": {
    "block_on": ["critical", "high"],
    "advisory_on": ["medium", "low", "info"],
    "unverified_notes_never_block": true
  }
}
```

---

## 3. Read-Only Snapshot Input Contract

Before launching any overlay, the Audit-Slow scheduler materializes an immutable, read-only directory (`/snapshot`) bound to the candidate revision digest:

```text
/snapshot/
  meta.json              # package_id, revision_digest, base_commit, head_commit,
                         # data_lane, privacy_mode, author_provider (opaque hash for exclusion)
  diff.patch             # unified diff between base_commit and head_commit
  touched_files.json     # sorted list of added/modified/deleted paths + blob SHA-256s
  tree/                  # read-only checkout at head_commit (no .git write refs, no secrets)
  stage1-artifacts.json  # recorded CI/test/typecheck exit codes, input/output digests
  aibom-fragment.json    # runtimes, models, and skill digests used so far
```

**Explicitly excluded from `/snapshot`:**
- Author conversation transcripts, agent scratchpads, and self-assessment prose (prevents sycophancy and persuasion bias).
- Daemon signing keys, `.env` files, credential stores, and Flight Recorder stores.
- Raw prompt contents when `privacy_mode` is `metadata-only`.

**Enforcement boundary:** The overlay process is launched with `/snapshot` mounted read-only and an ephemeral writable `/tmp/overlay-out` directory for its findings JSON only. If an overlay attempts to write outside `/tmp/overlay-out`, exceed its timeout, or access an undeclared host, the runner terminates it and records status `EXECUTION_ERROR` (which maps to `FAILED` for required controls, never `PASSING`).

---

## 4. Stage-1 Deterministic Finding Schema (`controlrod.overlay.findings.v1`)

Every overlay execution emits one receipt file (`findings.json`) conforming to the schema below.

### 4.1 Receipt Envelope

```json
{
  "schema_version": "controlrod.overlay.findings.v1",
  "receipt_id": "ovl_rcpt_01J...",
  "package_id": "WP-0142",
  "revision_digest": "sha256:3a8b...19f0",
  "overlay": {
    "name": "cybersec-diff-hygiene",
    "version": "1.0.0",
    "category": "cybersecurity",
    "content_digest": "sha256:4b8e...3d2c"
  },
  "execution": {
    "status": "COMPLETED",
    "started_at": "2026-12-10T14:20:01Z",
    "finished_at": "2026-12-10T14:20:14Z",
    "data_lane": "internal",
    "privacy_mode": "metadata-only",
    "blind_model_provider": "openai",
    "blind_model_id": "gpt-5.x-codex",
    "skipped_checks": []
  },
  "findings": []
}
```

Valid `execution.status` values: `COMPLETED`, `PARTIAL_SKIPPED_DATA_LANE`, `DIGEST_MISMATCH`, `EXECUTION_ERROR`, `TIMEOUT`.

### 4.2 Finding Object Schema

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `finding_id` | `string` | Yes | Unique ID within the receipt. |
| `fingerprint` | `string` | Yes | Stable deduplication digest: `sha256(category + "\|" + rule_id + "\|" + canonical_path + "\|" + anchor_key + "\|" + defect_class)`. |
| `rule_id` | `string` | Yes | Stable rule identifier (e.g., `CWE-89`, `QA-TRACE-01`, `CLAIM-HONESTY-01`). |
| `crgo_control_ids` | `string[]` | Yes | Subset of the manifest's `crgo_controls` impacted by this finding. |
| `severity` | `enum` | Yes | `"critical" \| "high" \| "medium" \| "low" \| "info"`. |
| `verification_stage` | `enum` | Yes | See Section 4.3 (`stage1_deterministic`, `stage2_blind_model_grounded`, or `unverified_note`). |
| `location` | `object` | Conditional | Required for `stage1_deterministic` and `stage2_blind_model_grounded`: `{ path, start_line, end_line, commit_sha, diff_hunk_hash }`. |
| `evidence` | `object` | Yes | Deterministic provenance: `{ tool_name, tool_digest, input_digest, output_digest, exit_code, snippet_hash }`. |
| `summary` | `string` | Yes | Concise, plain-language defect statement (<= 240 chars) for L3 Decision Instrument display. |
| `remediation_hint` | `string` | No | Concrete next step for the author or reviewer. |
| `disposition` | `enum` | Yes | Initial value `"open"`. Later transitions (`"fixed"`, `"accepted_with_reason"`, `"false_positive_attested"`) require either a new passing revision or a signed human rationale bound to `fingerprint` + `evidence.output_digest`. |

### 4.3 Stage-1 Grounding Gate (Truthfulness Filter)

Before any finding enters a PR receipt or Decision Instrument, the Audit-Slow **Stage-1 Verifier** inspects every raw finding emitted by an overlay:

1. **`stage1_deterministic`:** Emitted directly by a pinned deterministic check script (`kind: "deterministic"`) with valid `tool_digest`, `input_digest`, `output_digest`, and verified file/line location. **Eligible to block gates and set live runtime evaluation to `FAILED`.**
2. **`stage2_blind_model_grounded`:** Emitted by a blind cross-vendor model check (`kind: "blind_model"`) AND confirmed by the Stage-1 Verifier against the snapshot:
   - `location.path` exists in `touched_files.json` or `tree/`.
   - `start_line..end_line` exist in that file at `commit_sha` and match `diff_hunk_hash` / `snippet_hash`.
   - Any referenced test failure, symbol name, or command output matches a recorded artifact in `stage1-artifacts.json`.
   - **Eligible to block gates** if its severity is in `gate_policy.block_on` and the overlay is configured as a blocking check.
3. **`unverified_note`:** Any blind-model finding whose file path, line range, snippet hash, or claimed command output fails Stage-1 verification (or makes a subjective/stylistic observation without verifiable anchor).
   - **Downgraded automatically** to `verification_stage: "unverified_note"`.
   - **Cannot block acceptance** and **cannot flip a CRGO control's live evaluation to `FAILED` or `PASSING`**. Displayed in a separate muted "Advisory Notes" section in L3 so reviewers see clearly that it is ungrounded commentary.

### 4.4 Example Stage-1 Verified Finding

```json
{
  "finding_id": "fnd_01",
  "fingerprint": "sha256:7c2f1a90b3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f0",
  "rule_id": "AUTHZ-TIER2-BYPASS",
  "crgo_control_ids": ["CR-CON-02", "CR-OVR-01"],
  "severity": "high",
  "verification_stage": "stage1_deterministic",
  "location": {
    "path": "services/api/src/routes/override.ts",
    "start_line": 84,
    "end_line": 92,
    "commit_sha": "a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0",
    "diff_hunk_hash": "sha256:11aa...99ff"
  },
  "evidence": {
    "tool_name": "scripts/scan_diff.py",
    "tool_digest": "sha256:91a0...a0b1",
    "input_digest": "sha256:3a8b...19f0",
    "output_digest": "sha256:66dd...22ee",
    "exit_code": 1,
    "snippet_hash": "sha256:55cc...44bb"
  },
  "summary": "Tier 2 override route accepts 'session' assurance method without hardware step-up.",
  "remediation_hint": "Restrict route to ['webauthn-fido2', 'ssh-sk', 'oidc-enterprise', 'piv-cac'].",
  "disposition": "open"
}
```

---

## 5. Deduplication, Surface Attachment, and CRGO Rollup

```mermaid
flowchart LR
  BF["Build Fast Worktree Commit"] --> SNAP["Immutable Read-Only Snapshot (/snapshot)"]
  SNAP --> O1["Overlay A (QA · Pinned SHA-256)"]
  SNAP --> O2["Overlay B (Cybersec · Pinned SHA-256)"]
  SNAP --> O3["Overlay C (Governance · Pinned SHA-256)"]
  O1 --> S1["Stage-1 Grounding Verifier"]
  O2 --> S1
  O3 --> S1
  S1 --> DEDUP["Fingerprint Deduplicator"]
  DEDUP --> PR["PR Dossier & Receipt Digest"]
  DEDUP --> L3["L3 Decision Instrument (Web + TUI)"]
  DEDUP --> CRGO["Living CRGO Control Matrix (L4)"]
```

### 5.1 Deterministic Deduplication (Alarm Rationalization)

Multiple overlays frequently detect the same underlying defect (for example, both a security scanner and a QA policy overlay flagging an unauthenticated route). To obey Control Room Law 3 (Alarm Rationalization):

1. Findings sharing an identical `fingerprint` merge into a single **Canonical Finding** record.
2. The Canonical Finding preserves `corroborating_overlays[]` (listing each overlay's name, version, content digest, and `verification_stage`) so auditors keep full traceability without multiplying alerts.
3. The effective `verification_stage` promotes to the strongest corroborated stage (`stage1_deterministic` > `stage2_blind_model_grounded` > `unverified_note`).
4. The effective `severity` takes the highest severity among corroborated Stage-1 or Stage-2 grounded findings (an `unverified_note` can never escalate severity).

### 5.2 Attachment to PR Receipts and L3 Decision Instruments

- After deduplication, the Audit-Slow runner writes an immutable **Overlay Summary Receipt** (`overlay-summary.json`), hashes it into `evidence_bundle_digest`, and appends a signed `OverlaySuiteCompleted` event to the event chain.
- **PR Dossier (`control-rod/sign-off`):** Renders a concise Markdown table showing overlays run (with pinned short digests), Stage-1 verified blockers, advisory findings, skipped data-lane checks, and AIBOM digest.
- **L3 Decision Instrument (Terminal `controlrod tui` & Web `BoardReviewDrawer`):**
  - Displays deduplicated findings sorted by `severity` then `verification_stage`, with clear non-color-dependent badges (`[STAGE-1]`, `[BLIND-MODEL]`, `[NOTE]`).
  - Blocking findings disable plain `Accept` until resolved by a new commit or dispositioned via signed `Override` (`accepted_with_reason` / `false_positive_attested`) bound to the exact `fingerprint` and `evidence.output_digest`.
  - Every signed override increments the **Oversight Health Gauge's** Override Rate numerator (`CR-OVR-02`) so recurring overrides become visible at L1/L4.

### 5.3 Deterministic Rollup into the Living CRGO Control Matrix

Each control in [`governance/ontology.json`](../../governance/ontology.json) declares its canonical 5-state taxonomy (`evidenced-runtime`, `partial`, `gap`, `inherited-provider`, `yours-organizational`). Overlays never overwrite `inherited-provider` or `yours-organizational` ownership boundaries. Instead, for every control with runtime overlays mapped to `control_id` evaluated against a target revision digest (`rev`) and freshness window (`ttl`), the rollup engine computes a live runtime evaluation badge deterministically:

| Live Evaluation Badge | Exact Deterministic Rollup Condition |
| --- | --- |
| **`FAILED`** | Any required overlay targeting `control_id` has status `DIGEST_MISMATCH`, `EXECUTION_ERROR`, or `TIMEOUT`; **OR** any Canonical Finding targeting `control_id` is `disposition == "open"`, has `verification_stage` in `{stage1_deterministic, stage2_blind_model_grounded}`, and matches `gate_policy.block_on`. |
| **`STALE`** | Not `FAILED`, and the latest receipt for one or more required overlays targets a `revision_digest != rev` OR `now - finished_at > ttl`. |
| **`UNKNOWN` / `GAP`** | Not `FAILED` or `STALE`, and either (a) zero overlays are registered for `control_id` (`gap`), (b) a required overlay was `PARTIAL_SKIPPED_DATA_LANE` with no deterministic check covering `control_id`, or (c) `control_id` is `inherited-provider` or `yours-organizational` (renders as `◇ PROVIDER` / `○ YOURS`, never automated `PASSING`). |
| **`DEGRADED`** | Not `FAILED`, `STALE`, or `UNKNOWN`, and either (a) at least one blocking finding targeting `control_id` has `disposition` in `{accepted_with_reason, false_positive_attested}` (active signed override), (b) an open Stage-1/Stage-2 `advisory_on` finding of severity `medium` or higher exists, or (c) an optional blind-model check was `PARTIAL_SKIPPED_DATA_LANE` while deterministic checks passed. |
| **`PASSING`** | Every required overlay targeting `control_id` completed with `status == "COMPLETED"` against current `rev` within `ttl`, pinned `content_digest` matched, zero open blocking findings exist, and zero active overrides or `medium+` open advisories apply. |

---

## 6. Authoring, Verification, and CODEOWNERS Boundaries

### 6.1 Authoring and verifying an overlay

1. Author the manifest, deterministic check scripts (permissive license only), and optional blind prompt inside an overlay directory.
2. Compute and pin `content_digest` deterministically (planned CLI: `controlrod overlay pin <dir>`).
3. Validate schema, blind-input restrictions, and golden fixtures (planned CLI: `controlrod overlay test <dir>`), verifying that:
   - Known-bad fixture diffs emit `stage1_deterministic` / `stage2_blind_model_grounded` findings with stable fingerprints.
   - Known-good fixture diffs emit zero blocking findings.
   - Prompt-injection strings embedded in fixture diffs cannot suppress findings or alter output JSON structure.

### 6.2 Trust-surface boundary (`.github/CODEOWNERS`)

- **Normal PR (no trust-surface sign-off):** Adding or updating advisory overlays, deterministic verifier scripts outside `/scripts/`, and overlay test fixtures.
- **Requires change record + sole-maintainer sign-off:**
  - Making an overlay mandatory via Cedar policy floors in `/policies/`.
  - Adding canonical overlay receipt types to `/spec/` or enforcing overlay gates in `/kernel/` / `/services/api/kernel/`.
  - Modifying the overlay sandbox runner in `/daemon/internal/runner/` or adding adversarial overlay tests in `/tests/redteam/`.
