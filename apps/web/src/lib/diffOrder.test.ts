import { describe, expect, it } from "vitest";
import { readingGroup, readingOrder } from "./diffOrder.js";

describe("readingOrder", () => {
  it.each([
    ["services/api/src/work.ts", 0],
    ["src/latest.ts", 0],
    ["src/contest/entry.ts", 0],
    ["Dockerfile", 0],
    ["requirements.txt", 0],
    ["package.json", 0],
    ["", 0],
    ["apps/web/src/lib/diff.test.ts", 1],
    ["daemon/internal/runner/events_test.go", 1],
    ["tests/test_app.py", 1],
    ["docs/guide.md", 2],
    ["LICENSE", 2],
    ["pnpm-lock.yaml", 3],
    ["Cargo.lock", 3],
    ["spec/generated/openapi/openapi.json", 3],
    ["src/__snapshots__/a.test.ts.snap", 3],
  ])("puts %s in group %i", (path, group) => expect(readingGroup(path)).toBe(group));

  it("keeps the patch's order inside a group and loses no file", () => {
    const files = ["README.md", "pnpm-lock.yaml", "src/b.ts", "src/a.test.ts", "src/a.ts"].map((path) => ({ path }));
    expect(readingOrder(files)).toEqual([2, 4, 3, 0, 1]);
  });
});
