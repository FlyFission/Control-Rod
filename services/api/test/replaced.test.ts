import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { appendEvent } from "../src/events.js";
import { type Harness, VirtualAuthenticator, signIn, startHarness } from "./harness.js";

/** Issue 583: a stopped card leaves the Inbox once another card finishes its GitHub issue. */
let h: Harness;
let cookie: string;
const example = parse(readFileSync(new URL("../../../spec/examples/work-package.hvac-load-calc.yaml", import.meta.url), "utf8"));
type Json = Record<string, any>;

beforeAll(async () => {
  h = await startHarness();
  cookie = await signIn(h.app, new VirtualAuthenticator());
}, 120_000);
afterAll(async () => h?.stop());

const get = async (url: string) => (await h.app.inject({ method: "GET", url, headers: { cookie } })).json();
const ago = (hours: number) => new Date(Date.now() - hours * 3600e3).toISOString();
let n = 0;

/** A request in one repository, `hours` ago. */
async function capture(text: string, hours: number, repo = "acme/app", root = "/work") {
  const id = `C-rep${++n}`;
  const body = { schema_version: "0.1.0", id, text, source: "web", created_at: ago(hours), disposition: "packaged", checkout: { repo, root } };
  await h.admin.query("insert into captures (id, body, created_at) values ($1, $2, $3)", [id, body, ago(hours)]);
  return id;
}
async function card(captureId: string, status: string, title = "Card") {
  const id = `WP-REP-${++n}`;
  await h.admin.query("insert into packages (id, revision, status, capture_id, body) values ($1, 0, $2, $3, $4)",
    [id, status, captureId, { ...example, id, title, revision: 0, status, data_lane: "internal", design_inputs: [] }]);
  return id;
}
async function run(id: string, status: string, over: Json = {}) {
  const r = { schema_version: "0.1.0", id: `R-rep${++n}`, package_id: id, package_revision: 0, role: "author", agent_baseline: "author-claude",
    runtime: { kind: "local", provider: "claude", model: "any" }, round: 1, status, queued_at: ago(3), generation: 1, ...(status === "failed" ? { finished_at: ago(2), error: "usage limit" } : {}), ...over };
  await h.admin.query("insert into runs (id, package_id, package_revision, role, round, status, body, created_at) values ($1, $2, 0, 'author', 1, $3, $4, now() + $5 * interval '1 ms')", [r.id, id, status, r, n]);
}
const stopped = async (text: string, hours: number, repo?: string) => {
  const id = await card(await capture(text, hours, repo), "in-work");
  await run(id, "failed");
  return id;
};
async function accept(id: string, hours: number) {
  await h.admin.query("update packages set status = 'accepted' where id = $1", [id]);
  await h.admin.query("insert into decisions (id, package_id, package_revision, kind, body, created_at) values ($1, $2, 0, 'accept', '{}', $3)", [`D-rep${++n}`, id, ago(hours)]);
}
const accepted = async (text: string, asked: number, done: number, title = "The one that worked") => {
  const id = await card(await capture(text, asked), "in-verification", title);
  await accept(id, done);
  return id;
};
const inInbox = async (id: string) => {
  const box = await get("/inbox");
  return [...box.items, ...box.waiting_on_others].some((i: Json) => i.package_id === id);
};
const replacedBy = async (id: string) => ((await get("/packages/replaced")) as Json[]).find((r) => r.package_id === id);

