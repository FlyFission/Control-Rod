import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parse } from "yaml";
import { sshAssertion } from "../src/auth.js";
import { checkSealSignature, sealChallenge, sealSubject } from "../src/seals.js";
import { CLI_TOKEN, type Harness, ORIGIN, VirtualAuthenticator, signIn, startHarness } from "./harness.js";
import { type FakeSecurityKey, fakeSecurityKey } from "./sk-fixture.js";

/**
 * Wave 5: a security key signs from the terminal wherever a passkey signs. `controlrod key add`
 * adds it (with proof it signs with touch and PIN), `controlrod sign` signs the step the page is
 * waiting on, and the page sends that answer like a passkey answer, checked again in full.
 */
const before = process.env.CONTROLROD_PASSKEYS;
let h: Harness;
let ben: string;
const benKey = new VirtualAuthenticator();
const key = fakeSecurityKey("ed25519");
const cli = { authorization: `Bearer ${CLI_TOKEN}` };
const example = parse(readFileSync(new URL("../../../spec/examples/work-package.hvac-load-calc.yaml", import.meta.url), "utf8"));

const post = (headers: Record<string, string>, url: string, payload: object = {}) => h.app.inject({ method: "POST", url, headers, payload });
const get = (headers: Record<string, string>, url: string) => h.app.inject({ method: "GET", url, headers });
const browser = () => ({ cookie: ben, origin: ORIGIN });

async function addKey(k: FakeSecurityKey, flags?: number) {
  const o = await post(cli, "/auth/cli/ssh-keys/options");
  expect(o.statusCode, o.body).toBe(200);
  const { challenge } = o.json() as { challenge: string };
  return post(cli, "/auth/cli/ssh-keys", { public_key: k.line, challenge, signature: k.sign(challenge, flags === undefined ? {} : { flags }) });
}

async function releasePrompt(id: string) {
  const o = await post(browser(), `/packages/${id}/decisions/options`, { kind: "release", package_revision: 0 });
  expect(o.statusCode, o.body).toBe(200);
  return o.json().options as { challenge: string; controlrod: { passkey: boolean; terminal_key: boolean } };
}

beforeAll(async () => {
  process.env.CONTROLROD_PASSKEYS = "on";
  h = await startHarness();
  ben = await signIn(h.app, benKey);
  for (const id of ["WP-T1", "WP-T2", "WP-T3", "WP-T4"])
    await h.admin.query("insert into packages (id, revision, status, body) values ($1, 0, 'draft', $2)", [id, { ...example, id, revision: 0, status: "draft", title: `Terminal ${id}` }]);
}, 120_000);
afterAll(async () => {
  await h?.stop();
  if (before === undefined) delete process.env.CONTROLROD_PASSKEYS;
  else process.env.CONTROLROD_PASSKEYS = before;
});

