import { describe, expect, it } from "vitest";
import { NO_AGENT_HOLD, parseRuntimeStatus } from "../src/work.js";

/** #443: the practice runtimes the daemon reports must reach the board, or it says no agent is ready while practice agents run. */
describe("runtime status", () => {
  it("keeps the practice runtimes the daemon reports", () => {
    const list = parseRuntimeStatus([
      { runtime: "practice", ready: true, login_checked: true },
      { runtime: "practice-check", ready: true, login_checked: true },
      { runtime: "not-a-runtime", ready: true },
    ]);
    expect(list.map((r) => r.runtime)).toEqual(["practice", "practice-check"]);
    expect(list.every((r) => r.ready)).toBe(true);
  });

  it("holds intake with one cause and one next step when nothing is on offer", () => {
    expect(NO_AGENT_HOLD).toContain("No agent is ready");
    expect(NO_AGENT_HOLD).toContain("Open Setup");
    expect(NO_AGENT_HOLD).not.toMatch(/lane admits/);
  });
});