describe("a stopped card whose issue another card finished", () => {
  it("leaves the Inbox and names the card that finished the issue, with no decision recorded", async () => {
    const old = await stopped("Fix #11: the export button", 10);
    expect(await inInbox(old)).toBe(true);
    const by = await accepted("[mode:software] [repo:acme/app]\nFix issue #11 again", 5, 1);
    expect(await inInbox(old)).toBe(false);
    expect(((await get("/office")) as Json[]).some((i) => i.package_id === old)).toBe(false);
    expect(await replacedBy(old)).toEqual({ package_id: old, replaced_by: by, title: "The one that worked", issue: 11 });
    expect((await h.db.query("select id from decisions where package_id = $1", [old])).rows).toEqual([]);
    expect((await get(`/packages/${old}`)).package.status).toBe("in-work");
  });

  it("matches a card brought in from the issue with one typed for it", async () => {
    const cap = await capture("Export\n\nFrom GitHub issue #12 in acme/app.", 10);
    await h.admin.query("begin");
    await appendEvent(h.admin as never, "capture.from-issue", cap, { kind: "human", id: "owner" }, { repo: "Acme/App", number: 12, url: "https://github.com/acme/app/issues/12" });
    await h.admin.query("commit");
    const old = await card(cap, "in-work");
    await run(old, "failed");
    await accepted("Close #12", 5, 1);
    expect((await replacedBy(old))?.issue).toBe(12);
  });

  it("comes back when it is run again", async () => {
    const old = await stopped("Fix #13", 10);
    await accepted("Fix #13", 5, 1);
    expect(await replacedBy(old)).toBeDefined();
    await run(old, "queued", { waiting_reason: "Waiting for an agent" });
    expect(await replacedBy(old)).toBeUndefined();
    expect(await inInbox(old)).toBe(true);
  });
});

describe("a card that stays in the Inbox", () => {
  it("is for another issue, another repository, or no issue", async () => {
    await accepted("Fix #21", 5, 1);
    for (const id of [await stopped("Fix #22", 10), await stopped("Fix #21", 10, "acme/other"), await stopped("Tidy the docs, step #21", 10)]) expect(await inInbox(id)).toBe(true);
  });

  it("is in another workspace folder's repository of the same name", async () => {
    const inRoot = async (root: string, hours: number) => card(await capture("Fix #28", hours, "app", root), "in-work");
    const same = await inRoot("/work/one", 10);
    const other = await inRoot("/work/two", 10);
    for (const id of [same, other]) await run(id, "failed");
    await accept(await inRoot("/work/one", 5), 1);
    expect(await inInbox(other)).toBe(true);
    expect(await inInbox(same)).toBe(false);
  });

  it("was asked for after the issue was finished: a new try", async () => {
    await accepted("Fix #23", 9, 8);
    expect(await inInbox(await stopped("Fix #23", 4))).toBe(true);
  });

  it("belongs to a request whose other cards are still open", async () => {
    const old = await stopped("Fix #24", 10);
    const cap = await capture("Fix #24 in two parts", 5);
    const first = await card(cap, "in-verification");
    const second = await card(cap, "draft");
    await accept(first, 2);
    expect(await inInbox(old)).toBe(true);
    await accept(second, 1);
    expect((await replacedBy(old))?.replaced_by).toBe(second);
  });

  it("has a lost run nobody has settled", async () => {
    const old = await card(await capture("Fix #25", 10), "in-work");
    await run(old, "lost", { outcome_unknown: { since: ago(2), reason: "the daemon stopped renewing the lease" } });
    await accepted("Fix #25", 5, 1);
    expect(await inInbox(old)).toBe(true);
  });

  it("is being checked again after its last round failed", async () => {
    const old = await card(await capture("Fix #27", 10), "in-verification");
    await run(old, "succeeded", { round: 3, finished_at: ago(3) });
    await h.admin.query("update runs set round = 3 where package_id = $1", [old]);
    await h.admin.query("insert into verifications (run_id, package_id, package_revision, round, body) select id, $1, 0, 3, $2 from runs where package_id = $1", [old, { outcome: "fail", findings: [] }]);
    await accepted("Fix #27", 5, 1);
    expect(await replacedBy(old)).toBeDefined();
    await run(old, "queued", { role: "pre-check", round: 3 });
    expect(await replacedBy(old)).toBeUndefined();
    expect(await inInbox(old)).toBe(true);
  });

  it("is a draft waiting for its first release", async () => {
    const old = await card(await capture("Fix #26", 10), "draft");
    await accepted("Fix #26", 5, 1);
    expect(await inInbox(old)).toBe(true);
  });
});
