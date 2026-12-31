import { expect, test } from "vitest";
import { previewObjective } from "../src/objective-draft.js";

const repo = { projectId: "prj_one", repoId: "catalog", base: "a".repeat(40), lane: "internal", privatePath: "hidden" };
const client = { ...repo, repoId: "client" };
const allowed = [repo, client];
const a = { id: "A", projectId: "prj_one", repoId: repo.repoId, base: repo.base, lane: repo.lane, outcome: "Publish format", check: "Preserve v1", needs: [] };
const b = { ...a, id: "B", repoId: client.repoId, needs: ["A"] };
const c = { ...b, id: "C", needs: [] };
const input = { goal: "Support v2", expectedVersion: 0, nodes: [b, a, c] };

test("orders producers before consumers and carries no private metadata", () => {
  const preview = previewObjective(input, allowed);
  expect(preview.order).toEqual(["A", "B", "C"]);
  expect(JSON.stringify(preview)).not.toContain("hidden");
  expect(Object.isFrozen(preview.draft.nodes[0]?.needs)).toBe(true);
  expect(input.nodes[0]?.id).toBe("B");
});

test("an edit invalidates only changed tasks and downstream checks", () => {
  const d = { ...b, id: "D", needs: ["B"] };
  const first = previewObjective({ ...input, nodes: [...input.nodes, d] }, allowed).draft;
  const edit = { ...input, expectedVersion: 1, nodes: [c, d, b, { ...a, check: "Read both versions" }] };
  const next = previewObjective(edit, allowed, first);
  expect(next.affected).toEqual(["A", "B", "D"]);
  expect(next.draft.version).toBe(2);
  expect(previewObjective({ ...edit, nodes: [c] }, allowed, first).removed).toEqual(["B", "A", "D"]);
  expect(() => previewObjective(edit, allowed, next.draft)).toThrow("stale");
  expect(() => previewObjective({ ...edit, nodes: [c] }, [client], first)).toThrow("unavailable");
  expect(() => previewObjective(edit, [client], first)).toThrow("unavailable");
});

test("rejects scope changes, action fields and malformed graphs", () => {
  for (const nodes of [[], Array(33).fill(a), [a, a], [b], [a, { ...b, needs: ["A", "A"] }],
    [b, { ...a, needs: ["B"] }], [{ ...a, projectId: "other" }], [{ ...a, lane: "public" }],
    [{ ...a, base: "moved" }], [{ ...a, grant: true }], [{ ...a, check: " " }]])
    expect(() => previewObjective({ ...input, nodes }, allowed)).toThrow();
  expect(() => previewObjective({ ...input, run: true }, allowed)).toThrow();
});
