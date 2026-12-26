import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CLI_TOKEN, type Harness, ORIGIN, VirtualAuthenticator, signIn, startHarness } from "./harness.js";

/** `controlrod open` signs this Mac's browser in; `controlrod passkey add` adds a passkey. Both start from the terminal token. */
let h: Harness;
const key = new VirtualAuthenticator();
const cli = { authorization: `Bearer ${CLI_TOKEN}` };
const browser = { origin: ORIGIN };
const codeOf = (url: string, name: string) => new RegExp(`#${name}=([A-Za-z0-9_-]+)$`).exec(url)?.[1] ?? "";
const cookieOf = (r: { cookies: { name: string; value: string }[] }) => r.cookies.find((c) => c.name === "cr_session")?.value;

beforeAll(async () => {
  h = await startHarness();
  await signIn(h.app, key);
}, 120_000);
afterAll(async () => h?.stop());

describe("terminal sign-in link", () => {
  it("signs the browser in once, with no passkey", async () => {
    const l = await h.app.inject({ method: "POST", url: "/auth/cli/sign-in-link", headers: cli });
    expect(l.statusCode, l.body).toBe(200);
    const { url, expires_in_seconds } = l.json() as { url: string; expires_in_seconds: number };
    expect(expires_in_seconds).toBe(120);
    const code = codeOf(url, "signin");
    expect(code.length).toBeGreaterThan(20);

    const s = await h.app.inject({ method: "POST", url: "/auth/sign-in-link", headers: browser, payload: { code } });
    expect(s.statusCode, s.body).toBe(200);
    const cookie = cookieOf(s);
    expect(cookie).toBeTruthy();
    const who = await h.app.inject({ method: "GET", url: "/auth/session", headers: { cookie: `cr_session=${cookie}` } });
    expect(who.json()).toMatchObject({ signed_in: true, user: "ben" });

    // Used up.
    const again = await h.app.inject({ method: "POST", url: "/auth/sign-in-link", headers: browser, payload: { code } });
    expect(again.statusCode).toBe(401);
    expect(again.json().code).toBe("sign-in-link-expired");
  });

  it("only the terminal token can ask for a link, and a made-up code signs nobody in", async () => {
    expect((await h.app.inject({ method: "POST", url: "/auth/cli/sign-in-link", headers: browser })).statusCode).toBe(401);
    expect((await h.app.inject({ method: "POST", url: "/auth/cli/sign-in-link", headers: { ...browser, authorization: "Bearer nope" } })).statusCode).toBe(401);
    const bad = await h.app.inject({ method: "POST", url: "/auth/sign-in-link", headers: browser, payload: { code: "made-up-code-that-is-long-enough" } });
    expect(bad.statusCode).toBe(401);
    expect(cookieOf(bad)).toBeFalsy();
  });

  it("a passkey code cannot be used to sign in, and a sign-in code cannot add a passkey", async () => {
    const p = (await h.app.inject({ method: "POST", url: "/auth/cli/passkey-code", headers: cli })).json() as { url: string };
    const pcode = codeOf(p.url, "invitation");
    expect((await h.app.inject({ method: "POST", url: "/auth/sign-in-link", headers: browser, payload: { code: pcode } })).statusCode).toBe(401);
    const s = (await h.app.inject({ method: "POST", url: "/auth/cli/sign-in-link", headers: cli })).json() as { url: string };
    const scode = codeOf(s.url, "signin");
    const o = await h.app.inject({ method: "POST", url: "/auth/register/options", headers: browser, payload: { invitation: scode } });
    expect(o.statusCode).toBe(403);
  });
});

describe("terminal passkey code", () => {
  it("gives one registration only: a second options request with the same code is refused", async () => {
    const { url } = (await h.app.inject({ method: "POST", url: "/auth/cli/passkey-code", headers: cli })).json() as { url: string };
    const code = codeOf(url, "invitation");
    expect((await h.app.inject({ method: "POST", url: "/auth/register/options", headers: browser, payload: { invitation: code } })).statusCode).toBe(200);
    expect((await h.app.inject({ method: "POST", url: "/auth/register/options", headers: browser, payload: { invitation: code } })).statusCode).toBe(403);
  });

  it("adds a second passkey for the owner through the invitation link, which then signs in", async () => {
    const l = await h.app.inject({ method: "POST", url: "/auth/cli/passkey-code", headers: cli });
    expect(l.statusCode, l.body).toBe(200);
    const { url, expires_in_seconds } = l.json() as { url: string; expires_in_seconds: number };
    expect(expires_in_seconds).toBe(600);
    const code = codeOf(url, "invitation");

    const fresh = new VirtualAuthenticator();
    const o = await h.app.inject({ method: "POST", url: "/auth/register/options", headers: browser, payload: { invitation: code } });
    expect(o.statusCode, o.body).toBe(200);
    const reg = await h.app.inject({ method: "POST", url: "/auth/register/verify", headers: browser, payload: fresh.register(o.json().options) });
    expect(reg.statusCode, reg.body).toBe(200);
    expect(reg.json()).toMatchObject({ signed_in: true, user: "ben" });

    // The new passkey signs in on its own.
    const lo = await h.app.inject({ method: "POST", url: "/auth/login/options", headers: browser });
    const lv = await h.app.inject({ method: "POST", url: "/auth/login/verify", headers: browser, payload: fresh.assert(lo.json().options) });
    expect(lv.statusCode, lv.body).toBe(200);

    // The code gave one registration and is spent.
    const again = await h.app.inject({ method: "POST", url: "/auth/register/options", headers: browser, payload: { invitation: code } });
    expect(again.statusCode).toBe(403);
  });
});
