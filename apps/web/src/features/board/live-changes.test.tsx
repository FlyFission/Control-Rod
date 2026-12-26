import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Run } from "../../api/types.js";
import { api } from "../../api/client.js";
import { LiveChanges } from "./LiveChanges.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const run = { id: "R-1", role: "author", status: "running", label: "Editing files" } as unknown as Run;
const counts = { run_id: "R-1", base: "a".repeat(40), files: [{ path: "a.ts", added: 3, removed: 1 }, { path: "b.ts", added: 1, removed: 0 }], added: 4, removed: 1 };
const show = () => render(<QueryClientProvider client={new QueryClient()}><LiveChanges packageId="P-1" run={run} /></QueryClientProvider>);

describe("changes so far (#382)", () => {
  it("says how much changed, and shows the diff on a press", async () => {
    const spy = vi.spyOn(api, "folderDiff").mockImplementation(async (_id, full) =>
      full ? { ...counts, text: "diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-old\n+new\n" } : counts);
    show();
    expect(await screen.findByText(/Changes so far: 2 files/)).toBeTruthy();
    expect(spy).toHaveBeenCalledTimes(1);
    await userEvent.setup().click(screen.getByRole("button", { name: "See the changes" }));
    expect(await screen.findByText("new")).toBeTruthy();
    expect(spy).toHaveBeenLastCalledWith("P-1", true);
  });

  it("shows nothing for no change, an earlier run, or a card with no folder", async () => {
    for (const answer of [{ ...counts, files: [] }, { ...counts, run_id: "R-0" }]) {
      vi.spyOn(api, "folderDiff").mockResolvedValue(answer);
      const { container } = show();
      await new Promise((r) => setTimeout(r, 20));
      expect(container.textContent).toBe("");
      cleanup();
    }
    vi.spyOn(api, "folderDiff").mockRejectedValue(new Error("409"));
    const { container } = show();
    await new Promise((r) => setTimeout(r, 20));
    expect(container.textContent).toBe("");
  });
});
