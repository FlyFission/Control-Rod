import { expect, test, vi } from "vitest";
import { statusText, workStatus } from "../src/chat/work-status.js";
import type { Db } from "../src/db/index.js";
import type { LocalRepoView } from "../src/prompt.js";

const readers = vi.hoisted(() => ({ origin: vi.fn(), pulls: vi.fn() }));
vi.mock("../src/repo-git.js", () => ({ getOriginRemoteUrl: readers.origin }));
vi.mock("../src/chat/repo.js", () => ({ openPulls: readers.pulls }));
vi.mock("../src/run-reads.js", () => ({ activeRunSummaries: async () => [] }));

const repo = (name: string): LocalRepoView => ({
  name, path: "/" + name, folder: "root", folder_path: "/", available: true, kind: "git", last_used_at: "2026-12-29",
});
const actor = { orgId: "one", userName: "owner" };
const query = vi.fn(async (_sql: string) => ({ rows: [] }));
const db = { query } as unknown as Db;
const source = (...names: string[]) => ({ inbox: async () => ({ items: [] }), repos: async () => names.map(repo) });

test("skipped origins and failed reads cannot imply zero open requests", async () => {
  readers.origin.mockResolvedValueOnce("").mockResolvedValueOnce("https://github.com/example/two");
  readers.pulls.mockRejectedValueOnce(new Error("private diagnostic"));
  const s = await workStatus(db, source("local", "two"), actor);
  expect(s.read).toEqual([]);
  expect(s.unread).toEqual(["two"]);
  const text = statusText(s);
  expect(text).toContain("No pull request list was read");
  expect(text).toContain("two");
  expect(text).not.toContain("private diagnostic");
  expect(text).not.toContain("none in the repositories read");
});

test("bounds appear before long results and equal timestamps have stable order", async () => {
  readers.origin.mockClear().mockImplementation(async (path: string) => "https://github.com/example" + path);
  readers.pulls.mockClear().mockImplementation(async ({ github }: { github: string }) =>
    [2, 1].map(number => ({ number, updated: "same", title: github })));
  const s = await workStatus(db, source("b", "a", "c", "d", "e", "f", "g", "h", "excluded"), actor);
  expect(readers.origin).toHaveBeenCalledTimes(8);
  expect(readers.pulls).toHaveBeenCalledTimes(8);
  expect(readers.pulls.mock.calls.every(call => call[1] === 20)).toBe(true);
  expect(query).toHaveBeenCalledWith(expect.stringContaining("desc, r.id limit 40"), expect.anything());
  expect(s.pulls.slice(0, 3).map(p => [p.repo, p.number])).toEqual([["a", 1], ["a", 2], ["b", 1]]);
  const intro = statusText(s).split("Needs the person")[0];
  expect(intro).toContain("200");
  expect(intro).toContain("40");
  expect(intro).toContain("8");
  expect(intro).toContain("20 per repository");
});
