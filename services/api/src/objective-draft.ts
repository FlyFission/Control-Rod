/** Pure preview only. Never treat a preview as a grant or a reservation.
 * Callers must supply the current member's server-side enrollment snapshot.
 * A future store must repeat this check in a version-conditional transaction.
 */
export type Enrollment = Readonly<{ projectId: string; repoId: string; base: string; lane: string }>;
type DraftNode = Enrollment & Readonly<{ id: string; outcome: string; check: string; needs: readonly string[] }>;
export type ObjectiveDraft = Readonly<{ version: number; goal: string; nodes: readonly DraftNode[] }>;

function invalid(reason: string): never {
  throw new Error("Invalid objective draft: " + reason);
}

function record(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).length !== keys.length || keys.some(k => !Object.hasOwn(value, k)))
    invalid("unexpected fields");
  return value as Record<string, unknown>;
}

function label(value: unknown): string {
  if (typeof value !== "string" || !value.trim() || value.length > 4096 || Array.from(value).length > 2048) invalid("missing or oversized text");
  return value.trim();
}

function identifier(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value)) invalid("bad identifier");
  return value;
}

function node(value: unknown, allowed: readonly Enrollment[]): DraftNode {
  const row = record(value, ["id", "outcome", "check", "needs", "projectId", "repoId", "lane", "base"]);
  const { projectId, repoId, base, lane } = row;
  const source = allowed.find(r => r.projectId === projectId && r.repoId === repoId && r.base === base && r.lane === lane);
  if (!source) invalid("source unavailable or changed");
  if (!Array.isArray(row.needs) || row.needs.length > 31) invalid("bad dependencies");
  const needs = row.needs.map(identifier).sort();
  if (new Set(needs).size !== needs.length) invalid("duplicate dependency");
  // Select fields explicitly. An enrollment can carry private implementation details.
  return Object.freeze({ id: identifier(row.id), projectId: source.projectId, repoId: source.repoId,
    lane: source.lane, base: source.base, outcome: label(row.outcome), check: label(row.check),
    needs: Object.freeze(needs) });
}

function same(a: DraftNode, b: DraftNode): boolean {
  return a.projectId === b.projectId && a.repoId === b.repoId && a.lane === b.lane &&
    a.base === b.base && a.check === b.check && a.outcome === b.outcome &&
    a.needs.length === b.needs.length && a.needs.every((id, i) => b.needs[i] === id);
}

export function previewObjective(input: unknown, allowed: readonly Enrollment[], current?: ObjectiveDraft) {
  const row = record(input, ["expectedVersion", "goal", "nodes"]);
  // Check previous membership too, before disclosing version conflicts or removed IDs.
  // Even an edit deleting every revoked task must not reveal the old task list.
  if (current?.nodes.some(n => !allowed.some(r => r.projectId === n.projectId &&
      r.repoId === n.repoId && r.lane === n.lane))) invalid("source unavailable or changed");
  const version = current?.version ?? 0;
  if (row.expectedVersion !== version || !Number.isSafeInteger(version + 1)) invalid("stale version");
  const goal = label(row.goal);
  if (!Array.isArray(row.nodes) || !row.nodes.length || row.nodes.length > 32) invalid("expected 1 to 32 tasks");
  const nodes = row.nodes.map(value => node(value, allowed));
  const byId = new Map(nodes.map(n => [n.id, n]));
  if (byId.size !== nodes.length) invalid("duplicate task");
  const old = new Map(current?.nodes.map(n => [n.id, n]));
  const visiting = new Set<string>();
  const done = new Set<string>();
  const affected = new Set<string>();
  function visit(id: string) {
    if (done.has(id)) return;
    if (visiting.has(id)) invalid("cycle");
    const task = byId.get(id);
    if (!task) invalid("unknown dependency");
    visiting.add(id);
    task.needs.forEach(visit);
    visiting.delete(id);
    const before = old.get(id);
    if (current?.goal !== goal || !before || !same(before, task) || task.needs.some(dep => affected.has(dep)))
      affected.add(id);
    done.add(id);
  }
  nodes.forEach(n => visit(n.id));
  const draft: ObjectiveDraft = Object.freeze({ version: version + 1, goal, nodes: Object.freeze(nodes) });
  return { draft, order: [...done], affected: [...affected], removed: [...old.keys()].filter(id => !byId.has(id)) };
}
