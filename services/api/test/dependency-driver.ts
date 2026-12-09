import { expect } from "vitest";
import { type DaemonReply, sealDaemonPayload } from "./counted-check.js";
import { type Harness, ORIGIN, type VirtualAuthenticator, daemonHeaders, withClaim } from "./harness.js";

/**
 * Shared set-up for the tests that drive a package through the API as a person and as a daemon:
 * the dependency readiness and orchestration demonstration tests. Pass the harness and cookie as a
 * context object, because both are set in `beforeAll`, after this is called.
 */
export interface DriverContext { h: Harness; cookie: string }

export function makeDriver(ctx: DriverContext, passkey: VirtualAuthenticator) {
  const asOwner = (method: "GET" | "POST", url: string, payload?: unknown) =>
    ctx.h.app.inject({ method, url, headers: { cookie: ctx.cookie, ...(method === "GET" ? {} : { origin: ORIGIN }) }, ...(payload !== undefined ? { payload: payload as object } : {}) });
  const asDaemon = async (url: string, payload: unknown): Promise<DaemonReply> => {
    const body = await sealDaemonPayload(ctx.h.admin, url, withClaim(url, payload as Record<string, unknown>));
    return (await ctx.h.app.inject({ method: "POST", url, headers: daemonHeaders, payload: body })) as DaemonReply;
  };
  /** Signs a decision the way the browser does: options, then the passkey, then the decision. */
  const decide = async (id: string, kind: "release" | "accept", revision = 0) => {
    const options = await asOwner("POST", `/packages/${id}/decisions/options`, { kind, package_revision: revision });
    expect(options.statusCode, options.body).toBe(200);
    return asOwner("POST", `/packages/${id}/decisions`, { kind, package_revision: revision, assertion: passkey.assert(options.json().options) });
  };
  /** Tries a decision without asserting it is allowed: returns the options reply, and the decision reply if options was not refused. */
  const tryDecide = async (id: string, kind: "release" | "accept", revision = 0) => {
    const options = await asOwner("POST", `/packages/${id}/decisions/options`, { kind, package_revision: revision });
    if (options.statusCode !== 200) return options;
    return asOwner("POST", `/packages/${id}/decisions`, { kind, package_revision: revision, assertion: passkey.assert(options.json().options) });
  };
  const status = async (id: string) =>
    (await ctx.h.db.query<{ status: string }>("select status from packages where id = $1 order by revision desc limit 1", [id])).rows[0]!.status;
  const runs = async (id: string) =>
    (await ctx.h.db.query<{ id: string; role: string; status: string }>("select id, role, status from runs where package_id = $1 order by created_at", [id])).rows;
  const figure = async (id: string) => {
    const r = await asOwner("GET", "/office/figures");
    expect(r.statusCode, r.body).toBe(200);
    return (r.json().figures as { package_id: string }[]).find((f) => f.package_id === id);
  };
  return { asOwner, asDaemon, decide, tryDecide, status, runs, figure };
}
