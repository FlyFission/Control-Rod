/**
 * Idempotent shutdown coordinator for the control plane. Ensures graceful stops and fatal
 * crashes (`uncaughtException`, `unhandledRejection`) run cleanup at most once (closing the
 * HTTP server, database pools, and embedded Postgres so no child process is orphaned) and
 * always exit within a bounded timeout even if cleanup stalls.
 */
export interface ShutdownOptions {
  /** Runs resource teardown (close app, close DB pools, stop embedded Postgres). */
  cleanup: () => Promise<void>;
  /** Called to terminate the process with the given exit code. Defaults to `process.exit`. */
  exit?: (code: number) => void;
  /** Called to log fatal error details or timeout notices. Defaults to `console.error`. */
  logError?: (message: string, error?: unknown) => void;
  /** Maximum milliseconds to wait for cleanup before forcing exit. Defaults to 10_000. */
  timeoutMs?: number;
}

export type FatalErrorSource = "uncaughtException" | "unhandledRejection";

export interface ShutdownController {
  /** True once any shutdown (graceful or fatal) has begun. */
  readonly stopping: boolean;
  /** Runs cleanup once and exits with `exitCode` (default 0). */
  shutdown: (exitCode?: number) => Promise<void>;
  /** Logs a fatal error and runs cleanup once, exiting with code 1. */
  onFatalError: (source: FatalErrorSource, error: unknown) => Promise<void>;
}

export function createShutdownController(options: ShutdownOptions): ShutdownController {
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const logError =
    options.logError ??
    ((message: string, error?: unknown) => {
      if (error === undefined) console.error(message);
      else console.error(message, error);
    });
  const timeoutMs = options.timeoutMs ?? 10_000;

  let stopping = false;
  let inFlight: Promise<void> | null = null;

  const shutdown = (exitCode = 0): Promise<void> => {
    if (inFlight) return inFlight;
    stopping = true;
    inFlight = new Promise<void>((resolve) => {
      let finished = false;
      const finish = (code: number) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        exit(code);
        resolve();
      };
      const timer = setTimeout(() => {
        logError(`Shutdown timed out after ${timeoutMs}ms; forcing exit (${exitCode}).`);
        finish(exitCode);
      }, timeoutMs);
      timer.unref();
      let cleanupPromise: Promise<void>;
      try {
        cleanupPromise = Promise.resolve(options.cleanup());
      } catch (error) {
        cleanupPromise = Promise.reject(error);
      }
      cleanupPromise
        .catch((error: unknown) => {
          logError("Error during shutdown cleanup:", error);
        })
        .finally(() => {
          finish(exitCode);
        });
    });
    return inFlight;
  };

  const onFatalError = (source: FatalErrorSource, error: unknown): Promise<void> => {
    logError(`Fatal ${source}; shutting down control plane:`, error);
    return shutdown(1);
  };

  return {
    get stopping() {
      return stopping;
    },
    shutdown,
    onFatalError,
  };
}
