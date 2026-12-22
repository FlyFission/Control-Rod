// Secrets the launcher hands the control plane in a private file rather than its environment
// (scripts/lib/stack-env.mjs): on macOS any program the same person runs can read another
// program's start-up environment. The file is read once at start and removed; the values stay in
// this module, never in process.env, so the programs the control plane starts do not inherit them.
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const handed = new Map<string, string>();
const maskOnly: string[] = [];

/** Reads and removes <home>/stack-secrets.json, if the launcher wrote one. */
export function loadStackSecrets(home: string): void {
  const path = join(home, "stack-secrets.json");
  try {
    const got: unknown = JSON.parse(readFileSync(path, "utf8"));
    // Only the file this start's own launch wrote (scripts/lib/stack-env.mjs): one an earlier launch
    // left behind is removed unread.
    const launch = process.env.CONTROLROD_STACK_LAUNCH;
    if (got && typeof got === "object" && launch && (got as Record<string, unknown>).CONTROLROD_STACK_LAUNCH === launch) {
      for (const [k, v] of Object.entries(got)) {
        if (k === "CONTROLROD_STACK_LAUNCH") continue;
        if (k === "mask" && Array.isArray(v)) maskOnly.push(...v.filter((x): x is string => typeof x === "string" && x.length > 0));
        // A database address counts only when this start asked for an external database: a file left by
        // an earlier start that never reached the control plane must not point this one at that database.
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
