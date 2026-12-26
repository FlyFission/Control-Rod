import { randomUUID } from "node:crypto";
import type { Db, Tx } from "./db/index.js";
import type { Actor } from "./events.js";
import { Refusal } from "./refusal.js";
import { mayBeSameRuntime, vendorFamilies } from "./vendor-families.js";
import { getObject, recordObject, transition } from "./workbench.js";

/**
 * Runtime qualification and pins (workbench specification 21; plan task 2.5). The daemon's probe
 * reports each runtime's executable by resolved path and SHA-256; every change is recorded as a
 * RuntimeProbe. An administrator pins an artifact for a runtime and role with a passkey; a pin
 * names a version a passing probe saw, so a failed update keeps the previous pin. A run whose role
 * has a pin launches exactly that artifact (the daemon checks the digest before launch, and the
 * claim never offers a runtime whose installed artifact differs). Rollback restores the previous
 * pin, also signed. Unpinned runtimes still launch by digest: the artifact the last probe saw.
 */

const ROLES = ["intake", "author", "pre-check"] as const;
/**
 * Runtimes an organization can pin. Antigravity, Grok CLI and OpenCode joined with their
 * confinement (change records agy-seat, grok-seat, grok-seat-linux, opencode-seat).
 */
export const PINNABLE = ["claude", "codex", "agy", "grok", "opencode"];

/**
 * Runtimes the daemon can start confined, in the order an unspecified author seat is filled. The
 * claim offers no other runtime a daemon lists. The fake runtime is added where tests use it.
 */
export const RUNNABLE = ["claude", "codex", "agy", "grok", "opencode"];

/** Order for an unspecified checker seat. */
export const CHECKER_ORDER = ["codex", "claude", "agy", "grok"];

/**
 * The test-only fake runtime is claimed and picked only where CONTROLROD_ALLOW_FAKE=1, the switch
 * the daemon already needs before it offers it. Read on each call, so a test can turn it on or off.
 * Only the runtime named "fake" is gated: every other name is judged by the lists above.
 */
export function fakeAllowed(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.CONTROLROD_ALLOW_FAKE === "1";
}

/** The list, with the fake runtime after it only where it is switched on. */
export function withFake(list: readonly string[]): string[] {
  return fakeAllowed() ? [...list, "fake"] : [...list];
}

/**
 * Runtimes Control Rod seats on its own as the author in a repository checkout. Antigravity cannot
 * author there: its file tools can only be fenced for a workspace outside the home folder (change
 * record agy-seat).
 */
export const CHECKOUT_AUTHORS = ["claude", "codex", "fake"];

/**
 * Runtimes that author in a checkout only when the card, its workflow, its column or its project
 * picks them (issue #384): Grok CLI and OpenCode work in a checkout behind their bridge's fence,
 * with the checkout's Git folders read-only. They join automatic seating once a real
 * linked-worktree run has passed on each fence.
 */
export const CHECKOUT_AUTHORS_WHEN_PICKED = ["grok", "opencode"];

/** The runtimes that may author in a checkout for a card whose picked author is `picked`. */
export function checkoutAuthorsFor(picked: string): string[] {
  return CHECKOUT_AUTHORS_WHEN_PICKED.includes(picked) ? [...CHECKOUT_AUTHORS, picked] : CHECKOUT_AUTHORS;
}

/**
 * The model vendor each runtime always reaches, from the one table in models.json
 * (vendor-families.ts). OpenCode is absent on purpose: it can serve any vendor's
 * model, so the runtime alone does not name a family.
 */
export const RUNTIME_FAMILIES: Readonly<Record<string, string>> = vendorFamilies();

/** True only when both runtimes have a known family and the families differ: the kernel's rule. Unknown fails closed. */
export function distinctFamily(authorRuntime: string, checkerRuntime: string): boolean {
  return !mayBeSameRuntime(authorRuntime, checkerRuntime);
}

/**
 * O6 quorum check: every checker must belong to a distinct vendor family from the author,
 * and `safety` grade requires at least 2 distinct checker families (2-of-2 quorum).
 */
