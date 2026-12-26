// Secrets the launcher hands the control plane in a private file rather than its environment
// (scripts/lib/stack-env.mjs): on macOS any program the same person runs can read another
// program's start-up environment. The file is read once at start and removed; the values stay in
// this module, never in process.env, so the programs the control plane starts do not inherit them.
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const handed = new Map<string, string>();
const maskOnly: string[] = [];

const LAUNCH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Reads and removes this start's own <home>/stack-secrets-<launch>.json, if its launch wrote one
 * (scripts/lib/stack-env.mjs names the launch in CONTROLROD_STACK_LAUNCH). Files other launches
 * wrote are never read.
 */
export function loadStackSecrets(home: string): void {
  const launch = process.env.CONTROLROD_STACK_LAUNCH ?? "";
  if (!LAUNCH_ID.test(launch)) return;
  const path = join(home, `stack-secrets-${launch}.json`);
  try {
    const got: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (got && typeof got === "object") {
      for (const [k, v] of Object.entries(got)) {
        if (k === "mask" && Array.isArray(v)) maskOnly.push(...v.filter((x): x is string => typeof x === "string" && x.length > 0));
        // A database address counts only when this start asked for an external database.
        else if (k.startsWith("CONTROLROD_") && process.env.CONTROLROD_EXTERNAL_DATABASE !== "1") continue;
        else if (typeof v === "string" && v) handed.set(k, v);
      }
    }
  } catch {
    // None was handed over: the values, if any, are in the environment as before.
  } finally {
    rmSync(path, { force: true });
  }
}

/** A secret handed over at start, else the environment's value. */
export function stackSecret(name: string): string | undefined {
  return handed.get(name) ?? (process.env[name] || undefined);
}

/** Every value handed over, for run logs to hide like the environment's secrets. */
export function handedSecretValues(): string[] {
  return [...handed.values(), ...maskOnly];
}
