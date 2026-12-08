import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { type DaemonReply, sealDaemonPayload } from "./counted-check.js";
import { type Harness, ORIGIN, VirtualAuthenticator, b64, claims, daemonHeaders, signIn, startHarness, withClaim } from "./harness.js";

/**
 * Issue 126, discovery: what the system does today with a package's `depends_on`, and what an author
 * run can and cannot change in a signed package. Package B depends on package A. Each test name says
 * what the system does, not what the documents say it should do.
 *
 * The tests in this file run in order and share state (packages, runs and A's status carry from one
 * test to the next). Do not run one on its own or reorder them.
 */
let h: Harness;
let cookie: string;
const passkey = new VirtualAuthenticator();
const example = parse(readFileSync(new URL("../../../spec/examples/work-package.hvac-load-calc.yaml", import.meta.url), "utf8"));

beforeAll(async () => {
  h = await startHarness();
  cookie = await signIn(h.app, passkey);
}, 120_000);
afterAll(async () => h?.stop());

const draft = (id: string, extra: object = {}) => ({ ...example, id, revision: 0, status: "draft", data_lane: "internal", design_inputs: [], ...extra });
// Shortcut: drafts are inserted straight into the table, not drafted through intake. These tests pin the
// claim gate and the author-run limits, not how a draft comes to exist.
const insert = (id: string, extra: object = {}) =>
  h.admin.query("insert into packages (id, revision, status, body) values ($1, 0, 'draft', $2)", [id, draft(id, extra)]);
