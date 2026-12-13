import { afterEach, describe, expect, it } from "vitest";
import { type DiffComment, NOTE_MAX, commentPlace, composeNote, mergeNote, readComments, writeComments } from "./diffComments.js";

afterEach(() => sessionStorage.clear());

const c = (path: string, line: number, text: string, side: "new" | "old" = "new", code = "const x = 1;"): DiffComment => ({ path, side, line, code, text });

describe("line comments become one send-back note", () => {
  it("lists each comment in file and line order with the quoted line", () => {
    const note = composeNote([c("src/b.ts", 3, "Use a constant"), c("src/a.ts", 9, "Check for null"), c("src/a.ts", 2, "Wrong name", "old", "let y")]);
    expect(note).toBe(
      [
        "Please fix these, from my comments on the change:",
        "1. src/a.ts removed line 2 (`let y`): Wrong name",
        "2. src/a.ts line 9 (`const x = 1;`): Check for null",
        "3. src/b.ts line 3 (`const x = 1;`): Use a constant",
      ].join("\n"),
    );
  });

  it("says 'this' for one comment and leaves out an empty quote", () => {
    expect(composeNote([c("a.md", 1, "Typo", "new", "   ")])).toBe("Please fix this, from my comment on the change:\n1. a.md line 1: Typo");
  });

  it("stays under the API's note limit and counts what did not fit", () => {
    const many = Array.from({ length: 40 }, (_, i) => c(`src/file-${String(i).padStart(2, "0")}.ts`, i + 1, "x".repeat(90)));
    const note = composeNote(many);
    expect(note.length).toBeLessThanOrEqual(NOTE_MAX);
    expect(note).toMatch(/…and \d+ more comments that did not fit\.$/);
  });

  it("names a removed line as removed", () => {
    expect(commentPlace({ path: "x.go", side: "old", line: 4 })).toBe("x.go removed line 4");
  });

  it("keeps comments per card and version in this tab, and drops bad entries", () => {
    writeComments("P-1", 2, [c("a.ts", 1, "One")]);
    expect(readComments("P-1", 2)).toHaveLength(1);
    expect(readComments("P-1", 3)).toHaveLength(0);
    sessionStorage.setItem("cr.diff-comments.P-1.4", JSON.stringify([{ path: "a" }, c("b.ts", 2, "ok")]));
    expect(readComments("P-1", 4)).toEqual([c("b.ts", 2, "ok")]);
    writeComments("P-1", 2, []);
    expect(sessionStorage.getItem("cr.diff-comments.P-1.2")).toBeNull();
  });
});

describe("mergeNote", () => {
  const c: DiffComment = { path: "a.ts", side: "new", line: 1, code: "", text: "x" };
  const c2: DiffComment = { ...c, line: 2, text: "y" };
  const note = composeNote([c]);
  it("keeps what the person already wrote and adds the comments after it", () => {
    expect(mergeNote("Also rename the flag.", [c])?.note).toBe(`Also rename the flag.\n\n${note}`);
  });
  it("swaps only the note it wrote last, keeping text typed before and after it", () => {
    const box = `Mine.\n\n${note}\n\nAnd run the slow tests.`;
    const out = mergeNote(box, [c, c2], note);
    expect(out?.note).toBe(`Mine.\n\n${composeNote([c, c2])}\n\nAnd run the slow tests.`);
    expect(out?.written).toBe(composeNote([c, c2]));
  });
  it("adds after the person's text when its last note was edited away", () => {
    expect(mergeNote("Rewritten by hand.", [c], note)?.note).toBe(`Rewritten by hand.\n\n${note}`);
  });
  it("uses the note alone when the box is empty", () => {
    expect(mergeNote("  ", [c])).toEqual({ note, written: note });
  });
  it("keeps the person's words when the comments would not all fit", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ ...c, line: i + 1, text: "z".repeat(500) }));
    const mine = "m".repeat(430);
    const out = mergeNote(mine, many)!;
    expect(out.note.startsWith(mine)).toBe(true);
    expect(out.note.length).toBeLessThanOrEqual(NOTE_MAX);
    expect(out.note).toMatch(/more comments? that did not fit/);
  });
  it("gives no note when the person's own note leaves no room", () => {
    expect(mergeNote("m".repeat(NOTE_MAX - 50), [c])).toBeNull();
  });
});

describe("composeNote first item", () => {
  it("cuts a first comment that alone is too long", () => {
    const c = { path: "a.ts", side: "new" as const, line: 1, code: "", text: "y".repeat(500) };
    const out = composeNote([c], 200);
    expect(out.length).toBeLessThanOrEqual(200);
    expect(out.endsWith("…")).toBe(true);
  });
});