describe("adding a security key from the terminal", () => {
  it("refuses a key that is not a hardware security key, and one that signs without its PIN", async () => {
    const o = (await post(cli, "/auth/cli/ssh-keys/options")).json() as { challenge: string };
    const plain = await post(cli, "/auth/cli/ssh-keys", { public_key: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGv5n7b5o2m8m4XlB8ZQw2s1jJYg3n6Yw6h1zQ0bS9Qx me", challenge: o.challenge, signature: "" });
    expect(plain.statusCode).toBe(400);
    expect(plain.json().code).toBe("not-a-security-key");
    const nopin = await addKey(fakeSecurityKey(), 0x01);
    expect(nopin.statusCode).toBe(403);
    expect(nopin.json().code).toBe("key-no-pin");
  });

  it("only the terminal token adds or lists keys", async () => {
    expect((await post(browser(), "/auth/cli/ssh-keys/options")).statusCode).toBe(401);
    expect((await get({ cookie: ben }, "/auth/cli/ssh-keys")).statusCode).toBe(401);
  });

  it("adds the owner's key once, proven by a touched, PIN-verified signature", async () => {
    const r = await addKey(key);
    expect(r.statusCode, r.body).toBe(201);
    expect(r.json()).toMatchObject({ type: "sk-ssh-ed25519@openssh.com" });
    expect((await addKey(key)).json().code).toBe("key-already-added");
    const list = (await get(cli, "/auth/cli/ssh-keys")).json() as { keys: { credential_id: string; revoked: boolean }[] };
    expect(list.keys).toEqual([expect.objectContaining({ credential_id: r.json().credential_id, revoked: false })]);
  });
});

describe("signing a step from the terminal", () => {
  it("signs a release the page asked for, and the page sends it like a passkey answer", async () => {
    const options = await releasePrompt("WP-T1");
    expect(options.controlrod).toEqual({ passkey: true, terminal_key: true });
    // Nothing yet for the page.
    expect((await get({ cookie: ben }, `/auth/terminal-signatures/${options.challenge}`)).statusCode).toBe(204);

    const pending = (await get(cli, "/auth/cli/sign-requests")).json() as { requests: { challenge: string; what: string }[] };
    const mine = pending.requests.find((p) => p.challenge === options.challenge)!;
    expect(mine.what).toBe('release "Terminal WP-T1" (revision 0)');

    const signed = await post(cli, "/auth/cli/sign", { challenge: options.challenge, signature: key.sign(options.challenge) });
    expect(signed.statusCode, signed.body).toBe(200);

    const picked = await get({ cookie: ben }, `/auth/terminal-signatures/${options.challenge}`);
    expect(picked.statusCode).toBe(200);
    const { assertion } = picked.json() as { assertion: Record<string, unknown> };
    // Handed over once.
    expect((await get({ cookie: ben }, `/auth/terminal-signatures/${options.challenge}`)).statusCode).toBe(204);

    const d = await post(browser(), "/packages/WP-T1/decisions", { kind: "release", package_revision: 0, assertion });
    expect(d.statusCode, d.body).toBe(201);
    // A replay finds its prompt used up.
    const again = await post(browser(), "/packages/WP-T1/decisions", { kind: "release", package_revision: 0, assertion });
    expect(again.statusCode).toBe(403);
  });

  it("refuses a key that was never added, a missing PIN, and a counter that went back", async () => {
    const options = await releasePrompt("WP-T2");
    const stranger = await post(cli, "/auth/cli/sign", { challenge: options.challenge, signature: fakeSecurityKey().sign(options.challenge) });
    expect(stranger.json().code).toBe("passkey-unknown");
    const nopin = await post(cli, "/auth/cli/sign", { challenge: options.challenge, signature: key.sign(options.challenge, { flags: 0x01 }) });
    expect(nopin.json().code).toBe("key-no-pin");
    // The same count as the last one recorded (a copied key would do this) passes the terminal's
    // early check but not the full one when the page sends it.
    const last = Number((await h.db.query("select counter from credentials where id like 'ssh:%'")).rows[0].counter);
    expect((await post(cli, "/auth/cli/sign", { challenge: options.challenge, signature: key.sign(options.challenge, { counter: last }) })).statusCode).toBe(200);
    const { assertion } = (await get({ cookie: ben }, `/auth/terminal-signatures/${options.challenge}`)).json() as { assertion: Record<string, unknown> };
    const d = await post(browser(), "/packages/WP-T2/decisions", { kind: "release", package_revision: 0, assertion });
    expect(d.statusCode).toBe(403);
    expect(d.json().code).toBe("passkey-counter");
  });

  it("a signature over one prompt does not answer another", async () => {
    const first = await releasePrompt("WP-T3");
    const second = await releasePrompt("WP-T3");
    const forged = sshAssertion((await get(cli, "/auth/cli/ssh-keys")).json().keys[0].credential_id, second.challenge, key.sign(first.challenge, { counter: 100 }));
    const d = await post(browser(), "/packages/WP-T3/decisions", { kind: "release", package_revision: 0, assertion: forged });
    expect(d.statusCode).toBe(403);
    expect(d.json().code).toBe("passkey-bad-signature");
  });

  it("lists only prompts a page is waiting on", async () => {
    const abandoned = await releasePrompt("WP-T3");
    const listed = (await get(cli, "/auth/cli/sign-requests")).json() as { requests: { challenge: string }[] };
    expect(listed.requests.map((r) => r.challenge)).not.toContain(abandoned.challenge);
    await get({ cookie: ben }, `/auth/terminal-signatures/${abandoned.challenge}`);
    const now = (await get(cli, "/auth/cli/sign-requests")).json() as { requests: { challenge: string }[] };
    expect(now.requests.map((r) => r.challenge)).toContain(abandoned.challenge);
  });

  it("the terminal cannot answer a sign-in prompt, and the browser cannot hand in a signature", async () => {
    const login = (await post({ origin: ORIGIN }, "/auth/login/options")).json().options as { challenge: string; controlrod: { terminal_key: boolean } };
    // Signing in offers no terminal key, and a terminal answer to it is refused by the server itself.
    expect(login.controlrod.terminal_key).toBe(false);
    const r = await post(cli, "/auth/cli/sign", { challenge: login.challenge, signature: key.sign(login.challenge) });
    expect(r.statusCode).toBe(404);
    const credentialId = (await get(cli, "/auth/cli/ssh-keys")).json().keys[0].credential_id;
    const direct = await post({ origin: ORIGIN }, "/auth/login/verify", sshAssertion(credentialId, login.challenge, key.sign(login.challenge, { counter: 900 })));
    expect(direct.statusCode).toBe(401);
    expect(direct.json().code).toBe("passkey-bad-signature");
    expect(direct.cookies.find((c) => c.name === "cr_session")).toBeUndefined();
    const options = await releasePrompt("WP-T3");
    expect((await post(browser(), "/auth/cli/sign", { challenge: options.challenge, signature: key.sign(options.challenge) })).statusCode).toBe(401);
  });
});

describe("deciding from the terminal room (plan step 14)", () => {
  it("decides only with the security key: the token alone, or a passkey answer, decides nothing", async () => {
    const bare = await post(cli, "/packages/WP-T4/decisions", { kind: "release", package_revision: 0 });
    expect(bare.statusCode).toBe(403);
    expect(bare.json().code).toBe("terminal-needs-key");
    const notKey = await post(cli, "/packages/WP-T4/decisions", { kind: "release", package_revision: 0, assertion: { id: "a-passkey" } });
    expect(notKey.json().code).toBe("terminal-needs-key");

    const o = await post(cli, "/packages/WP-T4/decisions/options", { kind: "release", package_revision: 0 });
    expect(o.statusCode, o.body).toBe(200);
    const { options, namespace } = o.json() as { options: { challenge: string }; namespace: string };
    expect(namespace).toBe("controlrod-decision-v1");
    const id = (await get(cli, "/auth/cli/ssh-keys")).json().keys[0].credential_id as string;
    const assertion = sshAssertion(id, options.challenge, key.sign(options.challenge, { counter: 500 }));
    const d = await post(cli, "/packages/WP-T4/decisions", { kind: "release", package_revision: 0, assertion });
    expect(d.statusCode, d.body).toBe(201);
    // Once.
    expect((await post(cli, "/packages/WP-T4/decisions", { kind: "release", package_revision: 0, assertion })).statusCode).toBe(403);
  });

  it("`controlrod send-back` returns a card with its note, signed, as the command itself sends it (#494)", async () => {
    await h.admin.query("insert into packages (id, revision, status, body) values ('WP-T5', 0, 'in-verification', $1)", [{ ...example, id: "WP-T5", revision: 0, status: "in-verification", title: "Terminal WP-T5" }]);
    const { sendBack } = (await import(new URL("../../../scripts/lib/security-key.mjs", import.meta.url).href)) as {
      sendBack: (call: unknown, id: string, note: string, o: object) => Promise<string>;
    };
    const { CardError } = (await import(new URL("../../../scripts/lib/cards.mjs", import.meta.url).href)) as { CardError: new (m: string, o: object) => Error };
    const home = mkdtempSync(join(tmpdir(), "cr-home-"));
    const sshDir = mkdtempSync(join(tmpdir(), "cr-ssh-"));
    writeFileSync(join(sshDir, "id_ed25519_sk.pub"), key.line);
    const call = async (method: "GET" | "POST", url: string, payload?: object) => {
      const r = await h.app.inject({ method, url, headers: cli, ...(payload ? { payload } : {}) });
      if (r.statusCode >= 300) throw new CardError(String(r.json().message), { status: r.statusCode, code: r.json().code });
      return r.json() as unknown;
    };
    const revisions = async () => (await h.db.query("select revision, status from packages where id = 'WP-T5' order by revision")).rows;
    const opts = (sign: (challenge: string) => string) => ({ home, sshDir, say: () => {}, sign: (_pub: string, _ns: string, challenge: string) => sign(challenge) });
    // This project has no signing policy and passkeys are on, so a press is not enough...
    const seen = (await get(cli, "/packages/WP-T5")).json().subject_digest as object;
    const bare = await post(cli, "/packages/WP-T5/decisions", { kind: "return", package_revision: 0, reason: "x", expected_subject_digest: seen });
    expect(bare.statusCode).toBe(403);
    expect(bare.json().code).toBe("unsigned");
    // ...and another person's key decides nothing.
    await expect(sendBack(call, "WP-T5", "Keep the old label", opts((c) => fakeSecurityKey().sign(c, { counter: 600 })))).rejects.toThrow();
    expect(await revisions()).toEqual([{ revision: 0, status: "in-verification" }]);

    expect(await sendBack(call, "WP-T5", "Keep the old label", opts((c) => key.sign(c, { counter: 600 })))).toMatch(/Sent back/);
    expect(await revisions()).toEqual([{ revision: 0, status: "closed" }, { revision: 1, status: "draft" }]);
    const d = (await h.db.query("select kind, body from decisions where package_id = 'WP-T5'")).rows;
    expect(d).toHaveLength(1);
    expect(d[0].kind).toBe("return");
    expect(d[0].body.reason).toBe("Keep the old label");
  });

  it("where the board takes a press, the terminal sends work back with one, and still never releases, accepts or rejects with one", async () => {
    for (const id of ["WP-T6", "WP-T7"])
      await h.admin.query("insert into packages (id, revision, status, body) values ($1, 0, 'in-verification', $2)", [id, { ...example, id, revision: 0, status: "in-verification", title: `Terminal ${id}` }]);
    const seen = async (id: string) => (await get(cli, `/packages/${id}`)).json().subject_digest as object;
    process.env.CONTROLROD_PASSKEYS = "off";
    try {
      for (const kind of ["release", "accept", "accept-with-findings", "reject"]) {
        const r = await post(cli, "/packages/WP-T7/decisions", { kind, package_revision: 0, reason: "x", expected_subject_digest: await seen("WP-T7") });
        expect(r.json().code, kind).toBe("terminal-needs-key");
      }
      // An empty or foreign answer in place of a signature is not a press.
      for (const assertion of [null, { id: "a-passkey" }])
        expect((await post(cli, "/packages/WP-T6/decisions", { kind: "return", package_revision: 0, reason: "x", expected_subject_digest: await seen("WP-T6"), assertion })).json().code).toBe("terminal-needs-key");
      // It must say which version was seen, and why.
      expect((await post(cli, "/packages/WP-T6/decisions", { kind: "return", package_revision: 0, reason: "x" })).statusCode).toBe(400);
      expect((await post(cli, "/packages/WP-T6/decisions", { kind: "return", package_revision: 0, expected_subject_digest: await seen("WP-T6") })).statusCode).toBeGreaterThanOrEqual(400);
      // The command itself, with no key on this computer.
      const { sendBack } = (await import(new URL("../../../scripts/lib/security-key.mjs", import.meta.url).href)) as {
        sendBack: (call: unknown, id: string, note: string, o: object) => Promise<string>;
      };
      const call = async (method: "GET" | "POST", url: string, payload?: object) => {
        const r = await h.app.inject({ method, url, headers: cli, ...(payload ? { payload } : {}) });
        if (r.statusCode >= 300) throw new Error(r.body);
        return r.json() as unknown;
      };
      const empty = mkdtempSync(join(tmpdir(), "cr-nokey-"));
      expect(await sendBack(call, "WP-T6", "Keep the old label", { home: empty, sshDir: empty, say: () => {} })).toBe("Sent back with your note.");
    } finally {
      process.env.CONTROLROD_PASSKEYS = "on";
    }
    expect((await h.db.query("select id, revision, status from packages where id in ('WP-T6','WP-T7') order by id, revision")).rows).toEqual([
      { id: "WP-T6", revision: 0, status: "closed" }, { id: "WP-T6", revision: 1, status: "draft" }, { id: "WP-T7", revision: 0, status: "in-verification" },
    ]);
  });
});

describe("revoking a security key", () => {
  it("revokes it like a passkey, and the same key cannot be added again", async () => {
    const credentialId = (await get(cli, "/auth/cli/ssh-keys")).json().keys[0].credential_id as string;
    const payload = { credential_id: credentialId, reason: "lost" };
    const o = await post(browser(), "/admin/commands/credential.revoke/options", { payload });
    expect(o.statusCode, o.body).toBe(200);
    const r = await post(browser(), "/admin/commands/credential.revoke", { payload, assertion: benKey.assert(o.json().options) });
    expect(r.statusCode, r.body).toBe(200);
    expect((await get(cli, "/auth/cli/ssh-keys")).json().keys[0].revoked).toBe(true);
    const again = await addKey(key);
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe("key-revoked");
  });
});

describe("seals signed with a security key", () => {
  it("check from the seal and the retained public key alone", async () => {
    const req = { head_seq: 3, head_digest: "ab".repeat(32), purpose: "test", sealed_at: "2026-12-11T00:00:00Z" };
    const sd = sealSubject("mem_x", "org_local", req);
    const nonce = "n1";
    const challenge = sealChallenge(sd, nonce);
    const a = sshAssertion("ssh:SHA256:x", challenge, key.sign(challenge, { counter: 500 }));
    const seal = {
      payload: { ...req, head_digest: { algorithm: "sha256", value: req.head_digest }, signer_id: "mem_x", org_id: "org_local" }, subject_digest: { algorithm: "sha256", value: sd }, nonce,
      assertion: { credential_id: a.id, authenticator_data: "", client_data_json: a.response.clientDataJSON, signature: a.response.signature },
    };
    const ev = { public_key: key.blob.toString("base64url"), rp_id: "localhost", origins: [ORIGIN] };
    expect(await checkSealSignature(seal, ev)).toBe("valid");
    const other = { ...seal, nonce: "n2" };
    // Another nonce is another challenge, which this signature does not cover.
    expect(await checkSealSignature(other, ev)).toBe("signature-invalid");
    expect(await checkSealSignature(seal, { ...ev, public_key: fakeSecurityKey().blob.toString("base64url") })).toBe("signature-invalid");
  });
});
