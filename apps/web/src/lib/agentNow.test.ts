// QA finding (Dec 11): with Codex used up, Grok checked every card, but the prompt bar and project settings still
// said "checked by Codex". These pin what each screen now says beside the chosen agent.
import { describe, expect, it } from "vitest";
import { agentNowNote } from "./agentNow.js";

const at = () => "1:43 PM";
const used = [{ agent: "codex", until: "2026-12-11T18:43:00Z" }];

describe("what happens now to work for a chosen agent", () => {
  it("a used-up checker is stood in for until it resets", () => {
    expect(agentNowNote("codex", "checker", used, [], at)).toBe("Codex's usage limit is used up until 1:43 PM, so another agent checks new work until then.");
  });

  it("a used-up author makes new cards wait, as the claim does", () => {
    expect(agentNowNote("codex", "author", used, [], at)).toBe("Codex's usage limit is used up until 1:43 PM, so new cards wait until then.");
  });

  it("a chosen agent that isn't ready is stood in for", () => {
    const runtimes = [{ runtime: "grok", ready: false, login_checked: true, reason: "too old" }];
    expect(agentNowNote("grok", "checker", undefined, runtimes, at)).toBe("Grok isn't ready, so another agent checks new work for now.");
    expect(agentNowNote("grok", "author", undefined, runtimes, at)).toBe("Grok isn't ready, so another agent writes new cards for now.");
  });

  it("says nothing when the chosen agent can take the work", () => {
    expect(agentNowNote("claude", "checker", used, [{ runtime: "claude", ready: true, login_checked: true }], at)).toBeUndefined();
    expect(agentNowNote("agy", "checker", undefined, undefined, at)).toBeUndefined();
  });
});
