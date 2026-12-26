import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Harness, ORIGIN, VirtualAuthenticator, logIn, registerWithInvitation, signIn, startHarness } from "./harness.js";

/** Sessions last, and slide: ninety days from the last use, written at most once an hour (change record passkeys-where-they-protect). */
let h: Harness;
let ben: string;
const benKey = new VirtualAuthenticator();
const hash = (cookie: string) => createHash("sha256").update(decodeURIComponent(cookie.split("=")[1]!.split(";")[0]!)).digest("hex");
const DAY = 86_400_000;
const expiry = async (cookie: string) => new Date((await h.db.query<{ e: Date }>("select expires_at as e from sessions where token_hash = $1", [hash(cookie)])).rows[0]!.e).getTime();
const setExpiry = (cookie: string, at: Date) => h.admin.query("update sessions set expires_at = $2 where token_hash = $1", [hash(cookie), at]);
const status = async (cookie: string) => (await h.app.inject({ method: "GET", url: "/admin", headers: { cookie } })).statusCode;

beforeAll(async () => {
  h = await startHarness();
  ben = await signIn(h.app, benKey);
}, 120_000);
afterAll(async () => h?.stop());

describe("session lifetime", () => {
  it("starts at ninety days", async () => {
    const left = (await expiry(ben)) - Date.now();
    expect(left).toBeGreaterThan(89.9 * DAY);
    expect(left).toBeLessThanOrEqual(90 * DAY);
    const res = await h.app.inject({ method: "POST", url: "/auth/login/options", headers: { origin: ORIGIN } });
    expect(res.statusCode).toBe(200);
  });

  it("slides out to ninety days on use, once the last write is an hour old", async () => {
    await setExpiry(ben, new Date(Date.now() + 10 * DAY));
    const res = await h.app.inject({ method: "GET", url: "/admin", headers: { cookie: ben } });
    expect(res.statusCode).toBe(200);
    expect((await expiry(ben)) - Date.now()).toBeGreaterThan(89.9 * DAY);
    // The browser's cookie is pushed out with it.
    expect(String(res.headers["set-cookie"])).toMatch(/cr_session=.*Max-Age=7776000/);
  });

  it("writes at most once an hour", async () => {
    const near = new Date(Date.now() + 90 * DAY - 30 * 60_000);
    await setExpiry(ben, near);
    const res = await h.app.inject({ method: "GET", url: "/admin", headers: { cookie: ben } });
    expect(res.statusCode).toBe(200);
    expect(await expiry(ben)).toBe(near.getTime());
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("refuses a session past its end and does not revive it", async () => {
    const old = new Date(Date.now() - 1000);
    await setExpiry(ben, old);
    expect(await status(ben)).toBe(401);
    expect(await expiry(ben)).toBe(old.getTime());
    await setExpiry(ben, new Date(Date.now() + 90 * DAY));
  });
});

describe("sign out everywhere", () => {
  it("ends every session of the signed-in person and no one else's", async () => {
    const enroll = { user_name: "carol" };
    const o = await h.app.inject({ method: "POST", url: "/admin/commands/member.enroll/options", headers: { cookie: ben, origin: ORIGIN }, payload: { payload: enroll } });
    const r = await h.app.inject({ method: "POST", url: "/admin/commands/member.enroll", headers: { cookie: ben, origin: ORIGIN }, payload: { payload: enroll, assertion: benKey.assert(o.json().options) } });
    expect(r.statusCode, r.body).toBe(200);
    const carol = await registerWithInvitation(h.app, r.json().invitation.token, new VirtualAuthenticator());
    const benAgain = await logIn(h.app, benKey);
    expect(await status(ben)).toBe(200);
    expect(await status(benAgain)).toBe(200);

    const out = await h.app.inject({ method: "POST", url: "/auth/logout-all", headers: { cookie: benAgain, origin: ORIGIN } });
    expect(out.statusCode, out.body).toBe(200);
    expect(out.json()).toMatchObject({ signed_in: false });
    expect(await status(ben)).toBe(401);
    expect(await status(benAgain)).toBe(401);
    expect((await h.db.query("select 1 from sessions where user_name = 'carol'")).rowCount).toBe(1);
    expect((await h.app.inject({ method: "GET", url: "/auth/session", headers: { cookie: carol } })).json()).toMatchObject({ signed_in: true, user: "carol" });
  });

  it("clears the cookie, and does not set it again, when a stale session signs out (one or everywhere)", async () => {
    for (const url of ["/auth/logout-all", "/auth/logout"]) {
      const c = await logIn(h.app, benKey);
      await setExpiry(c, new Date(Date.now() + 10 * DAY)); // stale: this use would push it out
      const out = await h.app.inject({ method: "POST", url, headers: { cookie: c, origin: ORIGIN } });
      expect(out.statusCode, out.body).toBe(200);
      const cookies = out.cookies.filter((x) => x.name === "cr_session");
      expect(cookies, url).toHaveLength(1);
      expect(cookies[0]!.value, url).toBe("");
      expect(String(out.headers["set-cookie"]), url).not.toMatch(/Max-Age=7776000/);
      expect(await status(c), url).toBe(401);
    }
  });

  it("needs a session", async () => {
    const out = await h.app.inject({ method: "POST", url: "/auth/logout-all", headers: { origin: ORIGIN } });
    expect(out.statusCode).toBe(401);
  });
});

describe("origins", () => {
  it("refuses a write from the Vite dev origin unless the server runs with CONTROLROD_DEV=1", async () => {
    const res = await h.app.inject({ method: "POST", url: "/auth/logout", headers: { cookie: ben, origin: "http://localhost:5173" } });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("cross-origin");
  });
});
