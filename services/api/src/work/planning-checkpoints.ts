import { isDeepStrictEqual } from "node:util";
import type { Tx } from "../db/index.js";
import { digest } from "../kernel.js";
import { rawSha256 } from "../preparation/raw-digest.js";
import type { WorkflowSpecV1 } from "../workflow-spec.js";
import type { Json } from "../work-types.js";

type Step = { agent: string | null; stages: WorkflowSpecV1["stages"] };
type Input = { name: string; content_base64: string };
export type PlanningCheckpoint = { version: 1; digest: string; resumed_from: string[] };

/** Bind the planning stages and their sources. Saving a new title or changing the checker is harmless. */
export function planningDigest(spec: WorkflowSpecV1, steps: Step[], seat: string | null): string {
  const used = new Set(steps.flatMap((step) => step.stages.flatMap((s) => s.skills.map((b) => b.packId))));
  return digest({
    preset: spec.preset, depth: spec.contextDepth,
    steps: steps.map(({ agent, stages }) => ({ agent: agent ?? seat, stages })),
    lanes: spec.lanes.filter((lane) => used.has(lane.id)).map(({ id, source, enabled, forked }) =>
      ({ id, source, enabled, forked })),
  });
}

export class PlanningCheckpointError extends Error {}

const changed = "Planning checkpoint no longer matches the request or workflow. Restore the original request and workflow before retrying, or start a new request";
const missing = "Planning checkpoint is missing or incomplete. Start a new request";

/** Inside the claim transaction, verify every predecessor and pass on the very bytes we checked. */
export async function planningHandoff(
  c: Tx, run: Json, capture: Json, inputs: Input[], plan: string | undefined, count: number | undefined,
): Promise<{ earlier: Input[]; checkpoint?: PlanningCheckpoint }> {
  const earlier: Input[] = [];
  if (!plan || !count || run.round > count) {
    if (run.round !== 1) throw new PlanningCheckpointError(changed);
    return { earlier };
  }
  if (!capture) throw new PlanningCheckpointError(missing);
  const files = inputs.map(({ name, content_base64 }) => ({ name, sha256: rawSha256(Buffer.from(content_base64, "base64")) }));
  const checkpoint: PlanningCheckpoint = {
    version: 1,
    digest: digest({
      id: run.package_id, revision: run.package_revision, text: capture.text, lane: capture.lane ?? null, plan,
      files: files.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
    }),
    resumed_from: [],
  };
  if (run.round === 1) return { earlier, checkpoint };

  const prior = await c.query<{ id: string; round: number; receipt: Json; launch: Json; success: Json }>(
    `select r.id, r.round, r.receipt, w.body->'data' as launch, s.body->'data' as success
       from runs r
       left join events w on w.body->>'subject' = r.id and w.body->>'type' = 'run.workflow'
       left join events s on s.body->>'subject' = r.id and s.body->>'type' = 'run.succeeded'
      where r.package_id = $1 and r.package_revision = $2 and r.role = 'intake'
        and r.status = 'succeeded' and not (r.body ? 'scram_id')
      order by r.round`, [run.package_id, run.package_revision]);
  if (prior.rows.length !== run.round - 1) throw new PlanningCheckpointError(missing);
  for (const { id, round, receipt, launch, success } of prior.rows) {
    if (round !== checkpoint.resumed_from.length + 1 || !launch?.planning_checkpoint ||
        launch.package !== run.package_id || launch.role !== "intake" || launch.intake_step?.step !== round ||
        success?.package !== run.package_id || success.role !== "intake" || success.round !== round ||
        receipt?.run_id !== id || receipt.status !== "succeeded") throw new PlanningCheckpointError(missing);
    if (launch.intake_step.of !== count || !isDeepStrictEqual(launch.planning_checkpoint, checkpoint)) throw new PlanningCheckpointError(changed);

    const { rows } = await c.query<{ name: string; sha256: string; bytes: Buffer; package_id: string; package_revision: number }>(
      "select name, sha256, bytes, package_id, package_revision from outputs where run_id = $1 order by name", [id]);
    if (!rows.length || !Array.isArray(receipt.outputs) || !Array.isArray(success.outputs) ||
        rows.length !== receipt.outputs.length || rows.length !== success.outputs.length) throw new PlanningCheckpointError(missing);
    const received = new Map<string, { algorithm: string; value: string }>(receipt.outputs.map((o: Json) => [o?.path, o?.digest] as const));
    const recorded = new Map<string, string>(success.outputs.map((o: Json) => [o?.name, o?.sha256] as const));
    for (const file of rows) {
      const expected = received.get(file.name);
      if (file.package_id !== run.package_id || file.package_revision !== run.package_revision ||
          expected?.algorithm !== "sha256" || expected.value !== file.sha256 ||
          recorded.get(file.name) !== file.sha256 || rawSha256(file.bytes) !== file.sha256) {
        throw new PlanningCheckpointError(`Planning checkpoint for step ${round} has changed files. Start a new request`);
      }
      earlier.push({ name: `earlier/${round}/${file.name}`, content_base64: file.bytes.toString("base64") });
    }
    checkpoint.resumed_from.push(id);
  }
  return { earlier, checkpoint };
}
