// The acceptance receipt model: built only from what the existing package API already returns.
// A line the API does not carry is null here and shows as "Not recorded" on the page.
import type { Decision, PackageProof, PackageView } from "../../api/types.js";
import { type EgressRead, receiptEgressLines } from "../egress.js";

/** Thrown when a receipt is asked for a package that was not accepted. */
export class ReceiptRefused extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = "ReceiptRefused";
  }
}

export interface ReceiptRuntime {
  kind: string;
  provider: string;
  model: string;
}

export interface ReceiptModel {
  title: string;
  packageId: string;
  project: string;
  revision: number;
  request: { objective: string; deliverables: string[]; exclusions: string[] };
  criteria: string[];
  acceptance: {
    kind: "accept" | "accept-with-findings";
    signerId: string;
    decidedAt: string;
    reason: string | null;
    /** Set when the step went through under the owner's signing policy instead of a passkey of its own. */
    underPolicy: { id: string; version: number; signedBy: string; signedAt: string } | null;
  };
  author: {
    /** The Control Rod author run for this revision; null when none is recorded. */
    run: { runId: string; runtime: ReceiptRuntime; reportedModel: string | null; sandbox: string | null; round: number } | null;
    /** Slot for work authored outside Control Rod. Not available yet, so always null. */
    authoredOutside: { description: string } | null;
  };
  checker: {
    method: string;
    verifier: string;
    outcome: "pass" | "fail" | "inconclusive";
    runtime: ReceiptRuntime | null;
    independence: "independent" | "shared" | null;
    ownerOverride: boolean;
  } | null;
  findings: { severity: string; text: string; resolution: string | null }[];
  attestation: {
    authorRun: boolean | null;
    authorReason: string | null;
    checker: boolean | null;
  };
  /** What the runs' egress records say; null when the receipt was made without reading them. */
  egress: { lines: string[] } | null;
  digests: {
    subject: string;
    decisionSubject: string;
    outputs: { path: string; digest: string }[];
    preCheckOutput: string | null;
  };
  limits: string[];
  verification: { offline: boolean; note: string };
}

export interface ReceiptInput {
  view: PackageView;
  /** The package's downloaded inclusion proof, when the page has it. */
  proof?: PackageProof | null;
  /** What was read of each run's egress record, by run id, when the page has read them. */
  egress?: ReadonlyMap<string, EgressRead>;
}

export const LIMITS: readonly string[] = [
  "This receipt is not a quality assurance record by itself. A customer's QA program decides whether Control Rod's records serve as quality records, and under what controls.",
  "It is not issued for construction. A licensed person issues it for construction through the customer's document control.",
  "It is not a certification and makes no claim of compliance with any standard.",
  "It shows what Control Rod's own records say. The record chain is local and not witnessed by anyone else.",
];

const VERIFY_OFFLINE =
  "To verify offline, run controlrod verify with the downloaded proof for this package. The owner can show you how, including how to confirm the signing key from a source other than the file. Verification checks the record chain and the seal's signature. It does not judge the quality of the work.";
const NOT_VERIFIABLE =
  "This receipt was made without the package's inclusion proof, so it cannot be checked on its own. Ask the owner for this package's proof bundle; controlrod verify checks it offline.";

/** Plain code-unit order, so the same input sorts the same way in every browser and locale. */
export const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const digestText = (d: { algorithm: string; value: string }): string => `${d.algorithm}:${d.value}`;

/** Decision time as a number; a time that does not parse sorts before every real one. */
const decidedMs = (d: Decision): number => {
  const t = Date.parse(d.decided_at);
  return Number.isNaN(t) ? Number.NEGATIVE_INFINITY : t;
};

/** The decision that governs this revision: the latest one recorded for it. Equal times go to the higher decision id, so the order they arrive in never matters. */
function governingDecision(decisions: readonly Decision[], revision: number): Decision | null {
  let best: Decision | null = null;
  for (const d of decisions) {
    if (d.package_revision !== revision) continue;
    if (best === null) {
      best = d;
      continue;
    }
    const a = decidedMs(d);
    const b = decidedMs(best);
    if (a > b || (a === b && d.id > best.id)) best = d;
  }
  return best;
}

