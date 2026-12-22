// QA finding (Dec 11): with Codex used up, Grok checked every card, but the prompt bar and project settings still
// said "checked by Codex". These pin what each screen now says beside the chosen agent, matching the claim.
import { describe, expect, it } from "vitest";
import { agentNowNote, pairNowNote } from "./agentNow.js";

const at = () => "1:43 PM";
const used = [{ agent: "codex", until: "2026-12-11T18:43:00Z" }];
const st = (runtime: string, ready: boolean) => ({ runtime, ready, login_checked: true });

describe("what happens now to work for a chosen agent", () => {
  it("a used-up checker is stood in for when another agent is ready, and waits when none is", () => {
    expect(agentNowNote("codex", "checker", used, [st("codex", true), st("claude", true), st("grok", true)], "claude", at)).toBe(
      "Codex's usage limit is used up until 1:43 PM, so another agent checks new work until then.",
    );
    // Only the author's own agent is left: the check waits for the reset.
    expect(agentNowNote("codex", "checker", used, [st("codex", true), st("claude", true)], "claude", at)).toBe(
      "Codex's usage limit is used up until 1:43 PM, and no other agent is ready, so checks wait until then.",
    );
  });

  it("a ready, used-up author makes new cards wait, as the claim does", () => {
    expect(agentNowNote("codex", "author", used, [st("codex", true), st("claude", true)], undefined, at)).toBe("Codex's usage limit is used up until 1:43 PM, so new cards wait until then.");
  });

  it("an author that isn't ready is stood in for, even when it is also used up, or cards wait when nobody can", () => {
    expect(agentNowNote("codex", "author", used, [st("codex", false), st("claude", true)], undefined, at)).toBe("Codex isn't ready, so another agent writes new cards for now.");
    expect(agentNowNote("codex", "author", undefined, [st("codex", false)], undefined, at)).toBe("Codex isn't ready, so new cards wait until an agent is ready.");
  });

  it("the practice agents stand in for nobody", () => {
    const practice = [st("claude", false), st("codex", false), st("practice", true), st("practice-check", true)];
    expect(agentNowNote("claude", "author", undefined, practice, undefined, at)).toBe("Claude Code isn't ready, so new cards wait until an agent is ready.");
    expect(agentNowNote("codex", "checker", undefined, practice, "claude", at)).toBe("Codex isn't ready, so checks wait until an agent is ready.");
  });

  it("a checker that isn't ready is stood in for only by an agent other than the author", () => {
    expect(agentNowNote("grok", "checker", undefined, [st("grok", false), st("claude", true), st("codex", true)], "claude", at)).toBe("Grok isn't ready, so another agent checks new work for now.");
    expect(agentNowNote("grok", "checker", undefined, [st("grok", false), st("claude", true)], "claude", at)).toBe("Grok isn't ready, so checks wait until an agent is ready.");
  });

  it("says nothing when the chosen agent can take the work, and shows both notes when both apply", () => {
    expect(agentNowNote("claude", "checker", used, [st("claude", true)], "codex", at)).toBeUndefined();
    expect(agentNowNote("agy", "checker", undefined, undefined, undefined, at)).toBeUndefined();
    const note = (a: string, role: "author" | "checker", partner?: string) =>
      agentNowNote(a, role, [{ agent: "claude", until: "x" }, ...used], [st("claude", true), st("codex", true), st("grok", true)], partner, at);
    expect(pairNowNote(note, "claude", "codex")).toBe(
      "Claude Code's usage limit is used up until 1:43 PM, so new cards wait until then. Codex's usage limit is used up until 1:43 PM, so another agent checks new work until then.",
    );
  });
});
