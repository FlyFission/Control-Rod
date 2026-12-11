import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Db } from "./db/index.js";
import { touchedFiles } from "./change-files.js";
import { requireOwnPackage } from "./person-verification.js";
import { Refusal } from "./refusal.js";

/**
 * Governance ontology, live 5-state CRGO control matrix, human oversight health,
 * Standing Instruction & Memory Firewall parity checks (CR-MEM-01), and
 * deterministic package AIBOM (`controlrod.aibom.v1`) generation.
 *
 * Strictly read-only: never writes to PostgreSQL and never claims compliance.
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- database JSONB rows are schema-validated */
type Json = Record<string, any>;

export const GOVERNANCE_STATUSES = [
  "evidenced-runtime",
  "partial",
  "gap",
  "inherited-provider",
  "yours-organizational",
] as const;

export type GovernanceStatus = (typeof GOVERNANCE_STATUSES)[number];

export const GOVERNANCE_RUNTIME_MODES = [
  "build-fast-sync",
  "build-fast-async",
  "audit-slow",
  "stakes-based",
  "on-demand",
] as const;

export type GovernanceRuntimeMode = (typeof GOVERNANCE_RUNTIME_MODES)[number];

export const GOVERNANCE_FAMILY_IDS = [
  "CR-INV",
  "CR-CON",
  "CR-FLW",
  "CR-LOG",
  "CR-MEM",
  "CR-SEP",
  "CR-OVR",
  "CR-SUP",
  "CR-INC",
] as const;

export type GovernanceFamilyId = (typeof GOVERNANCE_FAMILY_IDS)[number];

/**
 * Ownership states that runtime technical signals must NEVER promote or claim as
 * runtime-evidenced.
 */
const PROTECTED_OWNERSHIP_STATUSES: ReadonlySet<GovernanceStatus> = new Set([
  "inherited-provider",
  "yours-organizational",
]);

const VALID_STATUS_SET: ReadonlySet<string> = new Set(GOVERNANCE_STATUSES);
const VALID_MODE_SET: ReadonlySet<string> = new Set(GOVERNANCE_RUNTIME_MODES);

export const AIBOM_SCHEMA_VERSION = "controlrod.aibom.v1" as const;
export const NOT_RECORDED = "not-recorded" as const;

export const DEFAULT_COMPLIANCE_DISCLAIMER =
  "Control Rod is not a quality assurance program and is not certified, qualified, or compliant with any standard. This record makes no compliance claim and offers no guarantee.";

export interface TaxonomyEntry {
  label: string;
  description: string;
}

export interface OrientationFramework {
  label: string;
  tier: string;
  edition: string;
  note: string;
}

export interface GovernanceFamily {
  id: GovernanceFamilyId;
  name: string;
  summary: string;
}

export interface GovernanceControl {
  id: string;
  family: GovernanceFamilyId;
  title: string;
  objective: string;
  runtime_mode: GovernanceRuntimeMode;
  evidence_artifact: string;
  status: GovernanceStatus;
  status_note: string;
  lineage: string[];
  orientation: Record<string, string[]>;
}

export interface GovernanceOntology {
  $schema: string;
  id: string;
  name: string;
  version: string;
  license: string;
  as_of: string;
  compliance_disclaimer: string;
  status_taxonomy: Record<GovernanceStatus, TaxonomyEntry>;
  runtime_modes: Record<GovernanceRuntimeMode, TaxonomyEntry>;
  orientation_frameworks: Record<string, OrientationFramework>;
  families: GovernanceFamily[];
  controls: GovernanceControl[];
}

export interface LoadedGovernanceOntology {
  ontology: GovernanceOntology;
  sha256: string;
  path: string;
}

export class GovernanceOntologyError extends Error {
  constructor(
    readonly code: "ontology-missing" | "ontology-invalid",
    readonly ontologyPath: string,
    message: string,
  ) {
    super(message);
    this.name = "GovernanceOntologyError";
  }
}

function resolveDefaultOntologyPath(): string {
  if (process.env.CONTROLROD_ONTOLOGY_PATH) {
    return process.env.CONTROLROD_ONTOLOGY_PATH;
  }
  const candidates = [
    // From services/api/src/governance.ts or services/api/dist/governance.js
    fileURLToPath(new URL("../../../governance/ontology.json", import.meta.url)),
    // Fallback if built under services/api/dist/src/governance.js
    fileURLToPath(new URL("../../../../governance/ontology.json", import.meta.url)),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return candidates[0]!;
}

/**
 * Loads `governance/ontology.json` cleanly from repo root (or an explicit path),
 * computing its SHA-256 digest and raising a typed GovernanceOntologyError if
 * missing or invalid.
 */
export function loadGovernanceOntology(ontologyPath?: string): LoadedGovernanceOntology {
  const resolved = ontologyPath ?? resolveDefaultOntologyPath();
  let rawBytes: Buffer;
  try {
    rawBytes = readFileSync(resolved);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new GovernanceOntologyError(
      "ontology-missing",
      resolved,
      `Governance ontology file could not be read at ${resolved}: ${detail}`,
    );
  }

  const sha256 = createHash("sha256").update(rawBytes).digest("hex");

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBytes.toString("utf8"));
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new GovernanceOntologyError(
      "ontology-invalid",
      resolved,
      `Governance ontology JSON is malformed at ${resolved}: ${detail}`,
    );
  }

  if (!parsed || typeof parsed !== "object") {
    throw new GovernanceOntologyError("ontology-invalid", resolved, "Governance ontology must be a JSON object");
  }
  const obj = parsed as Partial<GovernanceOntology>;
  if (obj.id !== "crgo" || !Array.isArray(obj.families) || !Array.isArray(obj.controls) || typeof obj.compliance_disclaimer !== "string") {
    throw new GovernanceOntologyError(
      "ontology-invalid",
      resolved,
      "Governance ontology is missing required CRGO fields (id, families, controls, compliance_disclaimer)",
    );
  }
  for (const c of obj.controls) {
    if (!c || typeof c.id !== "string" || !VALID_STATUS_SET.has(c.status) || !VALID_MODE_SET.has(c.runtime_mode)) {
      throw new GovernanceOntologyError(
        "ontology-invalid",
        resolved,
        `Governance ontology control ${String((c as { id?: unknown })?.id ?? "unknown")} has an invalid status or runtime_mode`,
      );
    }
  }

  return {
    ontology: obj as GovernanceOntology,
    sha256,
    path: resolved,
  };
}

function emptyStatusCounts(): Record<GovernanceStatus, number> {
  return {
    "evidenced-runtime": 0,
    partial: 0,
    gap: 0,
    "inherited-provider": 0,
    "yours-organizational": 0,
  };
}

function emptyRuntimeModeCounts(): Record<GovernanceRuntimeMode, number> {
  return {
    "build-fast-sync": 0,
    "build-fast-async": 0,
    "audit-slow": 0,
    "stakes-based": 0,
    "on-demand": 0,
  };
}

export interface FamilySummary {
  id: GovernanceFamilyId;
  name: string;
  total: number;
  byStatus: Record<GovernanceStatus, number>;
}

export interface GovernanceSummary {
  ontologyId: string;
  ontologyVersion: string;
  asOf: string;
  totalControls: number;
  byStatus: Record<GovernanceStatus, number>;
  byFamily: Record<string, FamilySummary>;
  byRuntimeMode: Record<GovernanceRuntimeMode, number>;
  complianceDisclaimer: string;
}

/**
 * Computes deterministic counts by 5-state status, family, and runtime mode,
 * always carrying the ontology's compliance disclaimer.
 */
