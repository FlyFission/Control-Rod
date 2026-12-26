import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type DaemonReply, sealDaemonPayload } from "./counted-check.js";
import { type Harness, ORIGIN, claims, daemonHeaders, startHarness, withClaim } from "./harness.js";

/**
 * An owner who never holds a passkey does the whole practice loop: set up with a name, start the
 * practice project, make a card, release it, let the practice agents author and check it, and accept it.
 * Every decision is a press. The same files the practice test uses stand in for the agents' work.
 */
const golden = join(new URL("../../../", import.meta.url).pathname, "tests", "e2e", "practice");
const goldenOutputs = (role: string) => {
  const dir = join(golden, role);
  const walk = (d: string): string[] => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  return walk(dir).sort().map((p) => ({ name: relative(dir, p).split("\\").join("/"), content_base64: readFileSync(p).toString("base64") }));
};
type Json = Record<string, any>;
const CODE = "AB12-CD34-EF56-7890";
const before = process.env.CONTROLROD_PASSKEYS;
let h: Harness;
let cookie = "";
let pkg = "";

beforeAll(async () => {
  delete process.env.CONTROLROD_PASSKEYS;
  h = await startHarness({ setupCode: CODE, practiceDir: join(mkdtempSync(join(tmpdir(), "cr-practice-np-")), "practice") });
  const r = await h.app.inject({ method: "POST", url: "/auth/setup", headers: { origin: ORIGIN }, payload: { name: "ben", setup_code: CODE } });
  if (r.statusCode !== 200) throw new Error(r.body);
  cookie = `cr_session=${r.cookies.find((c) => c.name === "cr_session")!.value}`;
}, 120_000);
afterAll(async () => {
  if (before === undefined) delete process.env.CONTROLROD_PASSKEYS;
  else process.env.CONTROLROD_PASSKEYS = before;
  await h?.stop();
});

const asOwner = (method: "GET" | "POST", url: string, payload?: unknown) =>
  h.app.inject({ method, url, headers: { cookie, ...(method === "GET" ? {} : { origin: ORIGIN }) }, ...(payload !== undefined ? { payload: payload as object } : {}) });
const asDaemon = async (url: string, payload: unknown): Promise<DaemonReply> => {
  const body = await sealDaemonPayload(h.admin, url, withClaim(url, payload as Record<string, unknown>));
  return (await h.app.inject({ method: "POST", url, headers: daemonHeaders, payload: body })) as DaemonReply;
};
async function claim(runtimes: string[]) {
  const r = await asDaemon("/runner/claim", { runtimes, supports_checkouts: true });
  if (r.statusCode === 204) return null;
  expect(r.statusCode, r.body).toBe(200);
  const job = r.json();
  claims.set(job.run.id, job.claim.token);
  return job;
}
const view = async (id: string) => (await asOwner("GET", `/packages/${id}`)).json();
const press = async (kind: string) => {
  const v = await view(pkg);
  return asOwner("POST", `/packages/${pkg}/decisions`, { kind, package_revision: 0, expected_subject_digest: v.subject_digest });
};

describe("the practice loop for an owner with no passkey", () => {
  it("starts the practice project and makes a card", async () => {
    const started = await asOwner("POST", "/admin/commands/project.practice-start", { payload: {} });
    expect(started.statusCode, started.body).toBe(200);
    // The web app posts this with a JSON content type and nothing in the body.
    const card = await h.app.inject({ method: "POST", url: "/practice/cards", headers: { cookie, origin: ORIGIN, "content-type": "application/json" }, payload: "" });
    expect(card.statusCode, card.body).toBe(201);
  });

  it("tells a signed-out caller to sign in without naming a passkey, since passkeys are off", async () => {
    const r = await h.app.inject({ method: "GET", url: "/packages" });
    expect(r.statusCode).toBe(401);
    expect(r.json().code).toBe("signed-out");
    expect(r.json().message).not.toMatch(/passkey/i);
  });

  it("plans, and the card shows as a draft", async () => {
    const job = await claim(["practice", "practice-check"]);
    const done = await asDaemon(`/runner/runs/${job.run.id}/complete`, { status: "succeeded", outputs: goldenOutputs("intake") });
    expect(done.statusCode, done.body).toBe(200);
    pkg = ((await asOwner("GET", "/packages")).json() as Json[]).find((p) => p.id.endsWith("-README"))!.id;
    expect((await view(pkg)).package.status).toBe("draft");
  });

  it("releases on a press, authors, and pre-checks", async () => {
    const r = await press("release");
    expect(r.statusCode, r.body).toBe(201);
    const author = await claim(["practice", "practice-check"]);
    expect((await asDaemon(`/runner/runs/${author.run.id}/complete`, { status: "succeeded", outputs: goldenOutputs("author") })).statusCode).toBe(200);
    const check = await claim(["practice", "practice-check"]);
    const outputs = goldenOutputs("pre-check");
    const verification = JSON.parse(Buffer.from(outputs.find((o) => o.name === "verification.json")!.content_base64, "base64").toString());
    expect((await asDaemon(`/runner/runs/${check.run.id}/complete`, { status: "succeeded", outputs, verification })).statusCode).toBe(200);
  });

  it("accepts on a press, as a person, and never needed a passkey", async () => {
    const r = await press("accept");
    expect(r.statusCode, r.body).toBe(201);
    const v = await view(pkg);
    expect(v.package.status).toBe("accepted");
    expect(v.decisions.find((d: Json) => d.kind === "accept")).toMatchObject({ actor: { kind: "human" } });
    expect((await h.admin.query("select 1 from credentials")).rowCount).toBe(0);
  });
});
