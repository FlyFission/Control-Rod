// First run in the desktop window: the window cannot create a passkey, so it opens the default browser
// on this Mac at the setup page with the one-time setup code in the address fragment (never a query
// string, never sent to a host), then waits until the person has registered and signs the window in.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isLoopback } from "./sign-in.js";

type Fetch = typeof fetch;

/** A setup code is 16 letters or digits, with or without dashes (the server writes AB12-CD34-EF56-7890). */
const SHAPE = /^[A-Za-z0-9]{4}(-?[A-Za-z0-9]{4}){3}$/;

/** The setup code the local Control Rod wrote for this person, or undefined when there is none. Never logged. */
export function readSetupCode(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const path = join(env.CONTROLROD_HOME || join(homedir(), ".controlrod"), "setup-code");
  try {
    const code = readFileSync(path, "utf8").trim();
    return SHAPE.test(code) ? code : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The address to open in the browser: the setup page on `baseUrl` with the code (and, when known, the
 * person's name) in the fragment. Undefined when `baseUrl` is not this Mac. Without a code, the plain
 * address: the page then asks for the code itself.
 */
export function setupUrl(baseUrl: string, code?: string, name?: string): string | undefined {
  if (!isLoopback(baseUrl)) return undefined;
  const target = new URL("/", baseUrl);
  if (code && SHAPE.test(code)) {
    const parts = [`setup=${encodeURIComponent(code)}`];
    const clean = name?.trim().slice(0, 60);
    if (clean) parts.push(`name=${encodeURIComponent(clean)}`);
    target.hash = parts.join("&");
  }
  return target.toString();
}

/** True when Control Rod on `baseUrl` reports a registered first person. */
export async function isRegistered(baseUrl: string, fetchImpl: Fetch = fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(new URL("/auth/session", baseUrl), { headers: { accept: "application/json" }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return false;
    return ((await res.json()) as { registered?: unknown }).registered === true;
  } catch {
    return false;
  }
}

export interface WaitOptions {
  /** Asks whether the first person has registered. */
  check: () => Promise<boolean>;
  /** True once the window is gone or this wait was replaced: stop at once. */
  stopped: () => boolean;
  onRegistered: () => void;
  intervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** Polls until registered (then calls onRegistered once) or stopped. */
export async function waitForRegistration({ check, stopped, onRegistered, intervalMs = 2000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }: WaitOptions): Promise<void> {
  while (!stopped()) {
    await sleep(intervalMs);
    if (stopped()) return;
    if (await check()) {
      onRegistered();
      return;
    }
  }
}