export function computeGovernanceSummary(ontology: GovernanceOntology): GovernanceSummary {
  const byStatus = emptyStatusCounts();
  const byRuntimeMode = emptyRuntimeModeCounts();
  const byFamily: Record<string, FamilySummary> = {};

  for (const family of ontology.families) {
    byFamily[family.id] = {
      id: family.id,
      name: family.name,
      total: 0,
      byStatus: emptyStatusCounts(),
    };
  }

  for (const control of ontology.controls) {
    byStatus[control.status] += 1;
    byRuntimeMode[control.runtime_mode] += 1;
    let fam = byFamily[control.family];
    if (!fam) {
      fam = {
        id: control.family,
        name: control.family,
        total: 0,
        byStatus: emptyStatusCounts(),
      };
      byFamily[control.family] = fam;
    }
    fam.total += 1;
    fam.byStatus[control.status] += 1;
  }

  return {
    ontologyId: ontology.id,
    ontologyVersion: ontology.version,
    asOf: ontology.as_of,
    totalControls: ontology.controls.length,
    byStatus,
    byFamily,
    byRuntimeMode,
    complianceDisclaimer: ontology.compliance_disclaimer,
  };
}

/* ---- Oversight Health (CR-OVR-02) ---- */

export const RUBBER_STAMP_MIN_DECISIONS = 5;
export const RUBBER_STAMP_FAST_DWELL_SECONDS = 5;

export interface OversightDecisionRecord {
  kind?: string;
  reviewDwellMs?: number | null;
  preCheckVerdict?: string | null;
  acceptedWithFindings?: boolean;
  returned?: boolean;
  rejected?: boolean;
  overridden?: boolean;
}

export interface OversightHealth {
  totalDecisions: number;
  humanOverrideCount: number;
  humanOverrideRate: number | null;
  blindCheckTotal: number;
  blindCheckCaughtCount: number;
  blindCheckCatchRate: number | null;
  meanDwellSeconds: number | null;
  dwellSampleCount: number;
  rubberStampAlert: boolean;
  rubberStampReason: string | null;
  breakdown: {
    returned: number;
    rejected: number;
    acceptedWithFindings: number;
    overridden: number;
  };
  asOf: string;
}

/**
 * Computes human oversight health metrics from recorded decision and pre-check records.
 *
 * Honest screen invariants:
 * - Unknown rates are ALWAYS `null`, never `0` (e.g. `humanOverrideRate` is `null` when
 *   `totalDecisions === 0`; `blindCheckCatchRate` is `null` when `blindCheckTotal === 0`;
 *   `meanDwellSeconds` is `null` when no valid dwell times are recorded).
 * - `rubberStampAlert` fires when `totalDecisions >= 5`, override/return/reject/findings
 *   intervention count is 0 (`0%`), AND `meanDwellSeconds` is recorded and `< 5s`.
 */
export function computeOversightHealth(
  records: readonly OversightDecisionRecord[],
  now: Date = new Date(),
): OversightHealth {
  let totalDecisions = 0;
  let humanOverrideCount = 0;
  let returnedCount = 0;
  let rejectedCount = 0;
  let acceptedWithFindingsCount = 0;
  let overriddenCount = 0;

  let blindCheckTotal = 0;
  let blindCheckCaughtCount = 0;

  let dwellSumMs = 0;
  let dwellSampleCount = 0;

  for (const r of records) {
    const kind = typeof r.kind === "string" ? r.kind.toLowerCase() : "";
    const verdict = typeof r.preCheckVerdict === "string" ? r.preCheckVerdict.trim().toLowerCase() : "";

    if (verdict.length > 0) {
      blindCheckTotal += 1;
      if (verdict === "fail") {
        blindCheckCaughtCount += 1;
      }
    }

    // Check-only telemetry records contribute to blind check counts, not human decision counts.
    if (kind === "pre-check") {
      continue;
    }

    totalDecisions += 1;

    const isReturned = r.returned === true || kind === "return";
    const isRejected = r.rejected === true || kind === "reject";
    const isAcceptedWithFindings = r.acceptedWithFindings === true || kind === "accept-with-findings";
    const isOverridden =
      r.overridden === true ||
      kind === "override" ||
      kind === "override-independence" ||
      kind === "recheck-override";

    if (isReturned) returnedCount += 1;
    if (isRejected) rejectedCount += 1;
    if (isAcceptedWithFindings) acceptedWithFindingsCount += 1;
    if (isOverridden) overriddenCount += 1;

    if (isReturned || isRejected || isAcceptedWithFindings || isOverridden) {
      humanOverrideCount += 1;
    }

    if (typeof r.reviewDwellMs === "number" && Number.isFinite(r.reviewDwellMs) && r.reviewDwellMs >= 0) {
      dwellSumMs += r.reviewDwellMs;
      dwellSampleCount += 1;
    }
  }

  const humanOverrideRate = totalDecisions === 0 ? null : humanOverrideCount / totalDecisions;
  const blindCheckCatchRate = blindCheckTotal === 0 ? null : blindCheckCaughtCount / blindCheckTotal;
  const meanDwellSeconds = dwellSampleCount === 0 ? null : Math.round(dwellSumMs / dwellSampleCount) / 1000;

  const isRubberStamp =
    totalDecisions >= RUBBER_STAMP_MIN_DECISIONS &&
    humanOverrideCount === 0 &&
    meanDwellSeconds !== null &&
    meanDwellSeconds < RUBBER_STAMP_FAST_DWELL_SECONDS;

  const rubberStampReason = isRubberStamp
    ? `${totalDecisions} recorded decisions with 0% override/return rate and mean review dwell of ${meanDwellSeconds.toFixed(2)}s (< ${RUBBER_STAMP_FAST_DWELL_SECONDS}s threshold).`
    : null;

  return {
    totalDecisions,
    humanOverrideCount,
    humanOverrideRate,
    blindCheckTotal,
    blindCheckCaughtCount,
    blindCheckCatchRate,
    meanDwellSeconds,
    dwellSampleCount,
    rubberStampAlert: isRubberStamp,
    rubberStampReason,
    breakdown: {
      returned: returnedCount,
      rejected: rejectedCount,
      acceptedWithFindings: acceptedWithFindingsCount,
      overridden: overriddenCount,
    },
    asOf: now.toISOString(),
  };
}

/* ---- Live 5-State CRGO Matrix Evaluation ---- */

export interface RuntimeSignal {
  count: number;
  lastAt?: string | null;
}

export interface LiveGovernanceSignals {
  events?: RuntimeSignal;
  chainSeals?: RuntimeSignal;
  packages?: RuntimeSignal;
  runs?: RuntimeSignal;
  attestedRuns?: RuntimeSignal;
  daemonSigningKeys?: RuntimeSignal;
  sandboxPolicies?: RuntimeSignal;
  sandboxedRuns?: RuntimeSignal;
  egressFilterEnabled?: boolean;
  egressFilteredRuns?: RuntimeSignal;
  blindPreChecks?: RuntimeSignal;
  verifications?: RuntimeSignal;
  signedDecisions?: RuntimeSignal;
  signerQualifications?: RuntimeSignal;
  oversightDecisions?: RuntimeSignal;
  rubberStampAlert?: boolean;
  scramEvents?: RuntimeSignal;
  instructionFirewallChecks?: RuntimeSignal;
  dataLaneMarkings?: RuntimeSignal;
  aibomRecords?: RuntimeSignal;
  runtimeProbes?: RuntimeSignal;
}

