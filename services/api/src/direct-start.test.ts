import { describe, expect, it } from "vitest";
import { directPackage, simpleChange, taskText } from "./direct-start.js";

describe("simple asks (#376)", () => {
  it("reads one change to make as simple", () => {
    for (const t of ["Add a health check", "please fix the login redirect", "Rename the Setup tab to Settings", "Fix #475", "Update the README\n\nMention the new install step."])
      expect(simpleChange(t), t).toBe(true);
  });
  it("sends questions, lists of tasks, vague asks and long requests to intake", () => {
    for (const t of ["", "How does the sweep work?", "Is the cache safe", "Fix the build, then why is CI slow?", "Fix these\n- the login page\n- the logout page",
      "1. add a test\n2. add docs", "The build is slow", "Login is broken", "Add " + "x".repeat(2001)])
      expect(simpleChange(t), t).toBe(false);
  });
  it("drops only a tag header", () => {
    expect(taskText("[mode:software] [project-id:P1] [repo:a/b]\n\nAdd a test")).toBe("Add a test");
    expect(taskText("Add a test\nmore")).toBe("Add a test\nmore");
  });
  it("drafts one quick software package from the request", () => {
    const p = directPackage("ABC-1", "Add a test\n\nfor the sweep", "P1", "internal", ["issue.md"]);
    expect(p).toMatchObject({ id: "ABC-1", title: "Add a test", project: "P1", data_lane: "internal", rigor_mode: "quick", objective: "Add a test\n\nfor the sweep" });
    expect(p.design_inputs.map((d: { doc: string }) => d.doc)).toEqual(["request", "attachment:issue.md"]);
    expect(directPackage("X-1", "Add " + "y".repeat(200), "P1", "internal", []).title.length).toBeLessThanOrEqual(120);
  });
});
