// The desktop window signs itself in the way `controlrod open` signs a browser in: the terminal
// token on this Mac asks the local Control Rod for a one-time code, and the window opens with it in
// the address fragment. The page trades the code for a session (apps/web/src/lib/sign-in-link.ts).
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

type Fetch = typeof fetch;

/** A path inside Control Rod: one leading slash. Anything else is the home page. */
export function safeRoute(route: unknown): string {
  return typeof route === "string" && route.startsWith("/") && !route.startsWith("//") ? route : "/";
}

export function isLoopback(baseUrl: string): boolean {
  try {
    const h = new URL(baseUrl).hostname;
    return h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]";
  } catch {
    return false;
  }
}

/** The terminal token, when this Mac has one. Never logged. */
export function readCliToken(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const path = join(env.CONTROLROD_HOME || join(homedir(), ".controlrod"), "cli.token");
  try {
    return existsSync(path) ? readFileSync(path, "utf8").trim() || undefined : undefined;
  } catch {
    return undefined;
  }
}

/** True when the cookies this window holds are a live session on `baseUrl`. */
export async function hasSession(baseUrl: string, cookieHeader: string, fetchImpl: Fetch = fetch): Promise<boolean> {
  if (!cookieHeader) return false;
  try {
    const res = await fetchImpl(new URL("/auth/session", baseUrl), { headers: { cookie: cookieHeader, accept: "application/json" }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return false;
    return ((await res.json()) as { signed_in?: unknown }).signed_in === true;
  } catch {
    return false;
  }
}

/**
 * `route` on `baseUrl` carrying a fresh one-time sign-in code, or undefined when there is no token,
 * the address is not this Mac, or Control Rod would not give one. Before anyone is set up, Control
 * Rod answers with the setup code in the fragment instead (`#setup=`), so the window opens on the
 * setup page with the code filled in and the person only types a name.
 */
export async function signInUrl(baseUrl: string, route: unknown, token = readCliToken(), fetchImpl: Fetch = fetch): Promise<string | undefined> {
  if (!token || !isLoopback(baseUrl)) return undefined;
  try {
    const res = await fetchImpl(new URL("/auth/cli/sign-in-link", baseUrl), {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return undefined;
    const { url } = (await res.json()) as { url?: unknown };
    const found = typeof url === "string" ? /#(signin|setup)=([A-Za-z0-9_-]+)$/.exec(url) : null;
    if (!found) return undefined;
    const target = new URL(found[1] === "setup" ? "/" : safeRoute(route), baseUrl);
    target.hash = `${found[1]}=${found[2]}`;
    return target.toString();
  } catch {
    return undefined;
  }
}
