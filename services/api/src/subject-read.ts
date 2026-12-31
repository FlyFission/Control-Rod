import type { Db, Tx } from "./db/index.js";
import type { PackageRow, Json } from "./work-types.js";
import { digest } from "./kernel.js";
import { Refusal } from "./refusal.js";
import { authorOutputIntegrity } from "./preparation/artifacts.js";
import { governingDecisive, governingVerification } from "./checker-attempts.js";
import { rawSha256 } from "./preparation/raw-digest.js";
import { preparationReadiness, preparationSubjects } from "./preparation/readiness.js";
import type {
  PreparationSnapshot,
  RequirementsConfirmation,
  PreparationReleaseManifest,
  WorkPackage,
  CriterionResultSet,
  VerificationRecord,
} from "./preparation/types.js";

export async function preparationForSubject(q: Db | Tx, pkg: PackageRow) {
  const row = (
    await q.query<{ body: PreparationSnapshot; content_digest: string }>(
      "select s.body,s.content_digest from preparation_heads h join preparation_snapshots s on s.preparation_id=h.preparation_id and s.revision=h.revision where h.package_id=$1",
      [pkg.id],
    )
  ).rows[0];
  if (!row) return null;
  const snapshot = row.body,
    subjects = preparationSubjects(snapshot);
  if (subjects.content_digest.value !== row.content_digest)
    throw new Refusal(409, "preparation-corrupt", "Stored preparation does not match its recorded digest");
  const confirmation = (
    await q.query<{ body: RequirementsConfirmation }>(
      "select body from preparation_confirmations where package_id=$1 and package_revision=$2 and requirements_digest=$3 order by decided_at desc,id desc limit 1",
      [pkg.id, pkg.revision, subjects.requirements_digest.value],
    )
  ).rows[0]?.body;
  const blockers = preparationReadiness(
    snapshot,
    { ...pkg.body, status: pkg.status } as WorkPackage,
    Boolean(confirmation),
  );
  const basis_refs = [...snapshot.basis].sort((a, b) => {
    const x = `${a.kind}\0${a.reference}\0${a.revision}`,
      y = `${b.kind}\0${b.reference}\0${b.revision}`;
    return x < y ? -1 : x > y ? 1 : 0;
  });
  const manifest: PreparationReleaseManifest | null = confirmation
    ? {
        package_id: pkg.id,
        package_revision: pkg.revision,
        preparation_id: snapshot.id,
        preparation_revision: snapshot.revision,
        preparation_digest: subjects.content_digest,
        package_digest: { algorithm: "sha256", value: digest(pkg.body) },
        ...(pkg.capture_id ? { origin_capture_id: pkg.capture_id } : {}),
        requirements_confirmation_id: confirmation.id,
        requirements_digest: subjects.requirements_digest,
        basis_refs,
        feature_version: "0.1.0",
      }
    : null;
  return {
    snapshot,
    subjects,
    confirmation,
    manifest,
    blockers,
    subject: manifest ?? {
      preparation_id: snapshot.id,
      preparation_revision: snapshot.revision,
      preparation_digest: subjects.content_digest,
      requirements_digest: subjects.requirements_digest,
      requirements_confirmation_id: null,
      basis_refs,
      feature_version: "0.1.0",
    },
  };
}

export async function currentCriterionResults(
  q: Db | Tx,
  pkg: PackageRow,
  verification: VerificationRecord | null,
  lockEvidence = false,
) {
  if (!verification) return null;
  // The results that belong to this verification, not the newest check of the round. A later
  // inconclusive recheck keeps its own results and must not be compared with an older pass or fail.
  const row = (
    await q.query<{ run_id: string; digest: string; body: CriterionResultSet }>(
      "select r.run_id,r.digest,r.body from preparation_criterion_results r where r.package_id=$1 and r.package_revision=$2 and r.verification_digest=$3 order by r.run_id limit 1" +
        (lockEvidence ? " for share of r" : ""),
      [pkg.id, pkg.revision, digest(verification)],
    )
  ).rows[0];
  if (!row) return null;
  if (digest(row.body) !== row.digest || row.body.verification_record_digest.value !== digest(verification))
    throw new Refusal(409, "criterion-results-corrupt", "Results no longer match their recorded verification");
  const refs = [...new Set(row.body.results.flatMap((r) => r.check_results.flatMap((c) => c.evidence_refs)))];
  const outputs = (
    await q.query<{ name: string; bytes: Buffer; sha256: string }>(
      "select name,bytes,sha256 from outputs where run_id=$1 and name=any($2::text[])" +
        (lockEvidence ? " for share" : ""),
      [row.run_id, refs.map((r) => (r.startsWith("checker:") ? r.slice(8) : ""))],
    )
  ).rows;
  const evidence_subject = refs.map((ref) => {
    const output = outputs.find((o) => ref === `checker:${o.name}`);
    return { ref, actual_sha256: output ? rawSha256(output.bytes) : null };
  });
  const evidence_valid = evidence_subject.every((item) => {
    const output = outputs.find((o) => item.ref === `checker:${o.name}`);
    const anchor = verification.evidence.find((e) => e.artifact?.path === item.ref)?.artifact?.digest;
    return Boolean(
      output &&
        anchor?.algorithm === "sha256" &&
        item.actual_sha256 === output.sha256 &&
        item.actual_sha256 === anchor.value,
    );
  });
  if (lockEvidence && !evidence_valid)
    throw new Refusal(
      409,
      "criterion-evidence-changed",
      "Retained checker evidence changed; acceptance is blocked",
    );
  return { ...row, evidence_valid, evidence_subject };
}

