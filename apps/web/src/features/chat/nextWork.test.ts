import { expect, it } from "vitest";
import type { ActiveRunSummary, AttentionItem, WorkPackage, WorkspaceProject } from "../../api/types.js";
import { nextWork } from "./nextWork.js";

const project = { id: "p1", name: "North", mode: "software" } as WorkspaceProject;
const task = (id: string, changes: Partial<WorkPackage> = {}) =>
  ({ id, title: id, project: "p1", revision: 2, mode: "software", status: "in-work", agent_assignment: [], ...changes }) as WorkPackage;
const item = (id: string, rank = 2, changes: Partial<AttentionItem> = {}): AttentionItem => ({
  package_id: id, package_revision: 2, kind: "accept", title: id, detail: "Review the result.",
  since: "2026-01-01T00:00:00Z", risk: { rank, label: "Review" }, href: { to: "/packages/$id", id }, ...changes,
});
const run = (id: string, changes: Partial<ActiveRunSummary> = {}): ActiveRunSummary => ({
  id, package_id: id, package_revision: 2, role: "author", status: "running",
  runtime: { provider: "codex", model: "default", kind: "local" }, ...changes,
});
const scope = { mode: "software" as const, project, inbox: { items: [], waiting_on_others: [] } };

it("puts the highest risk decision first, then holds, active runs, queued work and open tasks", () => {
  const packages = ["draft", "queued", "active", "waiting", "approval", "question"].map(id => task(id));
  const items = [item("approval"), item("question", 3), item("question", 1, { kind: "question" })];
  const rows = nextWork({ ...scope, packages, lastId: "draft", inbox: {
    items, waiting_on_others: [item("waiting", 1, { waiting_on: "a reviewer" })],
  }, runs: [run("queued", { status: "queued" }), run("active"), run("approval")] });
  expect(rows.map(row => row.task.id)).toEqual(["question", "approval", "waiting", "active", "queued", "draft"]);
  expect(rows[0]?.item).toBe(items[2]);
  expect(rows[1]).toMatchObject({ state: "needs-you", label: "Needs approval", action: "Review work" });
  expect(rows[2]?.detail).toContain("a reviewer");
  expect(rows[2]?.item).toBeUndefined();
  expect(rows[3]?.agents).toEqual(["Codex CLI"]);
  expect(items[0]?.package_id).toBe("approval");
  expect(packages[0]?.id).toBe("draft");
});

it("keeps completed, unassigned, foreign project and foreign mode work out of this project", () => {
  const packages = [task("done", { status: "accepted" }), task("closed", { status: "closed" }),
    task("blank", { project: "" }), task("other", { project: "p2" }), task("capital", { mode: "capital-projects" }),
    task("legacy", { project: "NORTH" })];
  const rows = nextWork({ ...scope, packages, inbox: { items: packages.map(p => item(p.id)), waiting_on_others: [] } });
  expect(rows.map(row => row.task.id)).toEqual(["legacy"]);
  expect(nextWork({ ...scope, packages, mode: "capital-projects" })).toEqual([]);
});

it("never attaches unrelated alerts, captures, intake, or unversioned and superseded decisions or runs", () => {
  const unassigned = item("secret");
  delete unassigned.package_id;
  const unversioned = item("mine", 1, { detail: "secret" });
  delete unversioned.package_revision;
  const outdated = item("mine", 1, { package_revision: 1, detail: "secret" });
  const rows = nextWork({ ...scope, packages: [task("mine")], inbox: {
    items: [unassigned, unversioned, outdated, item("foreign"),
      item("mine", 1, { detail: "secret", href: { to: "/packages/$id", id: "other" } })], waiting_on_others: [outdated],
  }, runs: [run("mine", { package_revision: 1 }), run("mine", { role: "intake" })] });
  expect(rows).toMatchObject([{ state: "open", agents: [] }]);
  expect(JSON.stringify(rows)).not.toContain("secret");
});

it("drops cached actions and run claims when the task or inbox read is stale", () => {
  const input = { ...scope, packages: [task("a")], inbox: { items: [item("a")], waiting_on_others: [] }, runs: [run("a")] };
  expect(nextWork({ ...input, packages: undefined })).toEqual([]);
  for (const row of [nextWork({ ...input, stale: true })[0], nextWork({ ...input, inbox: undefined })[0]]) {
    expect(row).toMatchObject({ state: "stale", agents: [] });
    expect(row?.item).toBeUndefined();
    expect(row?.run).toBeUndefined();
  }
});

it("prioritizes a hold across multiple runs, and keeps a requested stop distinct from completion", () => {
  const held = run("a", { status: "queued", waiting_reason: "Budget exhausted" });
  const rows = nextWork({ ...scope, packages: [task("b"), task("a")],
    runs: [run("a"), held, run("b", { stop_requested_at: "2026-01-01T00:00:00Z" })] });
  expect(rows[0]).toMatchObject({ state: "blocked", detail: "Budget exhausted", run: held, agents: ["Codex CLI"] });
  expect(rows[1]?.label).toBe("Stopping");
});

it("uses the last task to break ties without changing the remaining order", () => {
  const rows = nextWork({ ...scope, project: null, packages: [task("c"), task("a"), task("b")], lastId: "b" });
  expect(rows.map(row => row.task.id)).toEqual(["b", "c", "a"]);
});

it("retains outstanding requests behind a higher priority one, without attributing others' actions to me", () => {
  const low = item("a", 3, { kind: "question", detail: "Check flow" });
  const high = item("a", 1, { kind: "permission" });
  const inbox = { items: [low, item("a", 0, { package_revision: 1 }), high],
    waiting_on_others: [item("a", 2, { waiting_on: "the checker" }), item("b")] };
  const args = { ...scope, packages: [task("a")], runs: [run("a")], inbox };
  const [row] = nextWork(args);
  expect(row?.state).toBe("needs-you");
  expect(row?.item).toBe(high);
  expect(row?.additional).toEqual({ mine: [low], others: ["Waiting for the checker"] });
  expect(nextWork({ ...args, stale: true })[0]?.additional).toBeUndefined();
  expect(nextWork({ ...args, inbox: { items: [], waiting_on_others: [high, low] } })[0]?.additional)
    .toEqual({ mine: [], others: ["Check flow"] });
});
