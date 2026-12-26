import { describe, expect, it } from "vitest";
import { planInLine, planStep, planStepText } from "./planStep.js";

const claudeTodos = (todos: { content: string; status: string; activeForm?: string }[]) =>
  JSON.stringify({ type: "assistant", message: { content: [{ type: "tool_use", id: "t1", name: "TodoWrite", input: { todos } }] } });

const codexTodos = (items: { text: string; completed: boolean }[], type = "item.updated") =>
  JSON.stringify({ type, item: { id: "item_3", type: "todo_list", items } });

const opencodeTodos = (todos: { content: string; status: string }[]) =>
  JSON.stringify({ type: "tool_use", part: { type: "tool", tool: "todowrite", state: { status: "completed", input: { todos } } } });

describe("planStep", () => {
  it("reads Claude Code's TodoWrite and says the step being worked on in its active words", () => {
    const lines = [
      claudeTodos([
        { content: "Read the code", status: "completed", activeForm: "Reading the code" },
        { content: "Write tests", status: "in_progress", activeForm: "Writing tests" },
        { content: "Fix the bug", status: "pending", activeForm: "Fixing the bug" },
      ]),
    ];
    expect(planStep(lines)).toEqual({ step: 2, total: 3, text: "Writing tests" });
    expect(planStepText(planStep(lines)!)).toBe("Step 2 of 3: Writing tests");
  });

  it("reads Codex's todo list: the first open item is the one being worked on", () => {
    const lines = [codexTodos([{ text: "Plan", completed: true }, { text: "Build", completed: false }, { text: "Ship", completed: false }])];
    expect(planStep(lines)).toEqual({ step: 2, total: 3, text: "Build" });
  });

  it("reads opencode's todowrite", () => {
    expect(planStep([opencodeTodos([{ content: "One", status: "completed" }, { content: "Two", status: "in_progress" }])])).toEqual({ step: 2, total: 2, text: "Two" });
  });

  it("uses the newest plan in the log, not the first", () => {
    const lines = [
      claudeTodos([{ content: "A", status: "in_progress" }, { content: "B", status: "pending" }]),
      '{"type":"assistant","message":{"content":[{"type":"text","text":"working"}]}}',
      claudeTodos([{ content: "A", status: "completed" }, { content: "B", status: "in_progress" }]),
      '{"type":"user","message":{"content":[{"type":"tool_result","content":"ok"}]}}',
    ];
    expect(planStep(lines)?.step).toBe(2);
  });

  it("says when every step is done", () => {
    const p = planStep([codexTodos([{ text: "a", completed: true }, { text: "b", completed: true }], "item.completed")])!;
    expect(planStepText(p)).toBe("All 2 steps done");
  });

  it("shows nothing for a run that wrote no plan, a cut line, or text that only mentions todos", () => {
    expect(planStep(['{"type":"assistant","message":{"content":[{"type":"text","text":"I will update the todo list"}]}}'])).toBeUndefined();
    expect(planStep(['{"type":"assistant","message":{"content":[{"type":"tool_use","name":"TodoWrite","input":{"todos":[{"content":"x","sta'])).toBeUndefined();
    expect(planStep(["plain text todo line"])).toBeUndefined();
    expect(planStep([])).toBeUndefined();
  });

  it("ignores a todos field that is not a list of steps", () => {
    expect(planInLine('{"todos":"none"}')).toBeUndefined();
    expect(planInLine('{"todos":[{"content":"no status"}]}')).toBeUndefined();
  });

  it("keeps the line short", () => {
    const long = "word ".repeat(40);
    const text = planStepText({ step: 1, total: 4, text: long });
    expect(text.length).toBeLessThanOrEqual("Step 1 of 4: ".length + 80);
    expect(text.endsWith("…")).toBe(true);
  });
});
