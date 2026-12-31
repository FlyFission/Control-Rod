import { beforeEach, expect, it, vi } from "vitest";
import { families, placement, rememberThread } from "./threads.js";

const space = { user: "reader", scope: "project" };
const origin = { thread: "a", turn: "message" };
const history = ["c", "b", "a", "old"].map(id => ({ id, title: "Private " + id }));
beforeEach(() => localStorage.clear());

it("groups by ID, keeps recent families first and never stores titles", () => {
  rememberThread(space, "a");
  rememberThread(space, "b");
  rememberThread(space, "c", origin);
  const { rows, other } = families(space, history);
  expect(rows.map(t => [t.id, t.depth, t.count])).toEqual([["a", 0, 1], ["c", 1, 0], ["b", 0, 0]]);
  expect(other.map(t => t.id)).toEqual(["old"]);
  expect(JSON.stringify(localStorage)).not.toContain("Private");
  expect(placement(space, "c")?.origin).toEqual(origin);
});

it("isolates users, projects and modes and refuses to reassign a parent", () => {
  rememberThread(space, "c", origin);
  expect(placement({ ...space, user: "second" }, "c")).toBeUndefined();
  const elsewhere = { ...space, scope: "other" };
  expect(families(elsewhere, history).other.map(t => t.id)).toEqual(["b", "old"]);
  expect(families(elsewhere, history).rows).toEqual([]);
  expect(rememberThread(elsewhere, "d", origin)).toBe(false);
  expect(placement(space, "a")?.scope).toBe(space.scope);
});

it("keeps orphans reachable without inventing absent parents, even with corrupt storage", () => {
  rememberThread(space, "c", origin);
  expect(families(space, history.slice(0, 1)).rows).toMatchObject([{ id: "c", missing: true }]);
  rememberThread(space, "a", { thread: "c", turn: "other" });
  expect(families(space, history).rows).toHaveLength(2);
  localStorage.setItem(localStorage.key(0)!, "{");
  expect(families(space, history).rows).toHaveLength(1);
});

it("falls back to this tab when local storage is full", () => {
  const original = Storage.prototype.setItem;
  const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (this === localStorage) throw new Error("Full");
    original.call(this, key, value);
  });
  try {
    expect(rememberThread(space, "side", origin)).toBe(true);
    expect(placement(space, "side")?.origin).toEqual(origin);
  } finally {
    blocked.mockRestore();
    sessionStorage.clear();
  }
});
