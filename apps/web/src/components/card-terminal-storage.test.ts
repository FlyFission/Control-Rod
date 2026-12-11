// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";

describe("card terminal storage", () => {
  it("keeps no typed command line in browser storage, and clears what earlier versions kept", async () => {
    sessionStorage.setItem("controlrod.terminal.last.T-1", JSON.stringify({ text: "mysql -p hunter2", at: 1 }));
    sessionStorage.setItem("controlrod.other", "kept");
    vi.resetModules();
    await import("./CardTerminal.js");
    expect(sessionStorage.getItem("controlrod.terminal.last.T-1")).toBeNull();
    expect(sessionStorage.getItem("controlrod.other")).toBe("kept");
  });
});