export function verifyO6CheckerQuorum(
  authorRuntime: string,
  checkerRuntimes: readonly string[],
  grade: string,
): { ok: boolean; reason?: string } {
  const distinctCheckers = new Set<string>();
  for (const cr of checkerRuntimes) {
    if (!distinctFamily(authorRuntime, cr)) {
      return { ok: false, reason: `Checker ${cr} shares vendor family with author ${authorRuntime}` };
    }
    distinctCheckers.add(RUNTIME_FAMILIES[cr]!);
  }
  const required = grade.trim().toLowerCase() === "safety" ? 2 : 1;
  if (distinctCheckers.size < required) {
    return {
      ok: false,
      reason: `Grade ${grade} requires ${required} distinct checker vendor families, got ${distinctCheckers.size}`,
    };
  }
  return { ok: true };
}

export interface ProbeArtifact { path: string; digest: { algorithm: "sha256"; value: string } }

/* eslint-disable @typescript-eslint/no-explicit-any -- records are validated JSON */
type Json = any;

/** Records a RuntimeProbe whenever a runtime's artifact, version or readiness changes. */
export async function recordProbes(c: Tx, statuses: { runtime: string; ready: boolean; version?: string; reason?: string; login_checked: boolean; artifact?: ProbeArtifact }[]) {
  for (const s of statuses) {
    if (!s.artifact || !PINNABLE.includes(s.runtime)) continue;
    const last = (await c.query<{ body: Json }>(
      "select body from runtime_probes where body->>'runtime' = $1 order by body->>'observed_at' desc limit 1", [s.runtime])).rows[0]?.body;
    const outcome = s.ready ? "pass" : "fail";
    if (last && last.artifact_digest.value === s.artifact.digest.value && last.outcome === outcome && last.version === (s.version ?? "")) continue;
    const org = (await c.query<{ id: string }>("select tenancy_sole_org() as id")).rows[0]!.id;
    await recordObject(c, "runtime_probe", {
      id: `rpb_${randomUUID().replaceAll("-", "").slice(0, 20)}`, org_id: org, runtime: s.runtime, artifact_digest: s.artifact.digest,
      version: s.version ?? "", auth_state: s.login_checked ? (s.ready ? "signed-in" : "signed-out") : "unknown", outcome,
      detail: (s.reason ?? (s.ready ? "ready" : "not ready")).slice(0, 300), observed_at: new Date().toISOString(),
    } as never, { kind: "agent", id: "daemon" });
  }
}

/** The active pin for a runtime and role, if one exists. */
export async function activePin(q: Db | Tx, runtime: string, role: string): Promise<Json | null> {
  const r = await q.query<{ body: Json }>(
    "select body from runtime_pins where body->>'runtime' = $1 and body->>'role' = $2 and body->>'status' = 'active' limit 1", [runtime, role]);
  return r.rows[0]?.body ?? null;
}

function rolesFor(role: unknown): string[] {
  if (role === undefined) return [...ROLES];
  if (typeof role !== "string" || !(ROLES as readonly string[]).includes(role)) throw new Refusal(400, "invalid", "role must be intake, author or pre-check");
  return [role];
}

/** Makes one artifact version the active pin for each role, retiring what was active. */
async function setPins(c: Tx, orgId: string, runtime: string, roles: string[], version: Json, actor: Actor, reason: string) {
  const pins: Json[] = [];
  for (const role of roles) {
    const current = await activePin(c, runtime, role);
    if (current?.artifact_digest.value === version.artifact_digest.value) { pins.push(current); continue; }
    if (current) await transition(c, "runtime_pin", current.id, "retired", actor, reason);
    const pin = { id: `pin_${randomUUID().replaceAll("-", "").slice(0, 20)}`, org_id: orgId, role, runtime, artifact_version_id: version.id,
      artifact_digest: version.artifact_digest, status: "active" };
    await recordObject(c, "runtime_pin", pin as never, actor);
    pins.push(pin);
  }
  return pins;
}

/**
 * Pins a probed artifact (admin command runtime.pin). Only a version a passing probe saw can be
 * pinned, so a broken update never replaces a working pin.
 */
