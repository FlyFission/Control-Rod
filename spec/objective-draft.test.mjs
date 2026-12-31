// Run from the repository root with node --test spec/objective-draft.test.mjs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadValidator } from "../services/api/src/schemas.ts";
import { previewObjective } from "../services/api/src/objective-draft.ts";

const ajv = loadValidator();
const source = { projectId: "prj_one", repoId: "repo_catalog", base: "a".repeat(40), lane: "internal" };
const producer = { ...source, id: "A", outcome: "Write v2", check: "Keep v1", needs: [] };
const consumer = { ...producer, id: "B", needs: ["A"], outcome: "Read both formats" };
const proposal = { goal: "Support v2", expectedVersion: 0, nodes: [consumer, producer] };
const valid = body => ajv.validate("ObjectiveDraftInput.json", body);

test("generated schemas accept the pure preview and reject added authority", () => {
  assert.ok(valid(proposal));
  const preview = previewObjective(proposal, [source]);
  assert.ok(ajv.validate("ObjectivePreview.json", preview));
  assert.deepEqual(preview.order, ["A", "B"]);
  assert.ok(!ajv.validate("ObjectivePreview.json", { ...preview, grant: true }));
  assert.ok(!ajv.validate("ObjectiveDraft.json", { ...preview.draft, dispatch: true }));
  assert.ok(!valid({ ...proposal, approved: true }));
});

test("proposal shapes are bounded and closed before graph and membership checks", () => {
  for (const edit of [{ expectedVersion: -1 }, { expectedVersion: Number.MAX_SAFE_INTEGER },
    { nodes: [] }, { nodes: Array(33).fill(producer) }, { goal: "  " }, { goal: "a".repeat(2049) }])
    assert.ok(!valid({ ...proposal, ...edit }));
  for (const edit of [{ id: "../other" }, { lane: "unknown" }, { base: "main" }, { repoId: "" },
    { check: " " }, { needs: ["A", "A"] }, { run: true }, { privatePath: "/private" }])
    assert.ok(!valid({ ...proposal, nodes: [{ ...consumer, ...edit }, producer] }));
  const unknown = { ...proposal, nodes: [consumer] };
  assert.ok(valid(unknown));
  assert.throws(() => previewObjective(unknown, [source]), /unknown dependency/);
  assert.throws(() => previewObjective(proposal, []), /unavailable/);
});

test("the preview counts Unicode code points like the generated schema", () => {
  const input = { ...proposal, goal: "🌱".repeat(2048) };
  assert.ok(valid(input));
  assert.equal(previewObjective(input, [source]).draft.goal, input.goal);
  assert.ok(!valid({ ...input, goal: input.goal + "a" }));
  assert.ok(!valid({ ...proposal, nodes: [{ ...producer, projectId: "invalid" }] }));
});