export async function latestAuthorRun(q: Db | Tx, id: string, rev: number) {
  const r = await q.query<{ id: string; round: number; status: string; body: Json }>(
    `select id, round, status, body from runs where package_id = $1 and package_revision = $2 and role = 'author'
     order by round desc, created_at desc limit 1`,
    [id, rev],
  );
  return r.rows[0] ?? null;
}
/** Output names and digests only: what a decision subject covers, without loading the files. */
async function outputDigestsOf(q: Db | Tx, runId: string) {
  const r = await q.query<{ name: string; sha256: string }>(
    "select name, sha256 from outputs where run_id = $1 order by name",
    [runId],
  );
  return r.rows;
}

export async function latestVerification(q: Db | Tx, id: string, rev: number, round?: number) {
  const r = await q.query<{ body: Json; round: number; created_at: Date }>(
    `select body, round, created_at from verifications where package_id = $1 and package_revision = $2
     ${round !== undefined ? "and round = $3" : ""} order by round desc, created_at desc limit 1`,
    round !== undefined ? [id, rev, round] : [id, rev],
  );
  return r.rows[0] ?? null;
}

export async function subjectOf(q: Db | Tx, pkg: PackageRow) {
  const author = await latestAuthorRun(q, pkg.id, pkg.revision);
  const outs = author && author.status === "succeeded" ? await outputDigestsOf(q, author.id) : [];
  // The deliverable on record is the latest author run that finished. A newer author that is still
  // queued does not hide a fail or a pass already recorded for that digest, and a later inconclusive
  // attempt does not replace either one.
  const basis =
    author?.status === "succeeded"
      ? author
      : (
          await q.query<{ id: string }>(
            `select id from runs where package_id = $1 and package_revision = $2 and role = 'author' and status = 'succeeded'
          order by round desc, created_at desc limit 1`,
            [pkg.id, pkg.revision],
          )
        ).rows[0];
  const basisOuts = basis && basis.id !== author?.id ? await outputDigestsOf(q, basis.id) : outs;
  // The verification handed to decide. A pass counts only for this revision, so a return with new
  // acceptance criteria and the same files does not reuse the old pass. A fail stays. A later
  // inconclusive attempt does not replace either one, including a fail that exists only as a
  // verification written before attempts were recorded.
  const deliverable = basis ? digest(basisOuts.map((o) => ({ name: o.name, sha256: o.sha256 }))) : null;
  const decisive = deliverable ? await governingDecisive(q, pkg.id, pkg.revision, deliverable) : null;
  // A pass or fail recorded on another revision is not this revision's pre-check. Criterion results
  // belong to the verification that produced them, so an earlier record must not be substituted.
  const governed =
    decisive?.revision === pkg.revision && deliverable
      ? await governingVerification(q, pkg.id, pkg.revision, deliverable)
      : null;
  const latest = !decisive && author ? await latestVerification(q, pkg.id, pkg.revision, author.round) : null;
  const ver = governed ? { body: governed } : latest;
  const preparation = await preparationForSubject(q, pkg);
  const integrity =
    preparation && author?.status === "succeeded" ? await authorOutputIntegrity(q, author.id) : null;
  const subject = {
    ...(preparation ? { preparation: preparation.subject } : {}),
    package: { ...pkg.body, status: pkg.status },
    outputs: integrity ? integrity.observed : outs.map((o) => ({ name: o.name, sha256: o.sha256 })),
    pre_check: ver?.body ?? null,
  };
  const criterionResults = preparation ? await currentCriterionResults(q, pkg, ver?.body ?? null) : null;
  if (criterionResults)
    Object.assign(subject, {
      criterion_results_digest: { algorithm: "sha256", value: criterionResults.digest },
      criterion_evidence_digest: { algorithm: "sha256", value: digest(criterionResults.evidence_subject) },
    });
  return {
    subject,
    preparation,
    integrity,
    criterionResults,
    digest: digest(subject),
    author,
    outputs: outs,
    verification: ver?.body ?? null,
  };
}
