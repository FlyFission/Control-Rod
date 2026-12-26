import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { holdsNoPasskey } from "../src/auth.js";
import { CLI_TOKEN, type Harness, ORIGIN, VirtualAuthenticator, startHarness } from "./harness.js";

/**
 * First run with passkeys off: a name and the setup code are all it takes, and a passkey is added
 * later. With passkeys on, the first person still registers one.
 */
const CODE = "AB12-CD34-EF56-7890";
const cli = { authorization: `Bearer ${CLI_TOKEN}` };
const browser = { origin: ORIGIN };
const cookieOf = (r: { cookies: { name: string; value: string }[] }) => r.cookies.find((c) => c.name === "cr_session")?.value;
const codeOf = (url: string, name: string) => new RegExp(`#${name}=([A-Za-z0-9_-]+)$`).exec(url)?.[1] ?? "";
const before = process.env.CONTROLROD_PASSKEYS;
const passkeys = (on: boolean) => { if (on) process.env.CONTROLROD_PASSKEYS = "on"; else delete process.env.CONTROLROD_PASSKEYS; };
afterAll(() => { if (before === undefined) delete process.env.CONTROLROD_PASSKEYS; else process.env.CONTROLROD_PASSKEYS = before; });

describe("first run with passkeys off", () => {
  let h: Harness;
  let done = 0;
  let cookie = "";
  const setup = (payload: Record<string, unknown>) => h.app.inject({ method: "POST", url: "/auth/setup", headers: browser, payload });
  const session = (c?: string) => h.app.inject({ method: "GET", url: "/auth/session", ...(c ? { headers: { cookie: c } } : {}) });
  const admin = (url: string, payload?: unknown) => h.app.inject({ method: "POST", url, headers: { cookie, origin: ORIGIN }, payload: payload as object });

  beforeAll(async () => {
    passkeys(false);
    h = await startHarness({ setupCode: CODE, onSetupDone: () => void done++ });
  }, 120_000);
  afterAll(async () => h?.stop());

  it("says a code is needed and that nobody can sign in with a passkey yet is not claimed", async () => {
    expect((await session()).json()).toEqual({ registered: false, signed_in: false, setup_code_required: true, passkeys: "off" });
  });

  it("the terminal's sign-in link lands on the setup page with the code, for the token holder only", async () => {
    expect((await h.app.inject({ method: "POST", url: "/auth/cli/sign-in-link", headers: browser })).statusCode).toBe(401);
    const l = await h.app.inject({ method: "POST", url: "/auth/cli/sign-in-link", headers: cli });
    expect(l.statusCode, l.body).toBe(200);
    expect(l.json().url).toBe(`${ORIGIN}/#setup=${CODE}`);
    // A passkey link has no owner to add one to yet.
    expect((await h.app.inject({ method: "POST", url: "/auth/cli/passkey-code", headers: cli })).statusCode).toBe(409);
  });

  it("refuses a missing or wrong code, and nobody is set up", async () => {
    for (const payload of [{ name: "stranger" }, { name: "stranger", setup_code: "AB12-CD34-EF56-7891" }, { name: "stranger", setup_code: 42 }]) {
      const r = await setup(payload);
      expect(r.statusCode).toBe(403);
      expect(r.json().code).toBe("setup-code");
      expect(cookieOf(r)).toBeUndefined();
    }
    expect((await session()).json()).toMatchObject({ registered: false });
  });

  it("two setups at once make exactly one owner", async () => {
    const [a, b] = await Promise.all([
      setup({ name: "ben", setup_code: CODE }),
      setup({ name: "mallory", setup_code: " ab12cd34ef567890 " }),
    ]);
    expect([a.statusCode, b.statusCode].sort()).toEqual([200, 409]);
    const winner = a.statusCode === 200 ? a : b;
    const loser = a.statusCode === 200 ? b : a;
    expect(loser.json().code).toBe("already-set-up");
    expect(cookieOf(loser)).toBeUndefined();
    cookie = `cr_session=${cookieOf(winner)}`;
    const members = await h.admin.query("select body->>'user_name' as n from members");
    expect(members.rows).toHaveLength(1);
    expect(done).toBe(1);
    expect(winner.json()).toMatchObject({ registered: true, signed_in: true });
  });

  it("keeps the person signed in, with no passkey, and stops asking for the code", async () => {
    expect((await session(cookie)).json()).toMatchObject({ registered: true, signed_in: true, passkeys: "off", has_passkey: false });
    expect((await session(cookie)).json().setup_code_required).toBeUndefined();
    const again = await setup({ name: "late", setup_code: CODE });
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe("already-set-up");
  });

  it("gives the owner the founding authorities: they can run the organization", async () => {
    const a = (await h.app.inject({ method: "GET", url: "/admin", headers: { cookie } })).json();
    expect(a.qualification.authorities).toEqual(expect.arrayContaining(["administrator", "lane", "policy"]));
    expect(a.bootstrap).toBe(false);
    const made = await admin("/admin/commands/project.create", { payload: { name: "First", mode: "capital-projects", default_rigor: "standard", lanes: ["internal", "public"], qa_overlays: [] } });
    expect(made.statusCode, made.body).toBe(200);
    const renamed = await admin("/admin/commands/project.update", { payload: { project_id: made.json().id, name: "First again" } });
    expect(renamed.statusCode, renamed.body).toBe(200);
    const acts = a.actions as { command: string; allowed: boolean }[];
    for (const c of ["member.invite", "policy.propose", "project.create"]) expect(acts.find((x) => x.command === c)?.allowed, c).toBe(true);
  });

  it("refuses the steps that still need a passkey in one clear sentence, never a 500 or an empty prompt", async () => {
    // A project's signing steps are a press while passkeys are off (the board's Stop for me switch), so
    // the step it refuses here is sealing the record.
    const policy = await admin("/admin/commands/project.set-signing-policy", { payload: { project_id: "any", preset: "light" } });
    expect(policy.json().code).not.toBe("signature-required");
    const seal = await admin("/admin/commands/chain.seal", { payload: {} });
    expect(seal.statusCode).toBe(403);
    expect(seal.json()).toMatchObject({ code: "signature-required", message: "This step needs a passkey" });
    expect(seal.json().change).toContain("controlrod passkey add");
    // Asking for a prompt with nothing to sign with is refused up front, so the browser never hangs on one.
    const opts = await admin("/admin/commands/chain.seal/options", { payload: {} });
    expect(opts.statusCode).toBe(409);
    expect(opts.json()).toMatchObject({ code: "no-passkey", message: "You have no passkey yet" });
    expect(opts.json().change).toContain("controlrod passkey add");
    const login = await h.app.inject({ method: "POST", url: "/auth/login/options", headers: browser });
    expect(login.statusCode).toBe(409);
    expect(login.json().code).toBe("no-passkey");
  });

  it("a terminal link signs the owner in without a passkey", async () => {
    const { url } = (await h.app.inject({ method: "POST", url: "/auth/cli/sign-in-link", headers: cli })).json() as { url: string };
    const code = codeOf(url, "signin");
    expect(code.length).toBeGreaterThan(20);
    const s = await h.app.inject({ method: "POST", url: "/auth/sign-in-link", headers: browser, payload: { code } });
    expect(s.statusCode, s.body).toBe(200);
    expect((await session(`cr_session=${cookieOf(s)}`)).json()).toMatchObject({ signed_in: true, user: s.json().user });
  });

  it("turning passkeys on ends credential-less sessions and the link refuses", async () => {
    passkeys(true);
    expect((await session(cookie)).json()).toMatchObject({ signed_in: false, passkeys: "on", has_passkey: false });
    const { url } = (await h.app.inject({ method: "POST", url: "/auth/cli/sign-in-link", headers: cli })).json() as { url: string };
    const s = await h.app.inject({ method: "POST", url: "/auth/sign-in-link", headers: browser, payload: { code: codeOf(url, "signin") } });
    expect(s.statusCode).toBe(409);
    expect(s.json().code).toBe("no-passkey");
    passkeys(false);
    // Off again: the same session counts again.
    expect((await session(cookie)).json()).toMatchObject({ signed_in: true });
  });

  it("`controlrod passkey add` gives the credential-less owner a passkey, which then signs in", async () => {
    expect(await holdsNoPasskey(h.db, "ben")).toBe(true);
    const l = await h.app.inject({ method: "POST", url: "/auth/cli/passkey-code", headers: cli });
    expect(l.statusCode, l.body).toBe(200);
    const key = new VirtualAuthenticator();
    const o = await h.app.inject({ method: "POST", url: "/auth/register/options", headers: browser, payload: { invitation: codeOf(l.json().url, "invitation") } });
    expect(o.statusCode, o.body).toBe(200);
    const reg = await h.app.inject({ method: "POST", url: "/auth/register/verify", headers: browser, payload: key.register(o.json().options) });
    expect(reg.statusCode, reg.body).toBe(200);
    expect(await holdsNoPasskey(h.db, "ben")).toBe(false);
    expect((await session(`cr_session=${cookieOf(reg)}`)).json()).toMatchObject({ signed_in: true, has_passkey: true });
    const lo = await h.app.inject({ method: "POST", url: "/auth/login/options", headers: browser });
    expect(lo.statusCode, lo.body).toBe(200);
    const lv = await h.app.inject({ method: "POST", url: "/auth/login/verify", headers: browser, payload: key.assert(lo.json().options) as object });
    expect(lv.statusCode, lv.body).toBe(200);
    // Still one person; the passkey did not make a second owner.
    expect((await h.admin.query("select 1 from members")).rowCount).toBe(1);
  });
});

describe("first run with passkeys on", () => {
  let h: Harness;
  beforeAll(async () => {
    passkeys(true);
    h = await startHarness({ setupCode: CODE });
  }, 120_000);
  afterAll(async () => h?.stop());

  it("refuses the no-passkey setup and asks for a passkey, and the session says so", async () => {
    const r = await h.app.inject({ method: "POST", url: "/auth/setup", headers: browser, payload: { name: "ben", setup_code: CODE } });
    expect(r.statusCode).toBe(409);
    expect(r.json().code).toBe("passkey-required");
    expect(cookieOf(r)).toBeUndefined();
    expect((await h.app.inject({ method: "GET", url: "/auth/session" })).json()).toEqual({ registered: false, signed_in: false, setup_code_required: true, passkeys: "on" });
    // Nothing was set up by the refused call.
    expect((await h.admin.query("select 1 from members")).rowCount).toBe(0);
  });
});
