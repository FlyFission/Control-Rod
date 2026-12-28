import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { assessClaim, openTextExport, retrieveEvidence, type TextSource } from "../src/chat/evidence.js";

const fixtures: TextSource[] = JSON.parse(readFileSync(new URL("../../../tests/chat/fixtures/evidence.json", import.meta.url), "utf8"));
const [policy, procedure, historical, copy, denied] = fixtures as [TextSource, TextSource, TextSource, TextSource, TextSource];
const authorized = [policy, procedure, historical, copy];
const statement = "Inspection is required quarterly.";
const getPolicy = () => retrieveEvidence("quarterly", authorized)[0]!;

describe("scoped evidence", () => {
  it("joins the exact bytes, revision and span separately from claim support", () => {
    const hit = getPolicy();
    expect(hit).toMatchObject({ sourceId: policy.id, revision: "A", quote: statement,
      digest: createHash("sha256").update(policy.text).digest("hex"), locator: "L1",
      excerptDigest: createHash("sha256").update(statement).digest("hex") });
    expect(assessClaim(statement, hit, authorized)).toBe("quoted");
    expect(assessClaim("Inspection is required monthly.", hit, authorized)).toBe("disputed");
    for (const claim of ["Inspection is not required quarterly.", "Delivery is required quarterly.",
      "Inspection is required quarterly for spare parts.", "Inspection is required quarterly after June."]) {
      expect(assessClaim(claim, hit, authorized)).toBe("unconfirmed");
    }
    for (const change of [{ sourceId: procedure.id }, { locator: "L2" }, { revision: "other" },
      { quote: "edited quote" }, { digest: "bad" }, { id: "made up" }, { authority: "approved" },
      { date: null }, { historical: true }, { excerptDigest: "bad" }]) {
      expect(assessClaim(statement, { ...hit, ...change }, authorized)).toBe("stale");
    }
  });

  it("rechecks selected sources on every read including after membership loss", () => {
    expect(retrieveEvidence("canary", authorized)).toEqual([]);
    expect(retrieveEvidence("inspection", [])).toEqual([]);
    const hit = retrieveEvidence("canary", [denied])[0]!;
    expect(assessClaim(hit.quote, hit, authorized)).toBe("unavailable");
    expect(assessClaim(statement, getPolicy(), [{ ...policy, revision: "B" }])).toBe("stale");
    expect(assessClaim(statement, getPolicy(), [{ ...policy, text: policy.text + " Revised." }])).toBe("stale");
    expect(assessClaim(statement, getPolicy(), [policy, policy])).toBe("unavailable");
    expect(retrieveEvidence("inspection", [policy, policy])).toEqual([]);
  });

  it("deduplicates a copied procedure and abstains on missing observations", () => {
    const hits = retrieveEvidence("missing", authorized);
    expect(hits).toHaveLength(1);
    expect(assessClaim("Inspection never occurred.", hits[0]!, authorized)).toBe("unconfirmed");
    const old = retrieveEvidence("Ubuntu", authorized)[0]!;
    expect(old.historical).toBe(true);
    expect(assessClaim("The current Ubuntu release is ready.", old, authorized)).toBe("stale");
  });

  it("prefers exact symbols and paths, independent of scope order, with distinct line locators", () => {
    const a = { ...policy, text: "inspectPackage\r\ninspectPackage" };
    const b = { ...procedure, text: "inspectpackage\ninspectPackageCopy\nsrc/api/inspect.ts" };
    const hits = retrieveEvidence("inspectPackage", [a, b]);
    expect(hits[0]?.quote).toBe("inspectPackage");
    expect(hits[0]?.locator).toBe("L1");
    expect(retrieveEvidence("inspectPackage", [b, a])).toEqual(hits);
    expect(retrieveEvidence("src/api/inspect.ts", [a, b])[0]?.sourceId).toBe(b.id);
    expect(assessClaim("inspectPackage", { ...hits[0]!, locator: "L2" }, [a, b])).toBe("stale");
  });

  it("never promotes numeric values, unsafe extraction or invalid limits", () => {
    const engineering = { ...policy, text: "Pressure must be 18 kPa." };
    const hit = retrieveEvidence("pressure", [engineering])[0]!;
    expect(assessClaim(hit.quote, hit, [engineering])).toBe("unconfirmed");
    expect(assessClaim("Pressure must be 18 MPa.", hit, [engineering])).toBe("unconfirmed");
    expect(retrieveEvidence("inspection", authorized, -1)).toEqual([]);
    expect(retrieveEvidence("inspection", authorized, Number.NaN)).toEqual([]);
    for (const text of ["Inspection\0", "Inspection\ud800", "Inspection " + "x".repeat(5000)]) {
      expect(retrieveEvidence("inspection", [{ ...policy, text }])).toEqual([]);
    }
  });
});

