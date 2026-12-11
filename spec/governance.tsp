import "@typespec/http";

using Http;

/**
 * Read-only governance views (services/api/src/governance.ts, ADR 0027): the Control Rod
 * Governance Ontology (governance/ontology.json), its live matrix, oversight health and a
 * package's AI bill of materials. None of these routes writes anything.
 */
namespace ControlRod.Api;

union GovernanceStatus {
  "evidenced-runtime",
  "partial",
  "gap",
  "inherited-provider",
  "yours-organizational",
}

union GovernanceRuntimeMode {
  "build-fast-sync",
  "build-fast-async",
  "audit-slow",
  "stakes-based",
  "on-demand",
}

union GovernanceFamilyId {
  "CR-INV",
  "CR-CON",
  "CR-FLW",
  "CR-LOG",
  "CR-MEM",
  "CR-SEP",
  "CR-OVR",
  "CR-SUP",
  "CR-INC",
}

union ControlFreshness {
  "evidenced",
  "partial-observed",
  "not-yet-observed",
  "degraded",
  "not-applicable",
}

model GovernanceTaxonomyEntry {
  label: string;
  description: string;
}

model GovernanceOrientationFramework {
  label: string;
  tier: string;
  edition: string;
  note: string;
}

model GovernanceFamily {
  id: GovernanceFamilyId;
  name: string;
  summary: string;
}

model GovernanceControl {
  id: string;
  family: GovernanceFamilyId;
  title: string;
  objective: string;
  runtime_mode: GovernanceRuntimeMode;
  evidence_artifact: string;
  status: GovernanceStatus;
  status_note: string;
  lineage: string[];

  /** Framework key (for example `sp800_53`) to bare identifiers, for orientation only. */
  orientation: Record<string[]>;
}

model GovernanceOntology {
  $schema: string;
  id: string;
  name: string;
  version: string;
  license: string;
  as_of: string;
  compliance_disclaimer: string;
  status_taxonomy: Record<GovernanceTaxonomyEntry>;
  runtime_modes: Record<GovernanceTaxonomyEntry>;
  orientation_frameworks: Record<GovernanceOrientationFramework>;
  families: GovernanceFamily[];
  controls: GovernanceControl[];
}

model GovernanceFamilySummary {
  id: GovernanceFamilyId;
  name: string;
  total: int32;

  /** Count per GovernanceStatus. */
  byStatus: Record<int32>;
}

model GovernanceSummary {
  ontologyId: string;
  ontologyVersion: string;
  asOf: string;
  totalControls: int32;

  /** Count per GovernanceStatus. */
  byStatus: Record<int32>;

  byFamily: Record<GovernanceFamilySummary>;

  /** Count per GovernanceRuntimeMode. */
  byRuntimeMode: Record<int32>;

  complianceDisclaimer: string;
}

model GovernanceOntologyView {
  ontology: GovernanceOntology;
  sha256: string;
  summary: GovernanceSummary;
}

model GovernanceRuntimeSignal {
  count: int32;
  lastAt?: string | null;
}

model LiveGovernanceSignals {
  events?: GovernanceRuntimeSignal;
  chainSeals?: GovernanceRuntimeSignal;
  packages?: GovernanceRuntimeSignal;
  runs?: GovernanceRuntimeSignal;
  attestedRuns?: GovernanceRuntimeSignal;
  daemonSigningKeys?: GovernanceRuntimeSignal;
  sandboxPolicies?: GovernanceRuntimeSignal;
  sandboxedRuns?: GovernanceRuntimeSignal;
  egressFilterEnabled?: boolean;
  egressFilteredRuns?: GovernanceRuntimeSignal;
  blindPreChecks?: GovernanceRuntimeSignal;
  verifications?: GovernanceRuntimeSignal;
  signedDecisions?: GovernanceRuntimeSignal;
  signerQualifications?: GovernanceRuntimeSignal;
  oversightDecisions?: GovernanceRuntimeSignal;
  rubberStampAlert?: boolean;
  scramEvents?: GovernanceRuntimeSignal;
  instructionFirewallChecks?: GovernanceRuntimeSignal;
  dataLaneMarkings?: GovernanceRuntimeSignal;
  aibomRecords?: GovernanceRuntimeSignal;
  runtimeProbes?: GovernanceRuntimeSignal;
}

