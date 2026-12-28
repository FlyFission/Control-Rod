import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { compareTables, readTable, type CellDependency } from "../src/chat/revision.js";

const policy = {
  id: "policy",
  title: "Synthetic inspection schedule",
  revision: "A",
  authority: "Example",
  text: "Asset\tInterval\tDuration [min]\r\nPump\tquarterly\t015.00\r\nFan\tmonthly\t30\r\n",
};
const digest = (text: string) => createHash("sha256").update(text).digest("hex");
const allow = () => true;
const next = { ...policy, revision: "B", text: policy.text.replace("quarterly", "monthly") };

function links(): CellDependency[] {
  const table = readTable(policy, allow)!;
  return table.map((cell, i) => ({
    cellId: cell.id,
    claimId: "claim" + i,
    blockId: "block" + i,
    proposalId: "held" + i,
  }));
}

it("keeps exact TSV fields, pinned header, original scale, case and one-based coordinates", () => {
  const table = readTable(policy, allow)!;
  expect(table).toHaveLength(4);
  expect(table[1]).toMatchObject({
    sourceId: "policy",
    revision: "A",
    rowKey: "Pump",
    header: "Duration [min]",
    unit: "min",
    row: 2,
    column: 3,
    locator: "R2C3",
    quote: "015.00",
    digest: digest(policy.text),
    excerptDigest: digest("015.00"),
  });
  expect(table[0]?.unit).toBeNull();
  expect(readTable(policy, allow)).toEqual(table);
  expect(readTable({ ...policy, text: "Key\tUnit [kPa]\na\t 01.00 " }, allow)?.[0]?.quote).toBe(" 01.00 ");
});

it("marks only affected claims, blocks and proposals for review and never rewrites prior evidence", () => {
  const before = Object.freeze({ ...policy });
  const result = compareTables(before, next, links(), allow)!;
  expect(result.changes).toHaveLength(1);
  expect(result.changes[0]).toMatchObject({
    kind: "changed",
    before: { quote: "quarterly" },
    after: { quote: "monthly" },
  });
  expect(result.affected).toEqual({ claims: ["claim0"], blocks: ["block0"], proposals: ["held0"] });
  expect(result.relocations).toHaveLength(3);
  expect(before.text).toContain("quarterly");
  expect(compareTables(before, next, links(), allow, "hypothesis")?.kind).toBe("hypothesis");
});

it("tracks unit-only changes, new and removed rows, and moved values without matching by position", () => {
  const revised = { ...next, text: "Asset\tInterval\tDuration [h]\nFan\tmonthly\t30\nValve\tweekly\t30" };
  const result = compareTables(policy, revised, links(), allow)!;
  expect(result.changes.map((change) => change.kind).sort()).toEqual([
    "added",
    "added",
    "changed",
    "removed",
    "removed",
  ]);
  expect(result.affected.claims).toEqual(["claim0", "claim1", "claim3"]);
  expect(result.relocations[0]).toMatchObject({ before: { locator: "R3C2" }, after: { locator: "R2C2" } });
  expect(result.changes.find((change) => change.kind === "changed")).toMatchObject({
    before: { unit: "min" },
    after: { unit: "h" },
  });
});

it("refuses malformed, ambiguous, unreadable and unpinned comparisons", () => {
  for (const text of [
    "",
    "asset,interval\na,weekly",
    "Asset\tValue\na",
    "Asset\tValue\na\t\n",
    "Asset\tValue\na\t1\na\t2",
    "Asset\tValue [kg]\tValue [g]\na\t1\t2",
    "Asset\tMass []\na\t1",
    'Asset\tValue\na\t"split\ncell"',
    "Asset\tValue\na\tvalue\0",
    "Asset\tValue\na\t" + "x".repeat(2049),
  ]) {
    expect(readTable({ ...policy, text }, allow)).toBeNull();
  }
  expect(readTable(policy, () => false)).toBeNull();
  expect(compareTables(policy, next, links(), (_id, revision) => revision !== "B")).toBeNull();
  expect(compareTables(policy, { ...next, revision: "A" }, links(), allow)).toBeNull();
  expect(compareTables(policy, { ...next, id: "other" }, links(), allow)).toBeNull();
  expect(compareTables(policy, next, [{ ...links()[0]!, cellId: "foreign" }], allow)).toBeNull();
});

it("invalidates shared claims transitively without invalidating an unrelated claim", () => {
  const dependencies = links();
  dependencies[1]!.claimId = "claim0";
  dependencies[2]!.blockId = "block1";
  const result = compareTables(policy, next, dependencies, allow)!;
  expect(result.invalidatedCells).toEqual([dependencies[0]!.cellId]);
  expect(result.affected).toEqual({
    claims: ["claim0"],
    blocks: ["block0", "block1"],
    proposals: ["held0", "held1", "held2"],
  });
  const renewal = compareTables(policy, { ...policy, revision: "B" }, dependencies, allow)!;
  expect(renewal.changes).toEqual([]);
  expect(renewal.affected).toEqual({ claims: [], blocks: [], proposals: [] });
  expect(renewal.relocations[0]?.before.id).not.toEqual(renewal.relocations[0]?.after.id);
  const effective = compareTables(policy, { ...policy, revision: "B", date: "2025-10-01" }, dependencies, allow)!;
  expect(effective.invalidatedCells).toHaveLength(4);
});

it("rejects a blank overflow row instead of silently returning a partial table", () => {
  const prefix = "Key\tStatus\n" + Array.from({ length: 2000 }, (_, n) => n + "\tok\n").join("");
  expect(readTable({ ...policy, text: prefix }, allow)).toHaveLength(2000);
  expect(readTable({ ...policy, text: prefix + "\nextra\tvalue" }, allow)).toBeNull();
});
