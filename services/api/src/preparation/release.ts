import { preparationForSubject } from "../subject-read.js";
import { validateInputCoverage } from "./inputs.js";
import { resolveBasis } from "./basis.js";
import type { Db, Tx } from "../db/index.js";
import { digest, type PreparationGuard } from "../kernel.js";
import { Refusal } from "../refusal.js";
import type { PackageRow, WorkConfig } from "../work-types.js";

export { preparationForSubject };

export type PreparedSubject = NonNullable<
  Awaited<ReturnType<typeof preparationForSubject>>
>;
export async function preparedReleaseGuard(
  q: Db | Tx,
  cfg: WorkConfig,
  pkg: PackageRow,
  p: PreparedSubject,
) {
  if (!cfg.preparedRelease)
    throw new Refusal(
      409,
      "prepared-release-disabled",
      "The owner has not enabled prepared release",
    );
  if (pkg.status !== "draft")
    throw new Refusal(409, "wrong-state", "Only a draft can release");
  if (p.blockers.length || !p.manifest)
    throw new Refusal(
      409,
      "preparation-blocked",
      p.blockers.map((b) => `${b.owner}: ${b.message}`).join(" ") ||
        "Confirm the current requirements",
    );
  await validateInputCoverage(q, pkg, p.snapshot);
  await resolveBasis(q, cfg, p.snapshot.basis);
  const basis_current = true;
  if (!basis_current)
    throw new Refusal(
      409,
      "basis-unverified",
      "A controlled source changed or needs a supported verification provider",
    );
  const guard: PreparationGuard = {
    requirements_confirmed: true,
    ready_for_release: true,
    basis_current,
    manifest_matches: true,
    results_complete: false,
    required_checks_complete: false,
    results_pass: false,
  };
  return guard;
}
export async function persistReleaseManifest(
  c: Tx,
  cfg: WorkConfig,
  p: PreparedSubject,
  decisionId: string,
) {
  if (
    !p.manifest ||
    !cfg.ajv.validate("PreparationReleaseManifest.json", p.manifest)
  )
    throw new Refusal(
      409,
      "invalid-manifest",
      "Preparation release manifest is incomplete",
    );
  const sources = await resolveBasis(c, cfg, p.manifest.basis_refs, true);
  const hash = digest(p.manifest);
  await c.query(
    "insert into preparation_release_manifests(package_id,package_revision,digest,body,decision_id) values($1,$2,$3,$4,$5)",
    [
      p.manifest.package_id,
      p.manifest.package_revision,
      hash,
      p.manifest,
      decisionId,
    ],
  );
  for (const source of sources) {
    await c.query(
      "insert into preparation_basis_artifacts(manifest_digest,reference,kind,source_digest,bytes_sha256,bytes) values($1,$2,$3,$4,$5,$6)",
      [
        hash,
        source.reference,
        source.kind,
        source.source_digest,
        source.bytes_sha256,
        source.bytes,
      ],
    );
    for (const artifact of source.artifacts ?? [])
      await c.query(
        "insert into preparation_dependency_artifacts(manifest_digest,reference,path,sha256,bytes) values($1,$2,$3,$4,$5)",
        [
          hash,
          source.reference,
          artifact.path,
          artifact.sha256,
          artifact.bytes,
        ],
      );
  }
  return hash;
}
