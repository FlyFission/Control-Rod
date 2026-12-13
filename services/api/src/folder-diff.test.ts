import { describe, expect, it } from "vitest";
import { parseNumstat } from "./folder-diff.js";

describe("parseNumstat", () => {
  it("reads counts, a binary file and a name with a tab or newline", () => {
    const raw = Buffer.from("3\t1\tsrc/a.ts\0-\t-\tlogo.png\x001\t0\tweird\tname\nx\0", "utf8");
    expect(parseNumstat(raw)).toEqual([
      { path: "src/a.ts", added: 3, removed: 1 },
      { path: "logo.png", added: null, removed: null },
      { path: "weird\tname\nx", added: 1, removed: 0 },
    ]);
  });
});
