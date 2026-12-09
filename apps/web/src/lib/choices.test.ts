import { describe, expect, it } from "vitest";
import { choicesOutput, parseChoices, wrongChoiceNote } from "./choices.js";

describe("the agent's choices", () => {
  it("reads at most three, clipped, with what changes if wrong", () => {
    const body = JSON.stringify({
      choices: [
        { choice: "Used a 100 ft setback", if_wrong: "The north line moves" },
        { choice: "  Kept the old table  " },
        { choice: "" },
        "not an object",
        { choice: "Third" },
        { choice: "Fourth is dropped" },
      ],
    });
    expect(parseChoices(body)).toEqual([
      { choice: "Used a 100 ft setback", ifWrong: "The north line moves" },
      { choice: "Kept the old table" },
      { choice: "Third" },
    ]);
  });

  it("shows nothing for a file that is not a list of choices", () => {
    expect(parseChoices("not json")).toEqual([]);
    expect(parseChoices(JSON.stringify({ choices: "x" }))).toEqual([]);
    expect(parseChoices("null")).toEqual([]);
  });

  it("finds the file at the top level only, and words the send-back note", () => {
    expect(choicesOutput([{ path: "work/CHOICES.json" }, { path: "./CHOICES.json" }])).toEqual({ path: "./CHOICES.json" });
    expect(choicesOutput([{ path: "work/CHOICES.json" }])).toBeUndefined();
    expect(wrongChoiceNote({ choice: "Used X" })).toBe('This choice is wrong: "Used X". ');
  });
});