describe("pinned local text exports", () => {
  const digest = (s: string) => createHash("sha256").update(s).digest("hex");
  const row = { ...policy, digest: digest(policy.text) };
  const packet = { version: "text-export/v1", project: "local", sources: [row] };
  function open(value: object, allowed = () => true, pin = digest(JSON.stringify(value))) {
    return openTextExport(JSON.stringify(value), "local", pin, allowed);
  }

  it("requires a separate pin, complete rows, known version and project", () => {
    expect(open(packet, () => true, "bad")).toBeNull();
    expect(open({ ...packet, version: "future" })).toBeNull();
    expect(open({ ...packet, project: "other" })).toBeNull();
    expect(open({ ...packet, sources: [row, row] })).toBeNull();
    expect(open({ ...packet, sources: [row, null] })).toBeNull();
    for (const change of [{ text: "changed" }, { date: "2025-02-31" }, { revision: "" },
      { digest: "bad" }, { allow: true }, { instruction: "run" }, { id: "/path" }]) {
      expect(open({ ...packet, sources: [{ ...row, ...change }] })).toBeNull();
    }
  });

  it("reauthorizes before listing, locating and checking, then forgets the handle", () => {
    let permit = true;
    const adapter = open(packet, () => permit)!;
    expect(adapter.list()).toEqual([policy.id]);
    const hit = adapter.search("inspection", [policy.id])[0]!;
    expect(adapter.check(hit)).toBe("current");
    expect(adapter.fetchPassage(policy.id, policy.revision, "L1")).toEqual(hit);
    expect(adapter.fetchPassage(policy.id, "future", "L1")).toBeUndefined();
    expect(adapter.fetchPassage(policy.id, policy.revision, "L0")).toBeUndefined();
    expect(adapter.search("inspection", [policy.id, denied.id])).toEqual([]);
    permit = false;
    expect(adapter.list()).toEqual([]);
    expect(adapter.resolve(policy.id)).toBeUndefined();
    expect(adapter.fetchPassage(policy.id, policy.revision, "L1")).toBeUndefined();
    expect(adapter.search("inspection", [policy.id])).toEqual([]);
    expect(adapter.check(hit)).toBe("unavailable");
    adapter.forget(policy.id);
    permit = true;
    expect(adapter.list()).toEqual([]);
    const next = open({ ...packet, sources: [{ ...row, revision: "B" }] })!;
    expect(next.check(hit)).toBe("stale");
  });

  it("prefers an origin to its copies while retaining contrary evidence", () => {
    const original = { ...policy, text: statement };
    const reprint = { ...original, id: "a", lineage: original.id, text: "Inspection is required quarterly. Reprint" };
    const contrary = { ...procedure, text: "Inspection is required monthly." };
    const hits = retrieveEvidence("inspection", [reprint, original, contrary]);
    expect(hits.map(hit => hit.sourceId)).toEqual([original.id, contrary.id]);
  });
});

it("keeps an adjacent exception with its clause or omits the clause when over budget", () => {
  expect(retrieveEvidence("quarterly", [policy]).map(hit => hit.quote)).toEqual(policy.text.split("\n"));
  expect(retrieveEvidence("quarterly", [policy], 1)).toEqual([]);
  expect(retrieveEvidence("quarterly", [{ ...policy, text: policy.text + "x".repeat(3000) }])).toEqual([]);
});
