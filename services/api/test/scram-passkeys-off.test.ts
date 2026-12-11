import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Harness, ORIGIN, startHarness } from "./harness.js";

/**
 * SCRAM while passkeys are deferred (issue #437). The owner's press stands in for the passkey on
 * every administrative command (change record passkeys-where-they-protect), and that includes the
 * restart after SCRAM. Found in QA: a fresh install with no passkey could pull SCRAM but never
 * restart, because the restart record required a passkey assertion ("ScramRestart.json refused:
 * / must have required property 'assertion'"), so new work stayed held for good.
 */
let h: Harness;
let cookie = "";
const before = process.env.CONTROLROD_PASSKEYS;
type Json = Record<string, any>;

const press = (name: string, payload: Json) =>
  h.app.inject({ method: "POST", url: `/admin/commands/${name}`, headers: { cookie, origin: ORIGIN }, payload: { payload } });

describe("SCRAM with passkeys deferred, owner with no passkey at all", () => {
  beforeAll(async () => {
    delete process.env.CONTROLROD_PASSKEYS;
    h = await startHarness({ setupCode: "AB12-CD34-EF56-7890" });
    const r = await h.app.inject({ method: "POST", url: "/auth/setup", headers: { origin: ORIGIN }, payload: { name: "ben", setup_code: "AB12-CD34-EF56-7890" } });
    if (r.statusCode !== 200) throw new Error(`setup failed: ${r.body}`);
    cookie = `cr_session=${r.cookies.find((c) => c.name === "cr_session")!.value}`;
  }, 120_000);
  afterAll(async () => {
    if (before === undefined) delete process.env.CONTROLROD_PASSKEYS;
    else process.env.CONTROLROD_PASSKEYS = before;
    await h?.stop();
  });

  it("pulls SCRAM and restarts it on presses, recording both as unsigned", async () => {
    const pulled = await press("scram.pull", { scope: "organization", reason: "QA: stop everything" });
    expect(pulled.statusCode, pulled.body).toBe(200);
    const scramId = pulled.json().id as string;
    expect(scramId).toBeTruthy();

    const restarted = await press("scram.restart", { scram_id: scramId, scope: "all", reason: "QA: all clear" });
    expect(restarted.statusCode, restarted.body).toBe(200);
    expect(restarted.json()).toMatchObject({ scram_id: scramId, scope: "all", reason: "QA: all clear" });
    expect(restarted.json().assertion).toBeUndefined();

    const row = (await h.db.query<{ body: Json }>("select body from scram_restarts where scram_id = $1", [scramId])).rows[0];
    expect(row?.body.assertion).toBeUndefined();
    const logged = (await h.db.query<{ body: Json }>("select body from events where body->>'type' = 'admin.command' and body->>'subject' = 'scram.restart'")).rows;
    expect(logged.at(-1)?.body.data?.signature).toBe("none");

    // Nothing is held any more: a second restart says so instead of failing.
    const again = await press("scram.restart", { scram_id: scramId, scope: "all", reason: "again" });
    expect(again.json().code).toBe("already-restarted");
  });

  it("still refuses a restart with no reason", async () => {
    const pulled = await press("scram.pull", { scope: "organization", reason: "QA: second stop" });
    expect(pulled.statusCode, pulled.body).toBe(200);
    expect((await press("scram.restart", { scram_id: pulled.json().id, scope: "all", reason: " " })).json().code).toBe("reason-required");
    expect((await press("scram.restart", { scram_id: pulled.json().id, scope: "all", reason: "done" })).statusCode).toBe(200);
  });
});
