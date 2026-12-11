// The team address: the one HTTPS address a team reaches this machine's Control Rod by (docs/team.md).
// Saved once in Control Rod's folder, so the command line and the desktop app start with it every time.
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const teamAddressPath = (home) => join(home, "team-address");

/** The address as an origin (`https://host[:port]`), or an error in words. Only HTTPS, since passkeys need it off localhost. */
export function parseTeamAddress(raw) {
  let u;
  try {
    u = new URL(String(raw).trim());
  } catch {
    return { error: "That is not a web address. Use the HTTPS address your proxy printed, for example https://studio.example.ts.net" };
  }
  if (u.protocol !== "https:") return { error: "The team address must start with https://, since passkeys only work over HTTPS away from localhost." };
  if (u.username || u.password) return { error: "The team address cannot carry a user name or password." };
  if ((u.pathname !== "/" && u.pathname !== "") || u.search || u.hash) return { error: "Use the address alone, with no path after the host name." };
  if (u.hostname === "localhost" || u.hostname.endsWith(".localhost")) return { error: "localhost is already served without a team address." };
  return { origin: u.origin };
}

/** The saved address, or undefined when none is saved or the file does not hold a valid one. */
export function readTeamAddress(home) {
  let raw;
  try {
    raw = readFileSync(teamAddressPath(home), "utf8");
  } catch {
    return undefined;
  }
  return parseTeamAddress(raw).origin;
}

export function saveTeamAddress(home, origin) {
  writeFileSync(teamAddressPath(home), `${origin}\n`, { mode: 0o600 });
}

export function clearTeamAddress(home) {
  rmSync(teamAddressPath(home), { force: true });
}

/**
 * Applies the saved address to this process's environment before anything reads it: the address the
 * app accepts writes and passkeys from, and passkeys on for everyone. Settings already in the
 * environment win. Returns the address in use, if any.
 */
export function applyTeamAddress(home, env = process.env) {
  if (env.CONTROLROD_ORIGIN) return undefined;
  const origin = readTeamAddress(home);
  if (!origin) return undefined;
  env.CONTROLROD_ORIGIN = origin;
  env.CONTROLROD_PASSKEYS ??= "on";
  return origin;
}