export function buildReceiptModel(input: ReceiptInput): ReceiptModel {
  const { view } = input;
  const pkg = view.package;
  if (pkg.status !== "accepted") {
    throw new ReceiptRefused(`This package is ${pkg.status.replace("-", " ")}, not accepted. A receipt is only made for accepted work.`);
  }
  const decision = governingDecision(view.decisions, pkg.revision);
  if (decision === null) {
    throw new ReceiptRefused(`No decision is recorded for revision ${pkg.revision}, so there is nothing to receipt.`);
  }
  if (decision.kind !== "accept" && decision.kind !== "accept-with-findings") {
    throw new ReceiptRefused(
      `The latest decision on revision ${pkg.revision} is "${decision.kind}", not an acceptance. A receipt is only made for accepted work.`,
    );
  }
  if (decision.actor.kind !== "human") {
    throw new ReceiptRefused("The acceptance on this revision was not made by a person, so no receipt is made.");
  }

  const authorRuns = view.runs
    .filter((r) => r.role === "author" && r.package_revision === pkg.revision && r.status === "succeeded")
    .sort((a, b) => byCodeUnit(a.queued_at, b.queued_at) || byCodeUnit(a.id, b.id));
  const run = authorRuns.length > 0 ? authorRuns[authorRuns.length - 1]! : null;

  // Only a check made on the accepted revision counts, the same gate the decision and author run get.
  const pc = view.pre_check && view.pre_check.package_revision === pkg.revision ? view.pre_check : null;
  const checkFromOtherRevision = view.pre_check != null && pc === null;
  const proofAvailable = input.proof !== undefined && input.proof !== null;
  const policy = decision.signing_policy;

  return {
    title: pkg.title,
    packageId: pkg.id,
    project: pkg.project,
    revision: pkg.revision,
    request: {
      objective: pkg.objective,
      deliverables: pkg.deliverables.map((d) => `${d.id}: ${d.type}${d.format && d.format.length > 0 ? ` (${d.format.join(", ")})` : ""}`),
      exclusions: [...(pkg.exclusions ?? [])],
    },
    criteria: [...pkg.acceptance_criteria],
    acceptance: {
      kind: decision.kind,
      signerId: decision.actor.id,
      decidedAt: decision.decided_at,
      reason: decision.reason ?? null,
      underPolicy: policy ? { id: policy.id, version: policy.version, signedBy: policy.signed_by, signedAt: policy.signed_at } : null,
    },
    author: {
      run: run
        ? {
            runId: run.id,
            runtime: { kind: run.runtime.kind, provider: run.runtime.provider, model: run.runtime.model },
            reportedModel: run.trace?.reported_model ?? null,
            sandbox: run.trace?.sandbox ?? null,
            round: run.round,
          }
        : null,
      authoredOutside: null,
    },
    checker: pc
      ? {
          method: pc.method,
          verifier: pc.verifier,
          outcome: pc.outcome,
          runtime: pc.independence ? { ...pc.independence.checker_runtime } : null,
          independence: pc.independence?.runtime ?? null,
          ownerOverride: pc.independence?.owner_override !== undefined,
        }
      : null,
    findings: (pc?.findings ?? []).map((f) => ({ severity: f.severity, text: f.text, resolution: f.resolution ?? null })),
    attestation: {
      authorRun: run ? (run.attestation_verified ?? null) : null,
      authorReason: run?.attestation_reason ?? null,
      checker: pc ? (pc.attestation_verified ?? null) : null,
    },
    egress: input.egress
      ? { lines: [...receiptEgressLines(view.runs, input.egress), `This covers the runs on revision ${pkg.revision} only.`] }
      : null,
    digests: {
      subject: digestText(view.subject_digest),
      decisionSubject: digestText(decision.subject_digest),
      outputs: view.outputs.map((o) => ({ path: o.path, digest: digestText(o.digest) })).sort((a, b) => byCodeUnit(a.path, b.path)),
      preCheckOutput: pc ? `${pc.output.path} ${digestText(pc.output.digest)}` : null,
    },
    limits: checkFromOtherRevision ? [...LIMITS, `No check on revision ${pkg.revision} was found, so none is shown. The check on record is for another revision.`] : [...LIMITS],
    verification: proofAvailable ? { offline: true, note: VERIFY_OFFLINE } : { offline: false, note: NOT_VERIFIABLE },
  };
}
