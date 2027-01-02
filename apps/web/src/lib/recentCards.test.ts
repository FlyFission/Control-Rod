import { beforeEach, expect, it } from "vitest";
import type { WorkPackage, WorkspaceProject } from "../api/types.js";
import { buildCommands, promoteRecent } from "../places/commands.js";
import { recentCards, recentIds, rememberRecent } from "./recentCards.js";

const card = (id: string, changes: Partial<WorkPackage> = {}) =>
  ({ id, title: "Title " + id, status: "draft", project: "p", mode: "software", ...changes }) as WorkPackage;

beforeEach(() => localStorage.clear());

it("scopes, bounds and de-duplicates recent IDs without storing titles", () => {
  for (let n = 0; n < 10; n++) rememberRecent("alice", String(n));
  rememberRecent("alice", "7");
  expect(recentIds("alice")).toEqual(["7","9","8","6","5","4","3","2"]);
  expect(recentIds("bob")).toEqual([]);
  expect(recentIds(undefined)).toEqual([]);
  localStorage.setItem("cr.recentCards.v1:alice", "{");
  expect(recentIds("alice")).toEqual([]);
});

it("promotes only open, current-scope matches and preserves decisions and the full command set", () => {
  const project = { id: "p", name: "Project", mode: "software" } as WorkspaceProject;
  const packages = [card("a"), card("b"), card("c"), card("closed", { status: "closed" }),
    card("other", { project: "q" }), card("mode", { mode: "capital-projects" })];
  for (const id of ["b","c","a","other","mode","closed","gone"]) rememberRecent("alice", id);
  const ids = recentCards(packages, "alice", "software", project, "a");
  expect(ids).toEqual(["c","b"]);
  const commands = buildCommands({ packages, places: [], packageId: "a",
    packageActions: [{ command: "accept", label: "Accept", allowed: false, signature: "direct" }] });
  const shown = promoteRecent(commands, ids);
  expect(shown[0]).toBe(commands[0]);
  expect(shown[1]?.hint).toContain("Recent");
  expect(shown.slice(1).map(c => c.target.params?.["id"])).toEqual(["c","b","a","closed","other","mode"]);
  expect(commands[1]?.hint).not.toContain("Recent");
});
