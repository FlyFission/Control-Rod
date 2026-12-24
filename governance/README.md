# Control Rod Governance Ontology (CRGO)

The Control Rod Governance Ontology (CRGO) is an Apache-2.0, clean-room catalog of engineering and operational governance controls for agentic software and capital-project workflows. It lives in [`ontology.json`](ontology.json) and is constrained by [`schema.json`](schema.json) (JSON Schema Draft 2020-12).

**Read this first.** Control Rod is not a quality assurance program and is not certified, qualified, or compliant with any standard. This directory makes no compliance claim and offers no guarantee. CRGO records where an engineering team or assessor looks for evidence, what Control Rod does on `main` today, and what remains missing, inherited from an upstream provider, or owned by your organization. See [docs/boundary.md](../docs/boundary.md), [docs/qa-standards.md](../docs/qa-standards.md), and [docs/governance/copyright-and-honesty.md](../docs/governance/copyright-and-honesty.md).

## Control families

CRGO organizes controls into nine families, each with a stable `CR-<FAMILY>-<NN>` identifier:

| Family ID | Name | Focus |
| --- | --- | --- |
| `CR-INV` | Inventory & Attribution | Active AI use cases, non-human principal identity, pinned revisions, and unmanaged external workspaces |
| `CR-CON` | Confinement & Isolation | Fail-closed confinement preflights, read-only trust surfaces, egress filtering, and live intent-drift tripwires |
| `CR-FLW` | Data Lanes & Sovereignty | Export-control and deemed-export lanes, metadata-vs-content minimization, secret guards, and provider retention boundaries |
| `CR-LOG` | Flight Recorder & Integrity | Append-only hash-chained event logs, offline verification, external witnessing, run attestations, and record retention |
| `CR-MEM` | Instruction & Memory Hygiene | Standing instruction firewalls (`CLAUDE.md`, `AGENTS.md`, hooks, MCP), clean checker contexts, input hardening, and scoped briefs |
| `CR-SEP` | Independent Verification & Overlays | Cross-provider independent pre-checks, non-waivable evidence, enforceable policy floors, and independent human audits |
| `CR-OVR` | Human Oversight & Assurance | Digest-bound passkey approvals, anti-rubber-stamp override monitoring, versioned signer qualifications, and operator training |
| `CR-SUP` | Supply Chain & Drift | Automatic AIBOM and license provenance, continuous model/CLI drift detection, reproducible builds, and supplier qualification |
| `CR-INC` | Incident, Spillage & Recovery | SCRAM emergency stops, spillage containment and cryptographic purge, safe degradation and reintegration, and corrective actions |

## The five-state honest evidence model

Every control carries an explicit `status` reflecting Control Rod `main` today, paired with a one-sentence `status_note`:

| Status | Meaning |
| --- | --- |
| `evidenced-runtime` | Built on `main` with runtime enforcement or automated verification producing inspectable records. |
| `partial` | Part of the control is on `main`; `status_note` states plainly what is still missing. |
| `gap` | Not built on `main` yet (whether a decision record exists or not). |
| `inherited-provider` | Depends on an upstream model or infrastructure provider's controls and contracts rather than Control Rod runtime code. |
| `yours-organizational` | Belongs to your organization's QA program, legal review, staffing, or training; Control Rod does not attempt to replace it. |

Do not hand-type summary counts in documentation. Compute live counts directly from `governance/ontology.json`:

```bash
python3 tools/check_governance_ontology.py --summary
```

## Runtime enforcement modes

Each control also declares a `runtime_mode` showing when and how it runs:

- `build-fast-sync`: inline enforcement at dispatch, kernel transition, commit, or publish time.
- `build-fast-async`: continuous evaluation in CI, background jobs, or post-event telemetry pipelines.
- `audit-slow`: periodic organizational, supplier, or assessment review.
- `stakes-based`: triggered or tightened by project data lane, rigor tier, or approval stakes.
- `on-demand`: explicit operator action during incident response, spillage handling, or outside-work checks.

## Lineage vs. orientation

CRGO keeps **lineage** and **orientation** strictly separate:

- `lineage` names only Tier-1 U.S. federal public-domain sources that shaped the engineering control (such as NIST SP 800-53 Rev. 5, NIST SP 800-171 Rev. 3, NIST SP 800-218A, NIST AI 100-1, OMB M-25-21, OMB M-26-14, 10 CFR 50 App. B, 10 CFR 810, 15 CFR 734, 32 CFR 2002, DOE-HDBK-1028, NIST SP 800-88 Rev. 2, and CISA/NSA guidance).
- `orientation` maps external frameworks (`sp800_53`, `sp800_171r3`, `ai_rmf`, `owasp_agentic_2026`, `mitre_atlas`, `iso_42001`, `soc2`, `nqa_1`) strictly to **short public IDs or clause numbers**. No prose or requirement text from external standards is copied.

SP 800-53 and AI RMF IDs are checked against the NIST identifier lists in [frameworks/](frameworks/README.md). Each control's `sp800_171r3` IDs are derived from its `sp800_53` IDs through NIST's official mapping, never typed: `python3 tools/check_governance_ontology.py --write-derived` rewrites them.

See [docs/governance/copyright-and-honesty.md](../docs/governance/copyright-and-honesty.md) for the full three-tier policy.

## Validating and extending CRGO

Run the validator and its test suite after any edit to `governance/` or `docs/governance/`:

```bash
python3 tools/check_governance_ontology.py --summary
python3 -m unittest tools/test_check_governance_ontology.py
```

When adding or updating a control:

1. Write `objective`, `evidence_artifact`, and `status_note` in plain, original engineering language.
2. Verify `status` against actual code and tests on `main` (see [docs/status.md](../docs/status.md)) rather than design intent.
3. Put only Tier-1 U.S. federal public-domain citations in `lineage`.
4. Put only short public IDs or clause pointers (40 characters or fewer, no sentences) in `orientation`. After changing `sp800_53`, run `--write-derived`.
5. Run `python3 tools/check_governance_ontology.py --summary` to confirm schema validity, lineage hygiene, orientation ID hygiene, and public-claims honesty.

## Audit records

The daemon records every card run in `~/.controlrod/flight-recorder/flight.jsonl`: a hash-chained, metadata-only log in the daemon's home, where agents cannot write ([ADR 0027](../docs/adr/0027-governance-ontology-and-audit-slow.md)).

```bash
controlrod audit status              # the rollup, with the flight log's chain checked
controlrod audit export --out DIR    # rollup, report, matrix-evidence.csv, ai-rmf-evidence.csv, ai-inventory.csv, exceptions.csv
```

Each author run's patch is also read once, quietly: packages it adds to a manifest and added lines that hide characters from a reviewer each get one run-log line and a count in the flight record. Nothing holds the run.

`ai-inventory.csv` lists every agent runtime and model that ran, per role and repository, and flags a runtime whose executable or model changed. `exceptions.csv` lists runs that did not succeed and instruction firewall notes: the rows an auditor samples first. `ai-rmf-evidence.csv` has the same shape as the matrix file, keyed by AI RMF subcategory. Both commands read signed decisions from the running control plane for oversight health, and say why when they could not (`--offline`, not running, or the CLI token refused).

`matrix-evidence.csv` has one row per SP 800-53 control that CRGO points to: the CRGO controls behind it, their status and live badge, and the sealed bundle digest. Its `control_id` column joins to any control matrix keyed by SP 800-53 ID. It carries evidence only; the compliance status in that matrix stays a person's call.