model LiveGovernanceControl {
  ...GovernanceControl;
  baselineStatus: GovernanceStatus;
  freshness: ControlFreshness;
  observedCount: int32 | null;
  lastEvidencedAt: string | null;
  degraded: boolean;
  liveEvidenceNote: string;
}

model LiveGovernanceSummary {
  ...GovernanceSummary;
  observedControlCount: int32;
  degradedControlCount: int32;
}

model LiveGovernanceMatrix {
  ontologyId: string;
  ontologyVersion: string;
  asOf: string;
  complianceDisclaimer: string;
  ontologySha256?: string;
  summary: LiveGovernanceSummary;
  families: GovernanceFamily[];
  controls: LiveGovernanceControl[];
  signals: LiveGovernanceSignals;
}

model OversightHealth {
  totalDecisions: int32;
  humanOverrideCount: int32;
  humanOverrideRate: float64 | null;
  blindCheckTotal: int32;
  blindCheckCaughtCount: int32;
  blindCheckCatchRate: float64 | null;
  meanDwellSeconds: float64 | null;
  dwellSampleCount: int32;
  rubberStampAlert: boolean;
  rubberStampReason: string | null;
  breakdown: {
    returned: int32;
    rejected: int32;
    acceptedWithFindings: int32;
    overridden: int32;
  };
  asOf: string;
}

model InstructionFirewallFinding {
  controlId: "CR-MEM-01";
  path: string;
  normalizedPath: string;
  matchedRule: string;
  category: "standing-instruction" | "agent-config-dir" | "mcp-config" | "hooks" | "ci-workflow";
  action: "hold";
  reason: string;
}

model InstructionFirewallReport {
  controlId: "CR-MEM-01";
  checkedCount: int32;
  held: boolean;
  holdings: InstructionFirewallFinding[];
  allowedPaths: string[];
}

model PackageAibomModel {
  provider: string;
  `model`: string;
  roles: string[];
  runtime_binary_sha256: string;
}

model PackageAibomRun {
  id: string;
  role: string;
  round: int32;
  status: string;
  agent_baseline: string;
  provider: string;
  `model`: string;
  runtime_binary_sha256: string;
  permission_mode: string;
  sandbox_profile: string;
  egress_status: string;
  privacy_mode: string;
  attestation_status: "verified" | "failed" | "not-recorded";
  attestation_key_id: string;
  started_at: string;
  finished_at: string;
}

model PackageAibomOutput {
  path: string;
  sha256: string;
}

model PackageAibom {
  schema: "controlrod.aibom.v1";
  compliance_disclaimer: string;
  package: {
    id: string;
    revision: int32;
    status: string;
    title: string;
    grade: string;
    data_lane: string;
    discipline: string;
    workflow_pack: string;
    context_profile: string;
    brief_digest: string;
    subject_digest: string;
    created_at: string;
    updated_at: string;
  };
  policy: {
    policy_set_id: string;
    policy_set_version: int32 | "not-recorded";
    policy_digest: string;
    sandbox_policy_id: string;
    sandbox_policy_version: int32 | "not-recorded";
    sandbox_policy_digest: string;
    signing_policy_mode: string;
    egress_filter: string;
    data_lane: string;
  };
  models: PackageAibomModel[];
  runs: PackageAibomRun[];
  outputs: PackageAibomOutput[];
  standing_instruction_check: InstructionFirewallReport;
  digest: {
    algorithm: "sha256";
    value: string;
  };
}

@route("/governance")
namespace Governance {
  /** The loaded ontology with its SHA-256 and computed summary. 404 when the ontology file is missing or invalid. */
  @route("/ontology") @get op ontology(): GovernanceOntologyView | {
    @statusCode statusCode: 404;
    @body body: ApiError;
  };

  /** The live matrix: each control with what this organization's records show of it. */
  @route("/matrix") @get op matrix(): LiveGovernanceMatrix;

  /** Override rate, blind-check catch rate and review dwell from this organization's decisions. */
  @route("/oversight") @get op oversight(): OversightHealth;
}

@route("/packages/{id}/aibom")
namespace PackageAiboms {
  /** A package's AI bill of materials: models, runs, policies, outputs and the instruction firewall check. */
  @get op aibom(@path id: string): PackageAibom | {
    @statusCode statusCode: 404;
    @body body: ApiError;
  };
}
