import { api } from "../api/client.js";

/**
 * A security key signs from the terminal wherever a passkey signs (`controlrod sign`, wave 5). While a
 * step waits for a signature and the person has a security key added, the page asks the app every
 * second whether the terminal has signed this prompt, and shows how to do it. The server checks the
 * answer in full when the page sends it, exactly as it checks a passkey answer.
 */

export interface TerminalWait {
  /** Whether the browser's passkey window is also open for this step. */
  passkey: boolean;
  stop: () => void;
}

let current: TerminalWait | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const terminalWaitStore = {
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  get: () => current,
};

/** Said when the person stops waiting for the terminal: nothing was sent or recorded. */
export const TERMINAL_STOPPED_MESSAGE = "Stopped waiting for your security key. Nothing was recorded.";
/** Said when the prompt ran out before the terminal signed it. */
export const TERMINAL_EXPIRED_MESSAGE = "No signature came from the terminal in time, so nothing was recorded. Start the step again, then run controlrod sign.";

/** The prompt lives 5 minutes on the server; the page stops asking a little before that. */
export const TERMINAL_PATIENCE_MS = 4.5 * 60_000;

type Fetch = (challenge: string) => Promise<{ assertion: Record<string, unknown> } | undefined>;

/**
 * Resolves with the terminal's answer for `challenge`. Rejects when the person stops waiting, when
 * `signal` aborts (the passkey window answered first), or when the prompt runs out.
 */
export function waitForTerminal(
  challenge: string,
  { passkey, signal, pollMs = 1000, patienceMs = TERMINAL_PATIENCE_MS, fetchOne = (c: string) => api.terminalSignature(c) }:
    { passkey: boolean; signal?: AbortSignal; pollMs?: number; patienceMs?: number; fetchOne?: Fetch },
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const started = Date.now();
    const finish = (ok: boolean, v: unknown) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (current === wait) {
        current = null;
        emit();
      }
      if (ok) resolve(v as Record<string, unknown>);
      else reject(v);
    };
    const wait: TerminalWait = { passkey, stop: () => finish(false, new Error(TERMINAL_STOPPED_MESSAGE)) };
    current = wait;
    emit();
    signal?.addEventListener("abort", () => finish(false, new Error(TERMINAL_STOPPED_MESSAGE)), { once: true });
    const tick = async () => {
      if (done) return;
      try {
        const got = await fetchOne(challenge);
        if (got?.assertion) return finish(true, got.assertion);
      } catch {
        // A missed poll is tried again on the next tick.
      }
      if (done) return;
      if (Date.now() - started >= patienceMs) return finish(false, new Error(TERMINAL_EXPIRED_MESSAGE));
      timer = setTimeout(() => void tick(), pollMs);
    };
    void tick();
  });
}
