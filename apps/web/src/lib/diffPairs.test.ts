import { describe, expect, it } from "vitest";
import type { DiffLine } from "./diff.js";
import { pairDiffLines } from "./diffPairs.js";

describe("pairDiffLines", () => {
  it("returns an empty array for empty input", () => {
    expect(pairDiffLines([])).toEqual([]);
  });

  it("places context lines on both left and right with matching indices", () => {
    const lines: DiffLine[] = [
      { kind: "ctx", oldNo: 1, newNo: 1, text: "alpha" },
      { kind: "ctx", oldNo: 2, newNo: 2, text: "beta" },
    ];
    const rows = pairDiffLines(lines);
    expect(rows).toEqual([
      { left: lines[0], right: lines[0], leftIndex: 0, rightIndex: 0 },
      { left: lines[1], right: lines[1], leftIndex: 1, rightIndex: 1 },
    ]);
  });

  it("places pure adds on the right side only", () => {
    const lines: DiffLine[] = [
      { kind: "add", newNo: 1, text: "one" },
      { kind: "add", newNo: 2, text: "two" },
    ];
    const rows = pairDiffLines(lines);
    expect(rows).toEqual([
      { left: undefined, right: lines[0], leftIndex: undefined, rightIndex: 0 },
      { left: undefined, right: lines[1], leftIndex: undefined, rightIndex: 1 },
    ]);
  });

  it("places pure deletes on the left side only", () => {
    const lines: DiffLine[] = [
      { kind: "del", oldNo: 1, text: "gone 1" },
      { kind: "del", oldNo: 2, text: "gone 2" },
    ];
    const rows = pairDiffLines(lines);
    expect(rows).toEqual([
      { left: lines[0], right: undefined, leftIndex: 0, rightIndex: undefined },
      { left: lines[1], right: undefined, leftIndex: 1, rightIndex: undefined },
    ]);
  });

  it("zips symmetric and asymmetric del+add replace blocks", () => {
    const lines: DiffLine[] = [
      { kind: "ctx", oldNo: 1, newNo: 1, text: "head" },
      { kind: "del", oldNo: 2, text: "old 1" },
      { kind: "del", oldNo: 3, text: "old 2" },
      { kind: "del", oldNo: 4, text: "old 3" },
      { kind: "add", newNo: 2, text: "new 1" },
      { kind: "ctx", oldNo: 5, newNo: 3, text: "mid" },
      { kind: "del", oldNo: 6, text: "old 4" },
      { kind: "add", newNo: 4, text: "new 2" },
      { kind: "add", newNo: 5, text: "new 3" },
    ];
    const rows = pairDiffLines(lines);
    expect(rows).toEqual([
      { left: lines[0], right: lines[0], leftIndex: 0, rightIndex: 0 },
      { left: lines[1], right: lines[4], leftIndex: 1, rightIndex: 4 },
      { left: lines[2], right: undefined, leftIndex: 2, rightIndex: undefined },
      { left: lines[3], right: undefined, leftIndex: 3, rightIndex: undefined },
      { left: lines[5], right: lines[5], leftIndex: 5, rightIndex: 5 },
      { left: lines[6], right: lines[7], leftIndex: 6, rightIndex: 7 },
      { left: undefined, right: lines[8], leftIndex: undefined, rightIndex: 8 },
    ]);
  });

  it("emits no-newline notes as dedicated note rows without dropping adjacent lines", () => {
    const lines: DiffLine[] = [
      { kind: "del", oldNo: 1, text: "before" },
      { kind: "note", text: "No newline at end of file" },
      { kind: "add", newNo: 1, text: "after" },
      { kind: "note", text: "No newline at end of file" },
    ];
    const rows = pairDiffLines(lines);
    expect(rows).toEqual([
      { left: lines[0], right: undefined, leftIndex: 0, rightIndex: undefined },
      { note: lines[1], noteIndex: 1 },
      { left: undefined, right: lines[2], leftIndex: undefined, rightIndex: 2 },
      { note: lines[3], noteIndex: 3 },
    ]);
  });
});
