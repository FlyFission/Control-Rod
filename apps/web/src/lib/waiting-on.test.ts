import { describe, expect, it } from "vitest";
import type { WorkPackage } from "../api/types.js";
import { waitingOn, waitingOnText } from "./waitingOn.js";

const pkg = (id: string, status: WorkPackage["status"], title = id, depends_on?: { package_id: string }[]) =>
  ({ id, status, title, revision: 0, ...(depends_on ? { depends_on } : {}) }) as unknown as WorkPackage;

describe("waitingOn", () => {
  const login = pkg("P-1", "in-work", "Add the login page");
  const schema = pkg("P-2", "accepted", "Add the users table");
  const old = pkg("P-3", "closed", "Old idea");

  it("names the cards it needs that are not accepted yet, in the card's order", () => {
    const card = pkg("P-9", "released", "Add sign-out", [{ package_id: "P-2" }, { package_id: "P-1" }, { package_id: "P-3" }]);
    expect(waitingOn(card, [login, schema, old, card])).toEqual([
      { id: "P-1", title: "Add the login page" },
      { id: "P-3", title: "Old idea", closed: true },
    ]);
  });

  it("falls back to the id for a card this list does not have", () => {
    const card = pkg("P-9", "draft", "x", [{ package_id: "P-77" }]);
    expect(waitingOn(card, [card])).toEqual([{ id: "P-77", title: "P-77" }]);
  });

  it("a finished card waits for nothing", () => {
    expect(waitingOn(pkg("P-9", "accepted", "x", [{ package_id: "P-1" }]), [login])).toEqual([]);
    expect(waitingOn(pkg("P-9", "closed", "x", [{ package_id: "P-1" }]), [login])).toEqual([]);
  });

  it("says one, or the first and how many more", () => {
    expect(waitingOnText([{ id: "a", title: "A" }])).toBe("A");
    expect(waitingOnText([{ id: "a", title: "A" }, { id: "b", title: "B" }, { id: "c", title: "C" }])).toBe("A and 2 more");
  });
});