export type ControlFreshness =
  | "evidenced"
  | "partial-observed"
  | "not-yet-observed"
  | "degraded"
  | "not-applicable";

export interface LiveGovernanceControl extends GovernanceControl {
  baselineStatus: GovernanceStatus;
  freshness: ControlFreshness;
  observedCount: number | null;
  lastEvidencedAt: string | null;
  degraded: boolean;
  liveEvidenceNote: string;
}

export interface LiveGovernanceMatrix {
  ontologyId: string;
  ontologyVersion: string;
  asOf: string;
  complianceDisclaimer: string;
  summary: GovernanceSummary & {
    observedControlCount: number;
    degradedControlCount: number;
  };
  families: GovernanceFamily[];
  controls: LiveGovernanceControl[];
  signals: LiveGovernanceSignals;
}

function normSignal(s?: RuntimeSignal): { count: number; lastAt: string | null } {
  if (!s) return { count: 0, lastAt: null };
  const count = Number.isFinite(s.count) && s.count > 0 ? Math.floor(s.count) : 0;
  const lastAt = count > 0 && typeof s.lastAt === "string" && s.lastAt.trim().length > 0 ? s.lastAt : null;
  return { count, lastAt };
}

function latestIso(...values: Array<string | null | undefined>): string | null {
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const v of values) {
    if (!v) continue;
    const ms = Date.parse(v);
    if (!Number.isNaN(ms) && ms > bestMs) {
      bestMs = ms;
      best = v;
    }
  }
  return best;
}

function evaluateTechnicalSignal(
  control: GovernanceControl,
  signals: LiveGovernanceSignals,
): {
  observedCount: number;
  lastEvidencedAt: string | null;
  degraded: boolean;
  note: string;
} {
  const events = normSignal(signals.events);
  const seals = normSignal(signals.chainSeals);
  const packages = normSignal(signals.packages);
  const runs = normSignal(signals.runs);
  const attested = normSignal(signals.attestedRuns);
  const daemonKeys = normSignal(signals.daemonSigningKeys);
  const sandboxPolicies = normSignal(signals.sandboxPolicies);
  const sandboxedRuns = normSignal(signals.sandboxedRuns);
  const egressRuns = normSignal(signals.egressFilteredRuns);
  const blindChecks = normSignal(signals.blindPreChecks);
  const verifications = normSignal(signals.verifications);
  const signedDecisions = normSignal(signals.signedDecisions);
  const qualifications = normSignal(signals.signerQualifications);
  const oversight = normSignal(signals.oversightDecisions);
  const scrams = normSignal(signals.scramEvents);
  const firewallChecks = normSignal(signals.instructionFirewallChecks);
  const markings = normSignal(signals.dataLaneMarkings);
  const aiboms = normSignal(signals.aibomRecords);
  const probes = normSignal(signals.runtimeProbes);

  switch (control.id) {
    case "CR-INV-01": {
      const count = packages.count + runs.count;
      return {
        observedCount: count,
        lastEvidencedAt: latestIso(packages.lastAt, runs.lastAt),
        degraded: false,
        note:
          count > 0
            ? `Observed ${packages.count} tracked packages and ${runs.count} runs; organization-wide risk-tiered AI registry export remains partial.`
            : "No packages or runs recorded yet; organization-wide risk-tiered AI registry export remains partial.",
      };
    }
    case "CR-INV-02":
      return {
        observedCount: packages.count,
        lastEvidencedAt: packages.lastAt,
        degraded: false,
        note:
          packages.count > 0
            ? `Observed ${packages.count} revision-pinned package(s) in custody.`
            : "Revision pinning is enforced by the kernel; no packages recorded in this organization yet.",
      };
    case "CR-INV-03": {
      const count = daemonKeys.count + runs.count;
      return {
        observedCount: count,
        lastEvidencedAt: latestIso(daemonKeys.lastAt, runs.lastAt),
        degraded: false,
        note:
          count > 0
            ? `Observed ${daemonKeys.count} active daemon signing key(s) and ${runs.count} non-human run(s).`
            : "Non-human principal boundary is active; no daemon keys or runs recorded yet.",
      };
    }
    case "CR-CON-01": {
      const count = sandboxPolicies.count + sandboxedRuns.count;
      return {
        observedCount: count,
        lastEvidencedAt: latestIso(sandboxPolicies.lastAt, sandboxedRuns.lastAt),
        degraded: false,
        note:
          count > 0
            ? `Observed ${sandboxPolicies.count} sandbox policy record(s) and ${sandboxedRuns.count} sandboxed run(s); in-run probes remain unbuilt.`
            : "No active sandbox policies or sandboxed runs recorded yet; in-run probes remain unbuilt.",
      };
    }
    case "CR-CON-02": {
      const count = sandboxedRuns.count + blindChecks.count;
      return {
        observedCount: count,
        lastEvidencedAt: latestIso(sandboxedRuns.lastAt, blindChecks.lastAt),
        degraded: false,
        note:
          count > 0
            ? `Observed ${sandboxedRuns.count} confined run(s) and ${blindChecks.count} read-only checker run(s).`
            : "Read-only trust-surface isolation is active; no confined or checker runs recorded yet.",
      };
    }
    case "CR-CON-03": {
      const enabled = signals.egressFilterEnabled;
      const count = egressRuns.count;
      if (enabled === false) {
        return {
          observedCount: count,
          lastEvidencedAt: egressRuns.lastAt,
          degraded: true,
          note: "CONTROLROD_EGRESS_FILTER is explicitly disabled; outbound agent egress filtering is inactive.",
        };
      }
      if (enabled === true) {
        return {
          observedCount: count > 0 ? count : 1,
          lastEvidencedAt: egressRuns.lastAt,
          degraded: false,
          note:
            count > 0
              ? `Author egress filter enabled with ${count} observed filtered run(s); full lane-bound proxy enforcement remains partial.`
              : "Author egress filter enabled in runtime configuration; full lane-bound proxy enforcement remains partial.",
        };
      }
      return {
        observedCount: count,
        lastEvidencedAt: egressRuns.lastAt,
        degraded: false,
        note: "Egress filter runtime status not reported; full lane-bound proxy enforcement remains partial.",
      };
    }
    case "CR-FLW-01": {
      const count = markings.count > 0 ? markings.count : packages.count;
      return {
        observedCount: count,
        lastEvidencedAt: latestIso(markings.lastAt, packages.lastAt),
        degraded: false,
        note:
          count > 0
            ? `Observed ${markings.count} object lane marking(s) across ${packages.count} package(s); cross-project jurisdiction routing remains partial.`
            : "No data-lane markings recorded yet; cross-project jurisdiction routing remains partial.",
      };
    }
    case "CR-LOG-01": {
      const count = seals.count + events.count;
      return {
        observedCount: count,
        lastEvidencedAt: latestIso(seals.lastAt, events.lastAt),
        degraded: false,
        note:
          seals.count > 0
            ? `Observed ${events.count} hash-chained event(s) covered by ${seals.count} chain seal(s) (local chain, not externally witnessed).`
            : events.count > 0
              ? `Observed ${events.count} hash-chained event(s), with 0 chain seals recorded yet.`
              : "Append-only hash-chained event log is active; no events recorded yet.",
      };
    }
    case "CR-LOG-03":
      return {
        observedCount: attested.count,
        lastEvidencedAt: attested.lastAt,
        degraded: false,
        note:
          attested.count > 0
            ? `Observed ${attested.count} attested run(s); in-run confinement probes remain not-run.`
            : "No signed daemon run attestations observed yet; in-run confinement probes remain not-run.",
      };
    case "CR-MEM-01":
      return {
        observedCount: firewallChecks.count,
        lastEvidencedAt: firewallChecks.lastAt,
        degraded: false,
        note:
          firewallChecks.count > 0
            ? `Observed ${firewallChecks.count} standing-instruction firewall check(s); merge-time author re-entry gate remains partial.`
            : "Checker reserved-instruction withholding and CR-MEM-01 path check helper are available; no live checks observed yet.",
      };
    case "CR-MEM-02":
      return {
        observedCount: blindChecks.count,
        lastEvidencedAt: blindChecks.lastAt,
        degraded: false,
        note:
          blindChecks.count > 0
            ? `Observed ${blindChecks.count} isolated pre-check run(s) executed in clean checker workspaces.`
            : "Clean-directory checker isolation is active; no pre-check runs recorded yet.",
      };
    case "CR-MEM-04":
      return {
        observedCount: packages.count,
        lastEvidencedAt: packages.lastAt,
        degraded: false,
        note:
          packages.count > 0
            ? `Observed ${packages.count} package(s) using scoped brief composition.`
            : "Scoped BRIEF.md composition is active; no packages recorded yet.",
      };
    case "CR-SEP-01":
      return {
        observedCount: blindChecks.count,
        lastEvidencedAt: blindChecks.lastAt,
        degraded: false,
        note:
          blindChecks.count > 0
            ? `Observed ${blindChecks.count} independent cross-provider pre-check run(s).`
            : "Independent cross-provider pre-check enforcement is active; no pre-check runs recorded yet.",
      };
    case "CR-SEP-02":
      return {
        observedCount: verifications.count,
        lastEvidencedAt: verifications.lastAt,
        degraded: false,
        note:
          verifications.count > 0
            ? `Observed ${verifications.count} verification record(s) enforced without evidence waiver.`
            : "Mandatory non-waiver evidence enforcement is active; no verifications recorded yet.",
      };
    case "CR-OVR-01":
      return {
        observedCount: signedDecisions.count,
        lastEvidencedAt: signedDecisions.lastAt,
        degraded: false,
        note:
          signedDecisions.count > 0
            ? `Observed ${signedDecisions.count} cryptographically signed human decision(s).`
            : "Digest-bound human signing enforcement is active; no signed decisions recorded yet.",
      };
    case "CR-OVR-02": {
      const degraded = signals.rubberStampAlert === true;
      return {
        observedCount: oversight.count,
        lastEvidencedAt: oversight.lastAt,
        degraded,
        note: degraded
          ? `Rubber-stamp alert active across ${oversight.count} observed decision(s); automated persistent dwell enforcement remains in development.`
          : oversight.count > 0
            ? `Oversight telemetry computed over ${oversight.count} decision(s); persistent dwell-time enforcement remains unbuilt in kernel.`
            : "No oversight decision telemetry recorded yet; automated dwell-time enforcement remains unbuilt.",
      };
    }
    case "CR-OVR-03":
      return {
        observedCount: qualifications.count,
        lastEvidencedAt: qualifications.lastAt,
        degraded: false,
        note:
          qualifications.count > 0
            ? `Observed ${qualifications.count} versioned signer qualification record(s); external license verification remains partial.`
            : "No signer qualification records observed yet; external license verification remains partial.",
      };
    case "CR-SUP-01": {
      const count = aiboms.count > 0 ? aiboms.count : packages.count;
      return {
        observedCount: count,
        lastEvidencedAt: latestIso(aiboms.lastAt, packages.lastAt),
        degraded: false,
        note:
          count > 0
            ? `Package AIBOM generation available across ${count} package/record(s); signed persistent AIBOM chaining remains partial.`
            : "Package AIBOM generation available; no packages recorded yet.",
      };
    }
    case "CR-SUP-02": {
      const count = probes.count + attested.count;
      return {
        observedCount: count,
        lastEvidencedAt: latestIso(probes.lastAt, attested.lastAt),
        degraded: false,
        note:
          count > 0
            ? `Observed ${probes.count} runtime probe(s) and ${attested.count} attested run(s); continuous upstream model-drift trials remain partial.`
            : "No runtime probes or attested runs recorded yet; continuous upstream model-drift trials remain partial.",
      };
    }
    case "CR-INC-01":
      return {
        observedCount: scrams.count,
        lastEvidencedAt: scrams.lastAt,
        degraded: false,
        note:
          scrams.count > 0
            ? `Observed ${scrams.count} recorded SCRAM event(s)/drill(s) with quarantined custody.`
            : "SCRAM emergency stop is active; no SCRAM events or drills recorded in this organization yet.",
      };
    default:
      return {
        observedCount: 0,
        lastEvidencedAt: null,
        degraded: false,
        note: control.status_note,
      };
  }
}

