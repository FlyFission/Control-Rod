import { describe, expect, it } from "vitest";
import type { OfficeItem, PersonVerificationEntry } from "../api/types.js";
import { pkg } from "../test/fixtures.js";
import { COLUMNS, boardColumn, isVerified, needsIndependentCheck, preCheckState, waitingOnTitles, workStep } from "./board.js";

describe("boardColumn with person verification", () => {
  it("puts Safety work with a passed pre-check and no verification in Person verifies", () => {
    expect(boardColumn(pkg({ status: "in-verification", grade: "safety" }), "passed", false)).toBe("person-verifies");
  });
  it("puts Material work the same way", () => {
    expect(boardColumn(pkg({ status: "in-verification", grade: "material" }), "passed", false)).toBe("person-verifies");
  });
  it("sends General service work with a passed pre-check straight to Needs signature", () => {
    expect(boardColumn(pkg({ status: "in-verification", grade: "general-service" }), "passed", false)).toBe("needs-signature");
    expect(boardColumn(pkg({ status: "in-verification" }), "passed", false)).toBe("needs-signature");
  });
  it("moves Safety work to Needs signature once verified", () => {
    expect(boardColumn(pkg({ status: "in-verification", grade: "safety" }), "passed", true)).toBe("needs-signature");
  });
  it("keeps a disputed pre-check in Agent check", () => {
    expect(boardColumn(pkg({ status: "in-verification" }), "disputed", false)).toBe("agent-check");
    expect(boardColumn(pkg({ status: "in-verification", grade: "safety" }), "disputed", false)).toBe("agent-check");
  });
  it("keeps today's mapping when verifications are unknown", () => {
    expect(boardColumn(pkg({ status: "in-verification", grade: "safety" }), "passed", null)).toBe("needs-signature");
  });
  it("grades Safety and Material as needing an independent check", () => {
    expect(needsIndependentCheck(pkg({ grade: "safety" }))).toBe(true);
    expect(needsIndependentCheck(pkg({ grade: "material" }))).toBe(true);
    expect(needsIndependentCheck(pkg({ grade: "general-service" }))).toBe(false);
    expect(needsIndependentCheck(pkg())).toBe(false);
  });
  it("titles the last column Accepted", () => {
    expect(COLUMNS.map((c) => c.title)).toEqual(["Ready", "Drafting", "Agent check", "Person verifies", "Needs signature", "Accepted"]);
  });
});

describe("pre-check and verification reads", () => {
  const accept = (id: string, rev: number): OfficeItem => ({ kind: "accept", package_id: id, package_revision: rev, title: "t", detail: "d", since: "2026-10-22T10:00:00Z" });
  const dispute = (id: string, rev: number): OfficeItem => ({ ...accept(id, rev), kind: "dispute" });
  const ver = (rev: number, outcome: PersonVerificationEntry["outcome"], covers = true) => ({ package_revision: rev, outcome, covers_current_subject: covers }) as PersonVerificationEntry;

  it("uses the current revision's passing verification only", () => {
    const a = pkg({ id: "A", status: "in-verification", grade: "safety", revision: 2 });
    const col = (vs: PersonVerificationEntry[]) => boardColumn(a, preCheckState(a, [accept("A", 2)]), isVerified(a, vs));
    expect(col([ver(2, "pass")])).toBe("needs-signature");
    expect(col([ver(1, "pass"), ver(2, "fail")])).toBe("person-verifies");
    expect(col([])).toBe("person-verifies");
    // A pass on this revision that no longer covers its current work (ruling 18) is not verified.
    expect(col([ver(2, "pass", false)])).toBe("person-verifies");
  });
  it("keeps a dispute plus an accept for the same package and revision in Agent check", () => {
    const a = pkg({ id: "A", status: "in-verification", revision: 1 });
    const office = [accept("A", 1), dispute("A", 1)];
    expect(preCheckState(a, office)).toBe("disputed");
    expect(boardColumn(a, preCheckState(a, office), null)).toBe("agent-check");
    expect(boardColumn(a, preCheckState(a, [dispute("A", 1), accept("A", 1)]), true)).toBe("agent-check");
  });
});

describe("workStep, where a card stands", () => {
  it("counts the board's steps, with Person verifies only for work that needs it", () => {
    expect(workStep(pkg({ status: "draft" }), undefined)).toEqual({ n: 1, of: 5 });
    expect(workStep(pkg({ status: "in-work" }), undefined)).toEqual({ n: 2, of: 5 });
    expect(workStep(pkg({ status: "in-verification" }), undefined)).toEqual({ n: 3, of: 5 });
    expect(workStep(pkg({ status: "in-verification" }), "pass")).toEqual({ n: 4, of: 5 });
    expect(workStep(pkg({ status: "accepted" }), undefined)).toEqual({ n: 5, of: 5 });
    expect(workStep(pkg({ status: "accepted", grade: "safety" }), undefined)).toEqual({ n: 6, of: 6 });
    expect(workStep(pkg({ status: "in-verification", grade: "safety" }), "pass")).toEqual({ n: 5, of: 6 });
    expect(workStep(pkg({ status: "closed" }), undefined)).toBeNull();
  });
});

describe("waitingOnTitles", () => {
  it("returns empty when depends_on is absent", () => {
    expect(waitingOnTitles(pkg(), [])).toEqual([]);
  });

  it("returns empty when depends_on is empty", () => {
    expect(waitingOnTitles(pkg({ depends_on: [] }), [])).toEqual([]);
  });

  it("returns empty when every dependency is accepted", () => {
    const dep = pkg({ id: "DEP-1", status: "accepted" });
    expect(waitingOnTitles(pkg({ depends_on: [{ package_id: "DEP-1" }] }), [dep])).toEqual([]);
  });

  it("returns the title of a not-yet-accepted dependency", () => {
    const dep = pkg({ id: "DEP-1", title: "Database schema", status: "in-work" });
    expect(waitingOnTitles(pkg({ depends_on: [{ package_id: "DEP-1" }] }), [dep])).toEqual(["Database schema"]);
  });

  it("falls back to the package id when the dependency is not found in the board list", () => {
    expect(waitingOnTitles(pkg({ depends_on: [{ package_id: "UNKNOWN-1" }] }), [])).toEqual(["UNKNOWN-1"]);
  });

  it("names every unaccepted dependency and omits accepted ones", () => {
    const accepted = pkg({ id: "DEP-A", title: "Accepted dep", status: "accepted" });
    const pending1 = pkg({ id: "DEP-B", title: "In-work dep", status: "in-work" });
    const pending2 = pkg({ id: "DEP-C", title: "Draft dep", status: "draft" });
    const p = pkg({ depends_on: [{ package_id: "DEP-A" }, { package_id: "DEP-B" }, { package_id: "DEP-C" }] });
    expect(waitingOnTitles(p, [accepted, pending1, pending2])).toEqual(["In-work dep", "Draft dep"]);
  });
});