export async function pinRuntime(c: Tx, orgId: string, p: Json, actor: Actor) {
  const runtime = String(p.runtime ?? "");
  if (!PINNABLE.includes(runtime)) throw new Refusal(400, "invalid", `runtime must be one of ${PINNABLE.join(", ")}`);
  const digest = String(p.artifact_digest ?? "");
  if (!/^[0-9a-f]{64}$/.test(digest)) throw new Refusal(400, "invalid", "artifact_digest must be a SHA-256 in hex");
  const roles = rolesFor(p.role);
  const probes = await c.query<{ body: Json }>(
    "select body from runtime_probes where body->>'runtime' = $1 and body->'artifact_digest'->>'value' = $2 and body->>'outcome' = 'pass' order by body->>'observed_at' desc",
    [runtime, digest]);
  if (!probes.rows.length) throw new Refusal(409, "artifact-not-qualified", "No passing probe has seen this artifact; a daemon must probe it ready before it can be pinned");
  const versionId = `rav_${digest.slice(0, 32)}`;
  let version = await getObject<Json>(c, "runtime_artifact_version", versionId);
  if (!version) {
    version = { id: versionId, org_id: orgId, runtime, version: probes.rows[0]!.body.version, artifact_digest: { algorithm: "sha256", value: digest },
      install_path: String(p.install_path ?? "reported by the daemon's probe").slice(0, 500), probe_ids: probes.rows.slice(0, 20).map((r) => r.body.id) };
    await recordObject(c, "runtime_artifact_version", version as never, actor);
  }
  return setPins(c, orgId, runtime, roles, version, actor, `pinned ${runtime} ${String(version.version)}`);
}

/** The pin a rollback would restore for a runtime and role: the latest retired pin of a different artifact. */
export async function rollbackTarget(q: Db | Tx, runtime: string, role: string, current: Json): Promise<Json | null> {
  return (await q.query<{ body: Json }>(
    `select body from runtime_pins where body->>'runtime' = $1 and body->>'role' = $2 and body->>'status' = 'retired'
       and body->'artifact_digest'->>'value' <> $3 and body->>'org_id' = $4 order by recorded_at desc, body->>'id' desc limit 1`,
    [runtime, role, current.artifact_digest.value, current.org_id])).rows[0]?.body ?? null;
}

/**
 * Restores, for each role named, the artifact pinned before the current one (admin command
 * runtime.rollback). The signed payload names, per role, the artifact pinned now and the one to
 * restore, as the screen showed them; if either has changed since, nothing is rolled back. Every role
 * is restored in the one transaction, or none is.
 */
export async function rollbackRuntime(c: Tx, orgId: string, p: Json, actor: Actor) {
  const runtime = String(p.runtime ?? "");
  if (!PINNABLE.includes(runtime)) throw new Refusal(400, "invalid", `runtime must be one of ${PINNABLE.join(", ")}`);
  const roles = Array.isArray(p.roles) ? p.roles : [];
  const hex = (v: unknown) => typeof v === "string" && /^[0-9a-f]{64}$/.test(v);
  if (!roles.length || roles.some((r: Json) => !r || !hex(r.current) || !hex(r.restore)))
    throw new Refusal(400, "invalid", "roles must list each role with the artifact pinned now (current) and the one to restore (restore)");
  // Every entry names its role: an unnamed one must never fall back to some default role.
  if (roles.some((r: Json) => typeof r.role !== "string" || !(ROLES as readonly string[]).includes(r.role)))
    throw new Refusal(400, "invalid", "each rollback names its role: intake, author or pre-check");
  const named: string[] = roles.map((r: Json) => r.role);
  if (new Set(named).size !== named.length) throw new Refusal(400, "invalid", "each role is named once");
  const out: Json[] = [];
  for (const [i, role] of named.entries()) {
    const current = await activePin(c, runtime, role);
    if (!current || current.org_id !== orgId) throw new Refusal(409, "no-pin", `Nothing is pinned for ${runtime} ${role}`);
    const prev = await rollbackTarget(c, runtime, role, current);
    if (!prev) throw new Refusal(409, "no-previous-pin", `There is no earlier pin for ${runtime} ${role} to roll back to`);
    // What was signed is what happens: the pins must still be the ones the screen showed.
    if (current.artifact_digest.value !== roles[i].current || prev.artifact_digest.value !== roles[i].restore)
      throw new Refusal(409, "pin-changed", `The ${runtime} ${role} pins changed since you looked; review them again before rolling back`);
    const version = await getObject<Json>(c, "runtime_artifact_version", prev.artifact_version_id);
    out.push(...await setPins(c, orgId, runtime, [role], version, actor, `rolled back ${runtime} ${role}`));
  }
  return out;
}
