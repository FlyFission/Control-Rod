import { describe, expect, it, vi } from "vitest";
import { QuitGuard } from "./quit-guard.js";

describe("QuitGuard", () => {
  it("passes quit through immediately when there are no active runs", () => {
    const showConfirmDialog = vi.fn();
    const doQuit = vi.fn();
    const guard = new QuitGuard({ getActiveRunCount: () => 0, showConfirmDialog, doQuit });

    expect(guard.handleBeforeQuit()).toBe(false);
    expect(showConfirmDialog).not.toHaveBeenCalled();
    expect(doQuit).not.toHaveBeenCalled();
  });

  it("blocks quit and passes run count to dialog; calls nothing on Cancel", async () => {
    let resolveDialog!: (v: { response: number }) => void;
    const dialogPromise = new Promise<{ response: number }>((r) => {
      resolveDialog = r;
    });
    const showConfirmDialog = vi.fn(() => dialogPromise);
    const doQuit = vi.fn();
    const guard = new QuitGuard({ getActiveRunCount: () => 2, showConfirmDialog, doQuit });

    expect(guard.handleBeforeQuit()).toBe(true);
    expect(showConfirmDialog).toHaveBeenCalledWith(2);

    resolveDialog({ response: 0 }); // Cancel
    await dialogPromise;
    await Promise.resolve();

    expect(doQuit).not.toHaveBeenCalled();
  });

  it("blocks quit, calls doQuit on Quit confirmation, and skips re-prompt on subsequent quit", async () => {
    let resolveDialog!: (v: { response: number }) => void;
    const dialogPromise = new Promise<{ response: number }>((r) => {
      resolveDialog = r;
    });
    const showConfirmDialog = vi.fn(() => dialogPromise);
    const doQuit = vi.fn();
    const guard = new QuitGuard({ getActiveRunCount: () => 1, showConfirmDialog, doQuit });

    expect(guard.handleBeforeQuit()).toBe(true);

    resolveDialog({ response: 1 }); // Quit
    await dialogPromise;
    await Promise.resolve();

    expect(doQuit).toHaveBeenCalledOnce();

    // Confirmed quit must not prompt again (no double-exit)
    expect(guard.handleBeforeQuit()).toBe(false);
    expect(showConfirmDialog).toHaveBeenCalledOnce();
  });

  it("does not prompt when run count drops to zero between quit attempts", async () => {
    let count = 2;
    let resolveDialog!: (v: { response: number }) => void;
    const dialogPromise = new Promise<{ response: number }>((r) => {
      resolveDialog = r;
    });
    const showConfirmDialog = vi.fn(() => dialogPromise);
    const guard = new QuitGuard({ getActiveRunCount: () => count, showConfirmDialog, doQuit: vi.fn() });

    // First attempt: active runs — dialog appears
    expect(guard.handleBeforeQuit()).toBe(true);

    // User cancels
    resolveDialog({ response: 0 });
    await dialogPromise;
    await Promise.resolve();

    // The last run finishes
    count = 0;

    // Second quit attempt: no active runs — no dialog
    expect(guard.handleBeforeQuit()).toBe(false);
    expect(showConfirmDialog).toHaveBeenCalledOnce();
  });
});
