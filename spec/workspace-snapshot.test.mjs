// Shape checks only. Runtime membership and cursor binding must be enforced server-side.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loadValidator } from "../services/api/src/schemas.ts";

const ajv = loadValidator();
const query = { project_ids: ["prj_one"], source: "inbox" };
const page = { ...query, access_revision: "r1", read_at: "2026-12-30T12:00:00Z" };
const row = { project_id: "prj_one", record_id: "WP-1", title: "Review", state: "pending", at: page.read_at };
const request = body => ajv.validate("WorkspaceSnapshotQuery.json", body);
const response = body => ajv.validate("WorkspaceSnapshotResult.json", body);
const accepts = result => response({ ...page, result });

test("a source requires explicit unique project IDs and a complete continuation pair", () => {
  assert.ok(request(query));
  assert.ok(request({ ...query, continuation: { access_revision: "r1", cursor: "next" } }));
  for (const fields of [
    { project_ids: [] }, { project_ids: ["prj_one", "prj_one"] }, { project_ids: ["display name"] },
    { project_ids: ["org_other"] }, { actor: "owner" }, { org_id: "org_other" },
    { source: "all" }, { continuation: { cursor: "next" } }, { continuation: { access_revision: "r1" } },
    { continuation: { cursor: "", access_revision: "r1" } }, { offset: 5 },
  ]) assert.equal(request({ ...query, ...fields }), false);
});

test("empty, paginated, partial and failed sources stay distinguishable", () => {
  assert.ok(accepts({ coverage: "complete", rows: [] }));
  assert.ok(accepts({ coverage: "more", rows: [row], next_cursor: "next" }));
  assert.ok(accepts({ coverage: "partial", rows: [row], reason: "limited" }));
  assert.ok(accepts({ coverage: "failed", reason: "unavailable" }));
  for (const result of [
    { coverage: "failed", reason: "unreachable", rows: [] },
    { coverage: "more", rows: [row] }, { coverage: "more", rows: [], next_cursor: "next" },
    { coverage: "partial", rows: [] }, { coverage: "complete", rows: [], next_cursor: "next" },
    { coverage: "complete", rows: Array(101).fill(row) },
    { coverage: "complete", rows: [{ ...row, path: "/private" }] },
  ]) assert.equal(accepts(result), false);
});

test("denial never carries stale data or membership hints", () => {
  assert.ok(response({ denied: true }));
  for (const data of [{ ...page }, { count: 1 }, { rows: [row] }, { project_ids: query.project_ids }])
    assert.equal(response({ denied: true, ...data }), false);
});