const asOwner = (method: "GET" | "POST", url: string, payload?: unknown) =>
  h.app.inject({ method, url, headers: { cookie, ...(method === "GET" ? {} : { origin: ORIGIN }) }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const asDaemon = async (url: string, payload: unknown): Promise<DaemonReply> => {
  const body = await sealDaemonPayload(h.admin, url, withClaim(url, payload as Record<string, unknown>));
  return (await h.app.inject({ method: "POST", url, headers: daemonHeaders, payload: body })) as DaemonReply;
};
const claim = () => asDaemon("/runner/claim", { runtimes: ["fake"] });
const release = async (id: string) => {
  const options = await asOwner("POST", `/packages/${id}/decisions/options`, { kind: "release", package_revision: 0 });
  expect(options.statusCode, options.body).toBe(200);
  return asOwner("POST", `/packages/${id}/decisions`, { kind: "release", package_revision: 0, assertion: passkey.assert(options.json().options) });
};
const status = async (id: string) => (await h.db.query<{ status: string }>("select status from packages where id = $1 order by revision desc limit 1", [id])).rows[0]!.status;
const runs = async (id: string) =>
  (await h.db.query<{ id: string; role: string; status: string }>("select id, role, status from runs where package_id = $1 order by created_at", [id])).rows;
const figure = async (id: string) => {
  const r = await asOwner("GET", "/office/figures");
  expect(r.statusCode, r.body).toBe(200);
  return (r.json().figures as { package_id: string }[]).find((f) => f.package_id === id);
};

describe("a package that depends on a package that is not accepted", () => {
  it("can be released and its author run queued, because release and queueing do not look at dependencies", async () => {
    await insert("WP-DEP-A");
    await insert("WP-DEP-B", { depends_on: [{ package_id: "WP-DEP-A", reason: "needs its loads" }] });
    expect(await status("WP-DEP-A")).toBe("draft");
    const released = await release("WP-DEP-B");
    expect(released.statusCode, released.body).toBe(201);
    expect(await status("WP-DEP-B")).toBe("released");
    expect(await runs("WP-DEP-B")).toEqual([expect.objectContaining({ role: "author", status: "queued" })]);
  });

  it("shows as a waiting figure that names the package it waits for, while its status and run both read released and queued", async () => {
    expect(await figure("WP-DEP-B")).toMatchObject({
      state: "waiting", place: "interface", cause: "Author run waits for WP-DEP-A to be accepted", cause_key: "deps:author:WP-DEP-A",
    });
    const view = (await asOwner("GET", "/packages/WP-DEP-B")).json();
    expect(view.package).toMatchObject({ status: "released", depends_on: [{ package_id: "WP-DEP-A" }] });
    const list = (await asOwner("GET", "/packages")).json() as { id: string; status: string }[];
    expect(list.find((p) => p.id === "WP-DEP-B")?.status).toBe("released");
    const queued = (await asOwner("GET", "/runs")).json() as { package_id: string; status: string; waiting_reason?: string }[];
    expect(queued.find((r) => r.package_id === "WP-DEP-B")).toMatchObject({ status: "queued" });
    expect(queued.find((r) => r.package_id === "WP-DEP-B")?.waiting_reason).toBeUndefined();
  });

  it("is not handed to a daemon: the claim skips its queued author run and answers with no work", async () => {
    const r = await claim();
    expect(r.statusCode, r.body).toBe(204);
    expect(await status("WP-DEP-B")).toBe("released");
    expect((await runs("WP-DEP-B"))[0]).toMatchObject({ status: "queued" });
  });

  it("is still not handed out while the package it depends on is released or in work but not accepted", async () => {
    // Shortcut: A's status is set by direct SQL. The test pins the claim gate, not how A becomes accepted.
    await h.admin.query("update packages set status = 'in-work' where id = 'WP-DEP-A'");
    expect((await claim()).statusCode).toBe(204);
    await h.admin.query("update packages set status = 'in-verification' where id = 'WP-DEP-A'");
    expect((await claim()).statusCode).toBe(204);
  });

  it("is handed to a daemon, and moves to in-work, once the package it depends on is accepted", async () => {
    await h.admin.query("update packages set status = 'accepted' where id = 'WP-DEP-A'");
    expect(await figure("WP-DEP-B")).toMatchObject({ cause: "Author run queued for a runtime", cause_key: "queue:author" });
    const r = await claim();
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().run).toMatchObject({ package_id: "WP-DEP-B", role: "author" });
    claims.set(r.json().run.id, r.json().claim.token);
    expect(await status("WP-DEP-B")).toBe("in-work");
  });

  it("does not look at dependencies again after the claim: its in-work author run still logs and completes when the package it depends on is no longer accepted", async () => {
    // Shortcut: A is set back by direct SQL; the point is only that nothing rechecks it after the claim.
    await h.admin.query("update packages set status = 'released' where id = 'WP-DEP-A'");
    const run = (await runs("WP-DEP-B"))[0]!;
    expect(run).toMatchObject({ role: "author", status: "running" });
    const logged = await asDaemon(`/runner/runs/${run.id}/log`, { lines: ["{}"], label: "still working" });
    expect(logged.statusCode, logged.body).toBe(200);
    const done = await asDaemon(`/runner/runs/${run.id}/complete`, { status: "succeeded", outputs: [{ name: "report.md", content_base64: b64("# Report") }] });
    expect(done.statusCode, done.body).toBe(200);
    expect(await status("WP-DEP-B")).toBe("in-verification");
    expect(await status("WP-DEP-A")).toBe("released");
  });
});

describe("acceptance and dependencies", () => {
  it("(kernel level only, not through the API route) lets the kernel allow an accept with no dependency information at all: the request has no field for it", async () => {
    // The kernel (the one place that decides whether a decision is allowed) is given only the
    // package's status, the actor, the pre-check outcome and the signature checks. Nothing about
    // package_dependencies reaches it, and dependenciesReady is called only by dispatch and by the
    // job's input lists in work.ts, so acceptance is not gated on what a package depends on.
    const { decide } = await import("../src/kernel.js");
    const out = decide({ status: "in-verification", action: "accept", actor_kind: "human", actor_id: "owner", pre_check: "pass", assertion_verified: true, digest_matches: true });
    expect(out).toMatchObject({ allowed: true, next: "accepted" });
  });
});

describe("the database refuses", () => {
  it("a dependency on a package that does not exist", async () => {
    await expect(insert("WP-DEP-ORPHAN", { depends_on: [{ package_id: "WP-DEP-NOWHERE" }] })).rejects.toMatchObject({ code: "23503" });
  });

  it("a dependency cycle, with no row written for the refused edge", async () => {
    await insert("WP-CYC-A");
    await insert("WP-CYC-B", { depends_on: [{ package_id: "WP-CYC-A" }] });
    await expect(h.admin.query("update packages set body = $1 where id = 'WP-CYC-A'", [draft("WP-CYC-A", { depends_on: [{ package_id: "WP-CYC-B" }] })]))
      .rejects.toMatchObject({ code: "23514" });
    expect((await h.db.query("select 1 from package_dependencies where package_id = 'WP-CYC-A'")).rowCount).toBe(0);
  });
});

describe("an author run on a signed package", () => {
  const forged = ["The pump is never tested", "Anything the author says is fine"];

  it("cannot change its acceptance criteria or its signed body, whatever it sends back", async () => {
    await insert("WP-CRIT");
    expect((await release("WP-CRIT")).statusCode).toBe(201);
    const before = (await h.db.query("select revision, status, body from packages where id = 'WP-CRIT'")).rows;
    const decisions = (await h.db.query("select id, body->'subject_digest' as subject from decisions where package_id = 'WP-CRIT'")).rows;
    expect(before[0].body.acceptance_criteria).toEqual(example.acceptance_criteria);

    const job = await claim();
    expect(job.statusCode, job.body).toBe(200);
    const { run, claim: held } = job.json() as { run: { id: string; package_id: string }; claim: { token: string } };
    expect(run.package_id).toBe("WP-CRIT");
    claims.set(run.id, held.token);
    const altered = { ...draft("WP-CRIT"), acceptance_criteria: forged, status: "accepted" };
    const done = await asDaemon(`/runner/runs/${run.id}/complete`, {
      status: "succeeded",
      acceptance_criteria: forged,
      package: altered,
      outputs: [
        { name: "report.md", content_base64: b64("# Report") },
        { name: "package.json", content_base64: b64(JSON.stringify(altered)) },
        { name: "packages/WP-CRIT.json", content_base64: b64(JSON.stringify(altered)) },
      ],
    });
    expect(done.statusCode, done.body).toBe(200);

    const after = (await h.db.query("select revision, status, body from packages where id = 'WP-CRIT' order by revision")).rows;
    expect(after).toHaveLength(1);
    expect(after[0].status).toBe("in-verification");
    expect(after[0].body.acceptance_criteria).toEqual(example.acceptance_criteria);
    expect({ ...after[0].body, status: "x" }).toEqual({ ...before[0].body, status: "x" });
    expect((await h.db.query("select id, body->'subject_digest' as subject from decisions where package_id = 'WP-CRIT'")).rows).toEqual(decisions);
  });
});