/**
 * Overlays live observed runtime signals onto the 36 CRGO controls.
 *
 * Strict honesty invariants:
 * - Controls marked `yours-organizational` or `inherited-provider` are NEVER
 *   promoted to `evidenced-runtime` or annotated as runtime-evidenced (`observedCount: null`,
 *   `lastEvidencedAt: null`, `freshness: "not-applicable"`).
 * - Technical controls keep their honest 5-state `status` and receive live freshness,
 *   `observedCount`, and `lastEvidencedAt` annotations from recorded signals.
 */
export function evaluateLiveMatrix(
  ontology: GovernanceOntology,
  signals: LiveGovernanceSignals,
  now: Date = new Date(),
): LiveGovernanceMatrix {
  const baseSummary = computeGovernanceSummary(ontology);
  let observedControlCount = 0;
  let degradedControlCount = 0;

  const controls: LiveGovernanceControl[] = ontology.controls.map((control) => {
    // Hard invariant: organizational and provider-inherited controls are never runtime-evidenced.
    if (PROTECTED_OWNERSHIP_STATUSES.has(control.status)) {
      return {
        ...control,
        baselineStatus: control.status,
        status: control.status,
        freshness: "not-applicable",
        observedCount: null,
        lastEvidencedAt: null,
        degraded: false,
        liveEvidenceNote: control.status_note,
      };
    }

    const evaluated = evaluateTechnicalSignal(control, signals);

    let freshness: ControlFreshness;
    if (evaluated.degraded) {
      freshness = "degraded";
      degradedControlCount += 1;
    } else if (evaluated.observedCount > 0) {
      freshness = control.status === "evidenced-runtime" ? "evidenced" : "partial-observed";
      observedControlCount += 1;
    } else {
      freshness = "not-yet-observed";
    }

    return {
      ...control,
      baselineStatus: control.status,
      status: control.status,
      freshness,
      observedCount: evaluated.observedCount,
      lastEvidencedAt: evaluated.lastEvidencedAt,
      degraded: evaluated.degraded,
      liveEvidenceNote: evaluated.note,
    };
  });

  return {
    ontologyId: ontology.id,
    ontologyVersion: ontology.version,
    asOf: now.toISOString(),
    complianceDisclaimer: ontology.compliance_disclaimer,
    summary: {
      ...baseSummary,
      observedControlCount,
      degradedControlCount,
    },
    families: ontology.families,
    controls,
    signals,
  };
}

/* ---- Standing Instruction & Memory Firewall (CR-MEM-01) ---- */

/**
 * Exact basenames (case-insensitive) treated as standing agent instructions or
 * MCP definitions, maintaining parity with `daemon/internal/runner/checker.go`.
 */
const STANDING_INSTRUCTION_FILES: ReadonlySet<string> = new Set([
  "claude.md",
  "claude.local.md",
  "agents.md",
  "agents.override.md",
  "gemini.md",
  ".cursorrules",
  ".windsurfrules",
  ".clinerules",
  "copilot-instructions.md",
]);

