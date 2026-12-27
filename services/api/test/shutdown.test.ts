import { describe, expect, it, vi } from "vitest";
import { createShutdownController } from "../src/shutdown.js";

describe("createShutdownController", () => {
  it("runs cleanup once and exits with code 1 on fatal errors (idempotent across concurrent calls)", async () => {
    let releaseCleanup!: () => void;
    const cleanup = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          releaseCleanup = resolve;
        }),
    );
    const exit = vi.fn();
    const logError = vi.fn();

    const controller = createShutdownController({ cleanup, exit, logError, timeoutMs: 1_000 });
    expect(controller.stopping).toBe(false);

    const firstError = new Error("boom");
    const secondError = new Error("unhandled");

    const p1 = controller.onFatalError("uncaughtException", firstError);
    const p2 = controller.onFatalError("unhandledRejection", secondError);

    expect(controller.stopping).toBe(true);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(exit).not.toHaveBeenCalled();

    releaseCleanup();
    await Promise.all([p1, p2]);

    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
    expect(logError).toHaveBeenCalledWith("Fatal uncaughtException; shutting down control plane:", firstError);
    expect(logError).toHaveBeenCalledWith("Fatal unhandledRejection; shutting down control plane:", secondError);
  });

  it("still exits with code 1 if cleanup rejects", async () => {
    const cleanupError = new Error("pg stop failed");
    const cleanup = vi.fn(async () => {
      throw cleanupError;
    });
    const exit = vi.fn();
    const logError = vi.fn();

    const controller = createShutdownController({ cleanup, exit, logError, timeoutMs: 1_000 });
    await controller.onFatalError("unhandledRejection", new Error("request failed"));

    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
    expect(logError).toHaveBeenCalledWith("Error during shutdown cleanup:", cleanupError);
  });

  it("forces exit after timeoutMs if cleanup hangs, and never calls exit twice", async () => {
    let resolveLate!: () => void;
    const cleanup = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveLate = resolve;
        }),
    );
    const exit = vi.fn();
    const logError = vi.fn();

    const controller = createShutdownController({ cleanup, exit, logError, timeoutMs: 25 });
    await controller.onFatalError("uncaughtException", new Error("wedged"));

    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(1);
    expect(logError).toHaveBeenCalledWith("Shutdown timed out after 25ms; forcing exit (1).");

    // Late completion after timeout must not invoke exit again.
    resolveLate();
    await new Promise((r) => setTimeout(r, 10));
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it("exits with code 0 on graceful shutdown and ignores subsequent fatal calls", async () => {
    const cleanup = vi.fn(async () => undefined);
    const exit = vi.fn();
    const logError = vi.fn();

    const controller = createShutdownController({ cleanup, exit, logError, timeoutMs: 1_000 });
    await controller.shutdown(0);
    await controller.onFatalError("unhandledRejection", new Error("late rejection"));

    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });
});
