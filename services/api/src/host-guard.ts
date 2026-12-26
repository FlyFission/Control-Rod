import { isIPv4, isIPv6 } from "node:net";

const FORBIDDEN_HOST_CHARS = /[\x00-\x1f\x7f\s@/?#\\,*]/;
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const PORT_PATTERN = /^[1-9]\d{0,4}$/;

function isValidPort(portStr: string): boolean {
  if (!PORT_PATTERN.test(portStr)) return false;
  const port = Number(portStr);
  return port >= 1 && port <= 65535;
}

function isValidHostname(host: string): boolean {
  if (host.length === 0 || host.length > 253) return false;
  const labels = host.split(".");
  return labels.every((label) => DNS_LABEL.test(label));
}

function normalizeAllowedToken(raw: string): string | undefined {
  const token = raw.trim();
  if (!token || token.includes("*") || /[\x00-\x1f\x7f\s@\\]/.test(token)) return undefined;

  if (/^https?:\/\//i.test(token)) {
    try {
      const u = new URL(token);
      if (u.username || u.password) return undefined;
      const h = u.hostname.toLowerCase();
      if (h.startsWith("[") && h.endsWith("]")) {
        const inner = h.slice(1, -1);
        return isIPv6(inner) ? inner : undefined;
      }
      if (isIPv4(h) || isValidHostname(h)) return h;
      return undefined;
    } catch {
      return undefined;
    }
  }

  if (/[/?#]/.test(token)) return undefined;

  if (token.startsWith("[")) {
    const closeIdx = token.indexOf("]");
    if (closeIdx === -1) return undefined;
    const inner = token.slice(1, closeIdx).toLowerCase();
    const rest = token.slice(closeIdx + 1);
    if (rest.length > 0 && (!rest.startsWith(":") || !isValidPort(rest.slice(1)))) return undefined;
    return isIPv6(inner) ? inner : undefined;
  }

  if (token.includes("[") || token.includes("]")) return undefined;

  const colonIdx = token.indexOf(":");
  let rawHost = token;
  if (colonIdx !== -1) {
    if (token.indexOf(":", colonIdx + 1) !== -1) return undefined;
    rawHost = token.slice(0, colonIdx);
    const portStr = token.slice(colonIdx + 1);
    if (!isValidPort(portStr)) return undefined;
  }

  const host = rawHost.toLowerCase();
  if (isIPv4(host) || isValidHostname(host)) return host;
  return undefined;
}

function normalizeOrigin(raw: string): string | undefined {
  const token = raw.trim();
  if (!token || token.includes("*") || /[\x00-\x1f\x7f\s\\]/.test(token)) return undefined;
  try {
    const u = new URL(token);
    if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
    if (u.username || u.password) return undefined;
    const h = u.hostname.toLowerCase();
    if (h.startsWith("[") && h.endsWith("]")) {
      const inner = h.slice(1, -1);
      return isIPv6(inner) ? inner : undefined;
    }
    if (isIPv4(h) || isValidHostname(h)) return h;
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * Extracts a normalized set of allowed hostnames from configured origins and an optional
 * comma-separated `CONTROLROD_ALLOWED_HOSTS` environment variable. Wildcards (`*`) and
 * malformed entries are ignored.
 */
export function extractAllowedHosts(origins: Iterable<string>, envValue?: string): Set<string> {
  const allowed = new Set<string>();

  for (const origin of origins) {
    const normalized = normalizeOrigin(origin);
    if (normalized) allowed.add(normalized);
  }

  if (envValue) {
    for (const part of envValue.split(",")) {
      const normalized = normalizeAllowedToken(part);
      if (normalized) allowed.add(normalized);
    }
  }

  return allowed;
}

/**
 * Validates an HTTP `Host` header against DNS rebinding and host-header injection attacks.
 * Allows loopback (`localhost`, `*.localhost`), valid IPv4/IPv6 literals, and explicitly
 * configured hostnames in `allowedHosts`.
 */
export function isAllowedHostHeader(
  hostHeader: string | undefined,
  allowedHosts: ReadonlySet<string>,
): boolean {
  if (typeof hostHeader !== "string" || hostHeader.length === 0) return false;
  if (FORBIDDEN_HOST_CHARS.test(hostHeader)) return false;

  if (hostHeader.startsWith("[")) {
    const closeIdx = hostHeader.indexOf("]");
    if (closeIdx === -1) return false;
    const inner = hostHeader.slice(1, closeIdx);
    const rest = hostHeader.slice(closeIdx + 1);
    if (rest.length > 0) {
      if (!rest.startsWith(":") || !isValidPort(rest.slice(1))) return false;
    }
    return isIPv6(inner);
  }

  if (hostHeader.includes("[") || hostHeader.includes("]")) return false;

  const colonIdx = hostHeader.indexOf(":");
  let rawHost = hostHeader;
  if (colonIdx !== -1) {
    if (hostHeader.indexOf(":", colonIdx + 1) !== -1) return false;
    rawHost = hostHeader.slice(0, colonIdx);
    const portStr = hostHeader.slice(colonIdx + 1);
    if (!isValidPort(portStr)) return false;
  }

  if (rawHost.length === 0) return false;
  const host = rawHost.toLowerCase();

  if (isIPv4(host)) return true;
  if (host === "localhost") return true;
  if (host.endsWith(".localhost")) {
    const sub = host.slice(0, -".localhost".length);
    return isValidHostname(sub);
  }

  if (!isValidHostname(host)) return false;
  return allowedHosts.has(host);
}

/** Where the Vite dev server runs; it proxies to the API, so its page's origin is let through in development only. */
export const DEV_ORIGIN = "http://localhost:5173";

/** Whether the server was started for web development (`CONTROLROD_DEV=1`); nothing else turns the dev origin on. */
export const isDevServer = (env: NodeJS.ProcessEnv): boolean => env.CONTROLROD_DEV === "1";

/**
 * The origins kept from a list: the Vite dev origin is dropped unless the server runs in development,
 * however it got into the list (as the primary origin or added later), so another local web server on
 * port 5173 cannot write to Control Rod or ask for a passkey as if it were the app. buildApp applies
 * this to the origins both the write check and WebAuthn read.
 */
export function permittedOrigins(origins: readonly string[], env: NodeJS.ProcessEnv): string[] {
  return isDevServer(env) ? [...origins] : origins.filter((o) => o.replace(/\/$/, "") !== DEV_ORIGIN);
}

/** The origins the app may be served from: the primary one, plus the Vite dev origin in development. */
export function appOrigins(primary: string, env: NodeJS.ProcessEnv): string[] {
  return permittedOrigins([primary, DEV_ORIGIN], env);
}

/**
 * The passkey relying party: CONTROLROD_RP_ID when set, else the host of the address the app is served
 * from. A team address (CONTROLROD_ORIGIN=https://studio.example.ts.net) then needs no second setting,
 * and a passkey is never registered for "localhost" while people reach the app by another name, which
 * the browser would refuse.
 */
export function relyingPartyId(origin: string, env: NodeJS.ProcessEnv): string {
  const set = env.CONTROLROD_RP_ID?.trim();
  if (set) return set;
  try {
    return new URL(origin).hostname || "localhost";
  } catch {
    return "localhost";
  }
}