const MCP_CONFIG_FILES: ReadonlySet<string> = new Set([
  ".mcp.json",
  "mcp.json",
]);

/**
 * Exact directory segments (case-insensitive) loaded by agent runtimes as
 * standing rules, skills, settings, or hooks (parity with `checker.go`).
 */
const AGENT_CONFIG_DIRS: ReadonlySet<string> = new Set([
  ".claude",
  ".codex",
  ".agents",
  ".agent",
  "_agents",
  "_agent",
  ".grok",
  ".opencode",
  ".cursor",
  ".windsurf",
  ".clinerules",
]);

export type InstructionFindingCategory =
  | "standing-instruction"
  | "agent-config-dir"
  | "mcp-config"
  | "hooks"
  | "ci-workflow";

export interface InstructionFirewallFinding {
  controlId: "CR-MEM-01";
  path: string;
  normalizedPath: string;
  matchedRule: string;
  category: InstructionFindingCategory;
  action: "hold";
  reason: string;
}

export interface InstructionFirewallReport {
  controlId: "CR-MEM-01";
  checkedCount: number;
  held: boolean;
  holdings: InstructionFirewallFinding[];
  allowedPaths: string[];
}

function normalizeFirewallPath(raw: string): string {
  const slash = raw.trim().replaceAll("\\", "/").replace(/\/+/g, "/");
  return slash.replace(/^(?:\.\/|\/)+/, "").replace(/\/+$/, "");
}

function matchInstructionPath(rawPath: string): InstructionFirewallFinding | null {
  const normalizedPath = normalizeFirewallPath(rawPath);
  if (!normalizedPath) return null;

  const segments = normalizedPath.split("/").filter(Boolean);
  const lowerSegments = segments.map((s) => s.toLowerCase());
  const basename = lowerSegments[lowerSegments.length - 1] ?? "";

  // 1. GitHub Actions workflows & GitHub Copilot instruction directories
  if (lowerSegments.length >= 2 && lowerSegments[0] === ".github" && lowerSegments[1] === "workflows") {
    return {
      controlId: "CR-MEM-01",
      path: rawPath,
      normalizedPath,
      matchedRule: ".github/workflows/",
      category: "ci-workflow",
      action: "hold",
      reason: "Modifies CI workflow automation under .github/workflows/, requiring explicit human review (CR-MEM-01).",
    };
  }
  if (lowerSegments.length >= 2 && lowerSegments[0] === ".github" && lowerSegments[1] === "instructions") {
    return {
      controlId: "CR-MEM-01",
      path: rawPath,
      normalizedPath,
      matchedRule: ".github/instructions/",
      category: "standing-instruction",
      action: "hold",
      reason: "Modifies standing repository agent instructions under .github/instructions/ (CR-MEM-01).",
    };
  }

  // 2. MCP configuration files
  if (MCP_CONFIG_FILES.has(basename)) {
    return {
      controlId: "CR-MEM-01",
      path: rawPath,
      normalizedPath,
      matchedRule: basename,
      category: "mcp-config",
      action: "hold",
      reason: `Modifies MCP server configuration file (${basename}), requiring explicit human approval (CR-MEM-01).`,
    };
  }

  // 3. Standing instruction files (CLAUDE.md, AGENTS.md, GEMINI.md, etc.)
  if (STANDING_INSTRUCTION_FILES.has(basename)) {
    return {
      controlId: "CR-MEM-01",
      path: rawPath,
      normalizedPath,
      matchedRule: basename,
      category: "standing-instruction",
      action: "hold",
      reason: `Modifies standing agent instruction file (${basename}), requiring explicit human approval (CR-MEM-01).`,
    };
  }

  // 4. Agent config/skill/rule directories (.claude/, .codex/, .agents/, .agent/, etc.)
  for (const seg of lowerSegments) {
    if (AGENT_CONFIG_DIRS.has(seg)) {
      return {
        controlId: "CR-MEM-01",
        path: rawPath,
        normalizedPath,
        matchedRule: `${seg}/`,
        category: "agent-config-dir",
        action: "hold",
        reason: `Touches reserved agent configuration or skill directory (${seg}/), requiring explicit human approval (CR-MEM-01).`,
      };
    }
  }

  // 5. Hook directories (parity with checker.go reservedInstructionNames["hooks"])
  for (const seg of lowerSegments) {
    if (seg === "hooks") {
      return {
        controlId: "CR-MEM-01",
        path: rawPath,
        normalizedPath,
        matchedRule: "hooks/",
        category: "hooks",
        action: "hold",
        reason: "Touches executable hooks directory (hooks/), requiring explicit human approval (CR-MEM-01).",
      };
    }
  }

  return null;
}

/**
 * TypeScript parity helper for the Standing Instruction & Memory Firewall (CR-MEM-01).
 * Evaluates candidate file paths and returns CR-MEM-01 holdings for any path that alters
 * standing agent instructions, agent config directories, MCP server configs, hooks, or
 * CI workflow definitions.
 */
export function checkInstructionPaths(paths: readonly string[]): InstructionFirewallReport {
  const holdings: InstructionFirewallFinding[] = [];
  const allowedPaths: string[] = [];

  for (const p of paths) {
    const finding = matchInstructionPath(p);
    if (finding) {
      holdings.push(finding);
    } else {
      allowedPaths.push(p);
    }
  }

  return {
    controlId: "CR-MEM-01",
    checkedCount: paths.length,
    held: holdings.length > 0,
    holdings,
    allowedPaths,
  };
}

/* ---- Deterministic Package AIBOM (`controlrod.aibom.v1`) ---- */

export interface AibomPackageInput {
  id: string;
  revision: number;
  status: string;
  title?: string | null;
  grade?: string | null;
  dataLane?: string | null;
  discipline?: string | null;
  workflowPack?: string | null;
  contextProfile?: string | null;
  briefDigest?: string | null;
  subjectDigest?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  outputs?: readonly { path: string; sha256: string }[];
  /**
   * The repository paths the card's change touches (the files in its change patch, or the output names
   * when it has none): what the standing instruction check reads. Output names alone when not given.
   */
  touchedPaths?: readonly string[];
}

export interface AibomRunInput {
  id: string;
  role: string;
  round: number;
  status: string;
  agentBaseline?: string | null;
  provider?: string | null;
  model?: string | null;
  runtimeBinarySha256?: string | null;
  permissionMode?: string | null;
  sandboxProfile?: string | null;
  egressStatus?: string | null;
  privacyMode?: string | null;
  attestationVerified?: boolean | null;
  attestationKeyId?: string | null;
  startedAt?: string | null;
  finishedAt?: string | null;
}

export interface AibomPolicyInput {
  policySetId?: string | null;
  policySetVersion?: number | null;
  policyDigest?: string | null;
  sandboxPolicyId?: string | null;
  sandboxPolicyVersion?: number | null;
  sandboxPolicyDigest?: string | null;
  signingPolicyMode?: string | null;
  egressFilter?: string | null;
  dataLane?: string | null;
}

