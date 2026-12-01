// Pure, Electron-free crash recovery policy for the desktop renderer process.
// Auto-reloads once per 60-second window; prompts the user on a repeated crash
// within that window so the shell never enters an infinite crash-reload loop.

export const CRASH_RELOAD_WINDOW_MS = 60_000;

export type CrashRecoveryAction = "ignore" | "reload" | "ask";

/**
 * Decide how to respond to a `render-process-gone` event.
 *
 * - `"clean-exit"` is ignored.
 * - First crash (`lastReloadAt === null`) or a crash at least `windowMs` after
 *   the previous automatic reload returns `"reload"`.
 * - Any subsequent crash within `windowMs` returns `"ask"`, handing control to
 *   a native dialog instead of looping reloads.
 */
export function crashRecoveryAction(
  reason: string,
  now: number,
  lastReloadAt: number | null,
  windowMs: number = CRASH_RELOAD_WINDOW_MS,
): CrashRecoveryAction {
  if (reason === "clean-exit") {
    return "ignore";
  }
  if (lastReloadAt === null || now - lastReloadAt >= windowMs) {
    return "reload";
  }
  return "ask";
}
