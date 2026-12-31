import { beforeEach, expect, it, vi } from "vitest";
import { draftScope, families, placement, rememberThread } from "./threads.js";

const space = { user: "reader", scope: "project" };
const origin = { thread: "a", turn: "message" };
const history = ["c", "b", "a", "old"].map(id => ({ id, title: "Private " + id }));
beforeEach(() => { localStorage.clear(); sessionStorage.clear(); });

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
    expect(placement(space, "side")).toEqual({ scope: space.scope, origin, tabOnly: true });
    const key = 'cr.thread.v1:["reader","side"]';
    expect(JSON.parse(sessionStorage.getItem(key)!)).toEqual({ scope: space.scope, origin });
    original.call(localStorage, key, "{");
    expect(placement(space, "side")?.origin).toEqual(origin);
    original.call(localStorage, key, JSON.stringify({ scope: "other" }));
    expect(placement(space, "side")?.scope).toBe("other");
  } finally {
    blocked.mockRestore();
    sessionStorage.clear();
  }
});

it("keeps a side link in the tab if only its parent ran out of local space", () => {
  sessionStorage.setItem('cr.thread.v1:["reader","a"]', JSON.stringify({ scope: space.scope }));
  expect(rememberThread(space, "side", origin)).toBe(true);
  expect(placement(space, "side")).toEqual({ scope: space.scope, origin, tabOnly: true });
  expect(localStorage.length).toBe(0);
});

it("rejects a malformed or self-referencing origin and never forwards extra fields", () => {
  const key = 'cr.thread.v1:["reader","side"]';
  for (const bad of [{ thread: "side", turn: "self" }, { thread: "a" }, { thread: [], turn: "bad" }]) {
    localStorage.setItem(key, JSON.stringify({ scope: space.scope, origin: bad }));
    expect(placement(space, "side")?.origin).toBeUndefined();
  }
  localStorage.setItem(key, JSON.stringify({ scope: space.scope, origin: { ...origin, title: "private" } }));
  expect(placement(space, "side")?.origin).toEqual(origin);
});

it("reports failure if neither store accepts navigation IDs", () => {
  const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("Blocked"); });
  try {
    expect(rememberThread(space, "side", origin)).toBe(false);
    expect(placement(space, "side")).toBeUndefined();
  } finally {
    blocked.mockRestore();
  }
});

it("does not move an existing child or revive a conflicting tab placement", () => {
  const key = 'cr.thread.v1:["reader","side"]';
  localStorage.setItem(key, JSON.stringify({ scope: "other" }));
  sessionStorage.setItem(key, JSON.stringify({ scope: space.scope, origin }));
  expect(rememberThread(space, "side", origin)).toBe(false);
  expect(placement(space, "side")?.scope).toBe("other");
  expect(placement(space, origin.thread)).toBeUndefined();
});

for (const denied of ["a", "side"]) it("does not leave half a new link when quota blocks " + denied, () => {
  const original = Storage.prototype.setItem;
  const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, key, value) {
    if (key.endsWith('"' + denied + '"]')) throw new Error("Full");
    original.call(this, key, value);
  });
  try {
    expect(rememberThread(space, "side", origin)).toBe(false);
    expect(placement(space, "side")).toBeUndefined();
    expect(placement(space, "a")).toBeUndefined();
  } finally { blocked.mockRestore(); }
});

it("isolates draft keys by verified viewer, including a missing viewer", () => {
  const keys = [space, { ...space, user: "other" }, undefined].map(s => draftScope(s, "", origin));
  expect(new Set(keys).size).toBe(3);
});

it("lists each member of a stored cycle once and retains its reachable children", () => {
  for (const [id, parent] of [["a", "b"], ["b", "a"], ["c", "b"]] as const) {
    localStorage.setItem("cr.thread.v1:" + JSON.stringify([space.user, id]), JSON.stringify({
      scope: space.scope, origin: { thread: parent, turn: "request" },
    }));
  }
  const { rows, other } = families(space, history);
  expect(rows.map(row => row.id).sort()).toEqual(["a", "b", "c"]);
  expect(other.map(row => row.id)).toEqual(["old"]);
});