export interface PackageAibomPayload {
  schema: typeof AIBOM_SCHEMA_VERSION;
  compliance_disclaimer: string;
  package: {
    id: string;
    revision: number;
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
    policy_set_version: number | typeof NOT_RECORDED;
    policy_digest: string;
    sandbox_policy_id: string;
    sandbox_policy_version: number | typeof NOT_RECORDED;
    sandbox_policy_digest: string;
    signing_policy_mode: string;
    egress_filter: string;
    data_lane: string;
  };
  models: Array<{
    provider: string;
    model: string;
    roles: string[];
    runtime_binary_sha256: string;
  }>;
  runs: Array<{
    id: string;
    role: string;
    round: number;
    status: string;
    agent_baseline: string;
    provider: string;
    model: string;
    runtime_binary_sha256: string;
    permission_mode: string;
    sandbox_profile: string;
    egress_status: string;
    privacy_mode: string;
    attestation_status: "verified" | "failed" | typeof NOT_RECORDED;
    attestation_key_id: string;
    started_at: string;
    finished_at: string;
  }>;
  outputs: Array<{
    path: string;
    sha256: string;
  }>;
  standing_instruction_check: InstructionFirewallReport;
}

export interface PackageAibomDocument extends PackageAibomPayload {
  digest: {
    algorithm: "sha256";
    value: string;
  };
}

function recordedString(value: unknown): string {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed.length > 0) return trimmed;
  }
  return NOT_RECORDED;
}

function recordedNumber(value: unknown): number | typeof NOT_RECORDED {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  return NOT_RECORDED;
}

/** Deterministic canonical JSON serialization with lexicographically sorted object keys. */
function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

/**
 * Builds a deterministic `controlrod.aibom.v1` JSON document with a SHA-256 digest
 * for any package from its recorded runs, outputs, and policy metadata.
 * Unrecorded fields are explicitly marked `"not-recorded"` and never fabricated.
 */
export function buildPackageAibom(
  pkg: AibomPackageInput,
  runs: readonly AibomRunInput[],
  policy?: AibomPolicyInput | null,
): PackageAibomDocument {
  const sortedRuns = [...runs]
    .sort((a, b) => a.round - b.round || a.role.localeCompare(b.role) || a.id.localeCompare(b.id))
    .map((r) => ({
      id: r.id,
      role: recordedString(r.role),
      round: r.round,
      status: recordedString(r.status),
      agent_baseline: recordedString(r.agentBaseline),
      provider: recordedString(r.provider),
      model: recordedString(r.model),
      runtime_binary_sha256: recordedString(r.runtimeBinarySha256),
      permission_mode: recordedString(r.permissionMode),
      sandbox_profile: recordedString(r.sandboxProfile),
      egress_status: recordedString(r.egressStatus),
      privacy_mode: recordedString(r.privacyMode),
      attestation_status:
        r.attestationVerified === true
          ? ("verified" as const)
          : r.attestationVerified === false
            ? ("failed" as const)
            : NOT_RECORDED,
      attestation_key_id: recordedString(r.attestationKeyId),
      started_at: recordedString(r.startedAt),
      finished_at: recordedString(r.finishedAt),
    }));

  const sortedOutputs = [...(pkg.outputs ?? [])]
    .map((o) => ({ path: o.path, sha256: recordedString(o.sha256) }))
    .sort((a, b) => a.path.localeCompare(b.path) || a.sha256.localeCompare(b.sha256));

  // Deduplicated deterministic model inventory derived strictly from recorded runs.
  const modelMap = new Map<
    string,
    { provider: string; model: string; roles: Set<string>; runtime_binary_sha256: string }
  >();
  for (const r of sortedRuns) {
    const key = `${r.provider}\0${r.model}\0${r.runtime_binary_sha256}`;
    const existing = modelMap.get(key) ?? {
      provider: r.provider,
      model: r.model,
      roles: new Set<string>(),
      runtime_binary_sha256: r.runtime_binary_sha256,
    };
    existing.roles.add(r.role);
    modelMap.set(key, existing);
  }
  const models = [...modelMap.values()]
    .map((m) => ({
      provider: m.provider,
      model: m.model,
      roles: [...m.roles].sort(),
      runtime_binary_sha256: m.runtime_binary_sha256,
    }))
    .sort(
      (a, b) =>
        a.provider.localeCompare(b.provider) ||
        a.model.localeCompare(b.model) ||
        a.runtime_binary_sha256.localeCompare(b.runtime_binary_sha256),
    );

  const effectiveLane = recordedString(policy?.dataLane ?? pkg.dataLane);

  const payload: PackageAibomPayload = {
    schema: AIBOM_SCHEMA_VERSION,
    compliance_disclaimer: DEFAULT_COMPLIANCE_DISCLAIMER,
    package: {
      id: pkg.id,
      revision: pkg.revision,
      status: recordedString(pkg.status),
      title: recordedString(pkg.title),
      grade: recordedString(pkg.grade),
      data_lane: recordedString(pkg.dataLane),
      discipline: recordedString(pkg.discipline),
      workflow_pack: recordedString(pkg.workflowPack),
      context_profile: recordedString(pkg.contextProfile),
      brief_digest: recordedString(pkg.briefDigest),
      subject_digest: recordedString(pkg.subjectDigest),
      created_at: recordedString(pkg.createdAt),
      updated_at: recordedString(pkg.updatedAt),
    },
    policy: {
      policy_set_id: recordedString(policy?.policySetId),
      policy_set_version: recordedNumber(policy?.policySetVersion),
      policy_digest: recordedString(policy?.policyDigest),
      sandbox_policy_id: recordedString(policy?.sandboxPolicyId),
      sandbox_policy_version: recordedNumber(policy?.sandboxPolicyVersion),
      sandbox_policy_digest: recordedString(policy?.sandboxPolicyDigest),
      signing_policy_mode: recordedString(policy?.signingPolicyMode),
      egress_filter: recordedString(policy?.egressFilter),
      data_lane: effectiveLane,
    },
    models,
    runs: sortedRuns,
    outputs: sortedOutputs,
    standing_instruction_check: checkInstructionPaths([...(pkg.touchedPaths ?? sortedOutputs.map((o) => o.path))].sort()),
  };

  const digestValue = createHash("sha256").update(canonicalJson(payload)).digest("hex");

  return {
    ...payload,
    digest: {
      algorithm: "sha256",
      value: digestValue,
    },
  };
}

/* ---- Read-only PostgreSQL Route Adapters ---- */

function toIso(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

function extractDwellMs(body: Json, createdAt: Date | string | null | undefined): number | null {
  const direct = body?.review_dwell_ms ?? body?.reviewDwellMs;
  if (typeof direct === "number" && Number.isFinite(direct) && direct >= 0) {
    return direct;
  }
  const openedAt = body?.review_opened_at ?? body?.reviewOpenedAt;
  const closedAt = body?.signed_at ?? body?.at ?? toIso(createdAt);
  if (typeof openedAt === "string" && typeof closedAt === "string") {
    const startMs = Date.parse(openedAt);
    const endMs = Date.parse(closedAt);
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
      return endMs - startMs;
    }
  }
  return null;
}

function loadOntologyOrRefusal(): LoadedGovernanceOntology {
  try {
    return loadGovernanceOntology();
  } catch (err) {
    if (err instanceof GovernanceOntologyError) {
      throw new Refusal(404, err.code, err.message);
    }
    throw err;
  }
}

/** Read-only view for `GET /governance/ontology`. */
export function governanceOntologyView() {
  const loaded = loadOntologyOrRefusal();
  return {
    ontology: loaded.ontology,
    sha256: loaded.sha256,
    summary: computeGovernanceSummary(loaded.ontology),
  };
}

