import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { CLAIM_PROTOCOL, claimProtocolRefusal } from "../src/work.js";

const repo = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const schemas = join(repo, "spec", "generated", "json-schema");

/** The Job schema and every schema it refers to, as one digest: what a daemon must be able to read. */
function jobSchemaDigest(): string {
  const seen = new Map<string, string>();
  const walk = (name: string) => {
    if (seen.has(name)) return;
    const text = readFileSync(join(schemas, name), "utf8");
    seen.set(name, text);
    for (const m of text.matchAll(/"\$ref":\s*"([^"#]+)/g)) walk(m[1]!);
  };
  walk("Job.json");
  const h = createHash("sha256");
  for (const k of [...seen.keys()].sort()) h.update(`${k}\n${seen.get(k)}\n`);
  return h.digest("hex");
}

/**
 * The Job a claim hands out, pinned to the claim protocol version (review DMN-4). When this fails the
 * Job schema changed: if a daemon of the current version could now get a job it cannot read (its
 * schema refuses fields it does not know), raise CLAIM_PROTOCOL in work.ts and ClaimProtocol in
 * daemon/internal/runner/client.go together. Either way, record the new digest here.
 */
const PINNED: Record<number, string> = {
  // Repinned after main added reasoning_effort and the practice fields to the Job. Version 1 stays:
  // reasoning_effort goes only to a daemon that sends supports_reasoning_effort, and practice work
  // only to a daemon that offers a practice runtime, so a version 1 daemon never sees either.
  // Repinned again when Run gained the optional tests record (change record machine-gate). Version 1
  // stays: the server writes tests onto a run at its completion, and a Job carries only a queued run,
  // so no daemon is handed a Job with it.
  // Repinned when FailureKind gained env-baseline and TestRun the optional baseline record (change
  // record baseline-first-gate). Version 1 stays for the same reason: both are written onto a run at
  // its end, and a Job carries only a queued run, so no daemon is handed a Job with either.
  // Repinned when FailureKind and waiting_cause gained service-outage and Run the optional
  // retry_after (change record outage-retry). Version 1 stays: the kind is written at a run's end,
  // and the claim removes the hold and its time before the Job is built.
  // Repinned when FailureKind gained usage-limit (change record agent-usage-limits). Version 1 stays:
  // the kind is written at a run's end, never on a queued run.
  1: "051a4430b05615a6d8def7ead7f5b6cf7ea8b44d781c063da594763b4c94cb05",
};

describe("claim protocol", () => {
  it("pins the Job schema to the protocol version", () => {
    expect(PINNED[CLAIM_PROTOCOL], "no digest recorded for this claim protocol").toBeDefined();
    expect(jobSchemaDigest()).toBe(PINNED[CLAIM_PROTOCOL]);
  });

  it("is the version the daemon speaks", () => {
    const client = readFileSync(join(repo, "daemon", "internal", "runner", "client.go"), "utf8");
    expect(/const ClaimProtocol = (\d+)/.exec(client)?.[1]).toBe(String(CLAIM_PROTOCOL));
  });

  it("lets a daemon that sends no version claim as version 1, and refuses anything older or malformed", () => {
    expect(claimProtocolRefusal(CLAIM_PROTOCOL)).toBeNull();
    expect(claimProtocolRefusal(CLAIM_PROTOCOL + 1)).toBeNull();
    // An absent version is 1: refused only once the server needs more.
    expect(claimProtocolRefusal(undefined) === null).toBe(CLAIM_PROTOCOL === 1);
    for (const bad of [0, -1, 1.5, "1", null]) expect(claimProtocolRefusal(bad)?.code).toBe("daemon-outdated");
  });
});
