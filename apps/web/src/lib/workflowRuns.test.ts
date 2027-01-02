import { describe, expect, it } from "vitest";
import { addStage, assignAgentToStage, buildPresetSpec } from "./workflowSpec.js";
import { previewRuns, skillChanges } from "./workflowRuns.js";

const spec = buildPresetSpec("superpowers", "light", "start-and-merge");

describe("workflow run preview", () => {
  it("joins adjacent planning stages by runtime including the default seat, but keeps later handoffs", () => {
    const named = assignAgentToStage(spec, "plan", "anthropic");
    expect(previewRuns(named, "claude").map(r => r.role)).toEqual(["intake", "author", "pre-check"]);
    expect(previewRuns(named, null).filter(r => r.role === "intake")).toHaveLength(2);
    const split = assignAgentToStage(named, "brainstorm", "codex");
    const three = addStage(split, { label: "Basis" }, 0);
    expect(previewRuns(three, "claude").map(r => [r.agent, r.stages.map(s => s.label)])).toEqual([
      [null, ["Basis"]], ["codex", ["Brainstorm"]], ["anthropic", ["Plan"]],
      [null, ["Author"]], [null, ["Check"]],
    ]);
    expect(previewRuns(three, "claude", true).filter(r => r.role === "intake")).toHaveLength(1);
  });

  it("uses the first explicit skill choice across an author run and shows competing requests", () => {
    const draft = addStage(structuredClone(spec), { label: "Finish" });
    const author = draft.stages.find(s => s.role === "author")!;
    author.skills[1] = { ...author.skills[1]!, agent: "codex" };
    const run = previewRuns(assignAgentToStage(draft, "finish", "grok"), "claude").find(r => r.role === "author")!;
    expect(run.agent).toBe("codex");
    expect(run.stages.map(s => s.label)).toEqual(["Author", "Finish"]);
    expect(run.overrides).toEqual(["grok"]);
  });
});

describe("recorded skill changes", () => {
  const a = { lane: "one", skill: "check", digest: "abc", commit: "1234567a", forked: false, agent: null };
  const b = { ...a, lane: "two" };
  it("keeps duplicates and reports full version changes even when short commits match", () => {
    const changes = skillChanges([a, a, b], [a, { ...a, digest: "changed", commit: "1234567b", agent: "codex" }]);
    expect(changes).toEqual(["one/check · commit, digest, agent preference", "Removed two/check"]);
  });
  it("separates order changes from additions and flags changes to a fork", () => {
    expect(skillChanges([a, b], [b, a])).toEqual(["Skill order changed"]);
    expect(skillChanges([a], [b, { ...a, forked: true }])).toEqual(["Added two/check", "one/check · fork status"]);
    expect(skillChanges([a], [a])).toEqual([]);
  });
});