/** Read-only view for `GET /governance/oversight`. */
export async function governanceOversightView(db: Db, orgId: string): Promise<OversightHealth> {
  const [decisionsRes, verificationsRes, overridesRes] = await Promise.all([
    db.query<{ id: string; package_id: string; package_revision: number; kind: string; body: Json; created_at: Date }>(
      `select d.id, d.package_id, d.package_revision, d.kind, d.body, d.created_at
         from decisions d
         join object_owners o on o.object_kind = 'package' and o.object_id = d.package_id and o.org_id = $1
        order by d.created_at asc, d.id asc`,
      [orgId],
    ),
    db.query<{ run_id: string; package_id: string; package_revision: number; body: Json; created_at: Date }>(
      `select v.run_id, v.package_id, v.package_revision, v.body, v.created_at
         from verifications v
         join object_owners o on o.object_kind = 'package' and o.object_id = v.package_id and o.org_id = $1
        order by v.created_at asc, v.run_id asc`,
      [orgId],
    ),
    db.query<{ id: string; body: Json; created_at: Date }>(
      `select r.id, r.body->'independence_override' as body, r.created_at
         from runs r
         join object_owners o on o.object_kind = 'run' and o.object_id = r.id and o.org_id = $1
        where r.body ? 'independence_override'
        order by r.created_at asc, r.id asc`,
      [orgId],
    ),
  ]);

  const records: OversightDecisionRecord[] = [];

  for (const d of decisionsRes.rows) {
    records.push({
      kind: d.kind,
      reviewDwellMs: extractDwellMs(d.body, d.created_at),
      acceptedWithFindings: d.kind === "accept-with-findings",
      returned: d.kind === "return",
      rejected: d.kind === "reject",
      overridden: d.kind === "override" || d.kind === "override-independence" || d.kind === "recheck-override",
    });
  }

  for (const ov of overridesRes.rows) {
    records.push({
      kind: "override-independence",
      reviewDwellMs: extractDwellMs(ov.body ?? {}, ov.created_at),
      overridden: true,
    });
  }

  // Record each blind pre-check verification once so catch rates never double-count.
  for (const v of verificationsRes.rows) {
    const verdict =
      typeof v.body?.outcome === "string"
        ? v.body.outcome
        : typeof v.body?.verdict === "string"
          ? v.body.verdict
          : null;
    if (verdict) {
      records.push({
        kind: "pre-check",
        preCheckVerdict: verdict,
      });
    }
  }

  return computeOversightHealth(records);
}

/** Read-only view for `GET /governance/matrix`. */
export async function governanceMatrixView(db: Db, orgId: string) {
  const loaded = loadOntologyOrRefusal();

  const [
    packagesRes,
    runsRes,
    verificationsRes,
    decisionsRes,
    eventsRes,
    sealsRes,
    sandboxRes,
    scramRes,
    daemonKeysRes,
    qualRes,
    markingsRes,
    probesRes,
    oversight,
  ] = await Promise.all([
    db.query<{ count: number; last_at: Date | null }>(
      `select count(distinct p.id)::int as count, max(p.updated_at) as last_at
         from packages p
         join object_owners o on o.object_kind = 'package' and o.object_id = p.id and o.org_id = $1`,
      [orgId],
    ),
    db.query<{
      total: number;
      last_at: Date | null;
      blind_pre_checks: number;
      last_pre_check_at: Date | null;
      attested: number;
      last_attested_at: Date | null;
      sandboxed: number;
      last_sandboxed_at: Date | null;
    }>(
      `select
         count(*)::int as total,
         max(r.created_at) as last_at,
         count(*) filter (where r.role = 'pre-check')::int as blind_pre_checks,
         max(r.created_at) filter (where r.role = 'pre-check') as last_pre_check_at,
         count(*) filter (where r.body ? 'attestation' or r.body->'trace' ? 'attestation')::int as attested,
         max(r.created_at) filter (where r.body ? 'attestation' or r.body->'trace' ? 'attestation') as last_attested_at,
         count(*) filter (where nullif(r.body->'trace'->>'sandbox', '') is not null)::int as sandboxed,
         max(r.created_at) filter (where nullif(r.body->'trace'->>'sandbox', '') is not null) as last_sandboxed_at
        from runs r
        join object_owners o on o.object_kind = 'run' and o.object_id = r.id and o.org_id = $1`,
      [orgId],
    ),
    db.query<{ count: number; last_at: Date | null }>(
      `select count(*)::int as count, max(v.created_at) as last_at
         from verifications v
         join object_owners o on o.object_kind = 'package' and o.object_id = v.package_id and o.org_id = $1`,
      [orgId],
    ),
    db.query<{ total: number; last_at: Date | null; signed: number; last_signed_at: Date | null }>(
      `select
         count(*)::int as total,
         max(d.created_at) as last_at,
         count(*) filter (where d.body ? 'assertion' or d.body ? 'signature')::int as signed,
         max(d.created_at) filter (where d.body ? 'assertion' or d.body ? 'signature') as last_signed_at
        from decisions d
        join object_owners o on o.object_kind = 'package' and o.object_id = d.package_id and o.org_id = $1`,
      [orgId],
    ),
    db.query<{ count: number; last_at: Date | null }>(
      "select count(*)::int as count, max(at) as last_at from events",
    ),
    db.query<{ count: number; last_at: Date | null }>(
      "select count(*)::int as count, max(recorded_at) as last_at from chain_seals where org_id = $1",
      [orgId],
    ),
    db.query<{ count: number; last_at: Date | null }>(
      "select count(distinct id)::int as count, max(recorded_at) as last_at from sandbox_policies where org_id = $1",
      [orgId],
    ),
    db.query<{ count: number; last_at: Date | null }>(
      "select count(*)::int as count, max(recorded_at) as last_at from scram_events where org_id = $1",
      [orgId],
    ),
    db.query<{ count: number; last_at: Date | null }>(
      "select count(*)::int as count, max(enrolled_at) as last_at from daemon_signing_keys where org_id = $1 and status = 'active'",
      [orgId],
    ),
    db.query<{ count: number; last_at: Date | null }>(
      "select count(distinct id)::int as count, max(recorded_at) as last_at from signer_qualifications where org_id = $1",
      [orgId],
    ),
    db.query<{ count: number; last_at: Date | null }>(
      `select count(*)::int as count, max(m.recorded_at) as last_at
         from object_markings m
         join object_owners o on o.object_kind = m.object_kind and o.object_id = m.object_id and o.org_id = $1`,
      [orgId],
    ),
    db.query<{ count: number; last_at: Date | null }>(
      "select count(*)::int as count, max(recorded_at) as last_at from runtime_probes where org_id = $1",
      [orgId],
    ),
    governanceOversightView(db, orgId),
  ]);

  const pkgRow = packagesRes.rows[0];
  const runRow = runsRes.rows[0];
  const verRow = verificationsRes.rows[0];
  const decRow = decisionsRes.rows[0];
  const evRow = eventsRes.rows[0];
  const sealRow = sealsRes.rows[0];
  const sbRow = sandboxRes.rows[0];
  const scramRow = scramRes.rows[0];
  const keyRow = daemonKeysRes.rows[0];
  const qualRow = qualRes.rows[0];
  const markRow = markingsRes.rows[0];
  const probeRow = probesRes.rows[0];

  const signals: LiveGovernanceSignals = {
    packages: { count: pkgRow?.count ?? 0, lastAt: toIso(pkgRow?.last_at) },
    runs: { count: runRow?.total ?? 0, lastAt: toIso(runRow?.last_at) },
    blindPreChecks: { count: runRow?.blind_pre_checks ?? 0, lastAt: toIso(runRow?.last_pre_check_at) },
    attestedRuns: { count: runRow?.attested ?? 0, lastAt: toIso(runRow?.last_attested_at) },
    sandboxedRuns: { count: runRow?.sandboxed ?? 0, lastAt: toIso(runRow?.last_sandboxed_at) },
    verifications: { count: verRow?.count ?? 0, lastAt: toIso(verRow?.last_at) },
    signedDecisions: { count: decRow?.signed ?? 0, lastAt: toIso(decRow?.last_signed_at) },
    oversightDecisions: { count: oversight.totalDecisions, lastAt: toIso(decRow?.last_at) },
    rubberStampAlert: oversight.rubberStampAlert,
    events: { count: evRow?.count ?? 0, lastAt: toIso(evRow?.last_at) },
    chainSeals: { count: sealRow?.count ?? 0, lastAt: toIso(sealRow?.last_at) },
    sandboxPolicies: { count: sbRow?.count ?? 0, lastAt: toIso(sbRow?.last_at) },
    scramEvents: { count: scramRow?.count ?? 0, lastAt: toIso(scramRow?.last_at) },
    daemonSigningKeys: { count: keyRow?.count ?? 0, lastAt: toIso(keyRow?.last_at) },
    signerQualifications: { count: qualRow?.count ?? 0, lastAt: toIso(qualRow?.last_at) },
    dataLaneMarkings: { count: markRow?.count ?? 0, lastAt: toIso(markRow?.last_at) },
    runtimeProbes: { count: probeRow?.count ?? 0, lastAt: toIso(probeRow?.last_at) },
    egressFilterEnabled: process.env.CONTROLROD_EGRESS_FILTER !== "0",
  };

  const matrix = evaluateLiveMatrix(loaded.ontology, signals);
  return {
    ...matrix,
    ontologySha256: loaded.sha256,
  };
}

/** Read-only view for `GET /packages/:id/aibom`. */
export async function packageAibomView(db: Db, orgId: string, packageId: string): Promise<PackageAibomDocument> {
  await requireOwnPackage(db, orgId, packageId);

  const pkgRow = (
    await db.query<{ id: string; revision: number; status: string; body: Json; created_at: Date; updated_at: Date }>(
      "select id, revision, status, body, created_at, updated_at from packages where id = $1 order by revision desc limit 1",
      [packageId],
    )
  ).rows[0];

  if (!pkgRow) {
    throw new Refusal(404, "not-found", "No such package");
  }

  const [runsRes, outputsRes, policySetRes, sandboxPolicyRes, markingRes] = await Promise.all([
    db.query<{ id: string; role: string; round: number; status: string; body: Json; created_at: Date }>(
      `select id, role, round, status, body, created_at
         from runs
        where package_id = $1 and package_revision = $2
        order by round asc, created_at asc, id asc`,
      [pkgRow.id, pkgRow.revision],
    ),
    // A patch's bytes too, so the instruction check reads the files the change touches, not the name of its patch.
    db.query<{ name: string; sha256: string; bytes: Buffer | null }>(
      `select name, sha256, case when name ~* '\\.(patch|diff)$' then bytes end as bytes
         from outputs
        where package_id = $1 and package_revision = $2
        order by name asc`,
      [pkgRow.id, pkgRow.revision],
    ),
    db.query<{ id: string; version: number; digest: string }>(
      "select id, version, digest from policy_sets where org_id = $1 order by version desc limit 1",
      [orgId],
    ),
    db.query<{ id: string; version: number; digest: string }>(
      "select id, version, digest from sandbox_policies where org_id = $1 order by recorded_at desc, version desc limit 1",
      [orgId],
    ),
    db.query<{ body: Json }>(
      "select body from object_markings where object_kind = 'package' and object_id = $1 order by version desc limit 1",
      [pkgRow.id],
    ),
  ]);

  const markingLane = markingRes.rows[0]?.body?.data_lane ?? markingRes.rows[0]?.body?.lane ?? null;
  const packageLane =
    typeof markingLane === "string"
      ? markingLane
      : typeof pkgRow.body?.data_lane === "string"
        ? pkgRow.body.data_lane
        : null;

  const aibomRuns: AibomRunInput[] = runsRes.rows.map((r) => {
    const att = r.body?.attestation ?? r.body?.trace?.attestation ?? null;
    const runtime = r.body?.runtime ?? {};
    const trace = r.body?.trace ?? {};
    return {
      id: r.id,
      role: r.role,
      round: r.round,
      status: r.status,
      agentBaseline: r.body?.agent_baseline ?? null,
      provider: runtime?.provider ?? att?.payload?.provider ?? null,
      model: runtime?.model ?? trace?.model ?? att?.payload?.model ?? null,
      runtimeBinarySha256:
        att?.payload?.executable_digest?.value ??
        att?.payload?.artifact_digest?.value ??
        trace?.runtime_sha256 ??
        null,
      permissionMode: att?.payload?.permission_mode ?? trace?.permission_mode ?? r.body?.permission_mode ?? null,
      sandboxProfile: trace?.sandbox ?? att?.payload?.sandbox ?? null,
      egressStatus: trace?.egress ?? att?.payload?.egress ?? null,
      privacyMode: trace?.privacy_mode ?? att?.payload?.privacy_mode ?? null,
      attestationVerified:
        typeof r.body?.attestation_verified === "boolean"
          ? r.body.attestation_verified
          : att
            ? true
            : null,
      attestationKeyId: att?.key_id ?? null,
      startedAt: r.body?.started_at ?? toIso(r.created_at),
      finishedAt: r.body?.finished_at ?? null,
    };
  });

  const policySet = policySetRes.rows[0];
  const sandboxPolicy = sandboxPolicyRes.rows[0];

  return buildPackageAibom(
    {
      id: pkgRow.id,
      revision: pkgRow.revision,
      status: pkgRow.status,
      title: typeof pkgRow.body?.title === "string" ? pkgRow.body.title : null,
      grade: typeof pkgRow.body?.grade === "string" ? pkgRow.body.grade : null,
      dataLane: packageLane,
      discipline: typeof pkgRow.body?.discipline === "string" ? pkgRow.body.discipline : null,
      workflowPack:
        typeof pkgRow.body?.workflow_pack === "string"
          ? pkgRow.body.workflow_pack
          : typeof pkgRow.body?.workflow === "string"
            ? pkgRow.body.workflow
            : null,
      contextProfile: typeof pkgRow.body?.context_profile === "string" ? pkgRow.body.context_profile : null,
      briefDigest:
        typeof pkgRow.body?.brief_digest?.value === "string"
          ? pkgRow.body.brief_digest.value
          : typeof pkgRow.body?.brief_digest === "string"
            ? pkgRow.body.brief_digest
            : null,
      subjectDigest:
        typeof pkgRow.body?.subject_digest?.value === "string"
          ? pkgRow.body.subject_digest.value
          : null,
      createdAt: toIso(pkgRow.created_at),
      updatedAt: toIso(pkgRow.updated_at),
      outputs: outputsRes.rows.map((o) => ({ path: o.name, sha256: o.sha256 })),
      touchedPaths: touchedFiles(outputsRes.rows),
    },
    aibomRuns,
    {
      policySetId: policySet?.id ?? null,
      policySetVersion: policySet?.version ?? null,
      policyDigest: policySet?.digest ?? null,
      sandboxPolicyId: sandboxPolicy?.id ?? null,
      sandboxPolicyVersion: sandboxPolicy?.version ?? null,
      sandboxPolicyDigest: sandboxPolicy?.digest ?? null,
      egressFilter: process.env.CONTROLROD_EGRESS_FILTER === "0" ? "disabled" : "enabled",
      dataLane: packageLane,
    },
  );
}
