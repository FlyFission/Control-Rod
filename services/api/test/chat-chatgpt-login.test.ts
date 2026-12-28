import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { chmod, mkdtemp, readFile, readdir, rename, rm, stat, symlink } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { signInWithChatGPT } from "../src/chat/chatgpt-login.js";

const interactive = vi.hoisted(() => vi.fn(() => true));
vi.mock("node:tty", () => ({ isatty: interactive }));
const issuer = "https://auth.openai.com";
const client = "oaiapp_fixture";
const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), use: "sig", alg: "RS256", kid: "test" };
const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
function identity(nonce: string, overrides: Record<string, unknown>) {
  const header = encode({ alg: "RS256", kid: "test" });
  const claims = encode({
    iss: issuer,
    aud: client,
    nonce,
    sub: "owner",
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...overrides,
  });
  const data = header + "." + claims;
  return data + "." + sign("RSA-SHA256", Buffer.from(data), privateKey).toString("base64url");
}

let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "control-rod-login-"));
  interactive.mockReturnValue(true);
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw Error("unexpected network request");
    }),
  );
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await rm(home, { recursive: true, force: true });
});

test("refuses to expose a sign-in URL to redirected output", async () => {
  interactive.mockReturnValue(false);
  const output = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  await expect(signInWithChatGPT(home)).rejects.toThrow(/interactive terminal/);
  expect(output).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
  expect(await readdir(home)).toEqual([]);
});

// Only the loopback callback uses a socket. All issuer calls are synthetic.
function fakeIssuer() {
  const config = {
    params: {} as Record<string, string>,
    claims: {} as Record<string, unknown>,
    scopes: "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct",
    key: jwk,
    denyRefresh: false,
    wrongStateFirst: false,
  };
  const attempts: URL[] = [];
  const grants: URLSearchParams[] = [];
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    const url = String(chunk).match(/https:\/\/auth\.openai\.com\/api\/accounts\/authorize\?\S+/)?.[0];
    if (!url) return true;
    const auth = new URL(url);
    attempts.push(auth);
    const params = auth.searchParams;
    const callback = new URL(params.get("redirect_uri")!);
    if (callback.hostname !== "127.0.0.1" || callback.pathname !== "/auth/callback") throw new Error("bad callback");
    callback.search = new URLSearchParams({
      code: "one-use-code",
      state: params.get("state")!,
      ...(params.get("client_id") === "dynamic_agent_client" ? { client_id: client } : {}),
      ...config.params,
    }).toString();
    const send = () => get(callback, (response) => response.resume()).on("error", () => {});
    if (config.wrongStateFirst) {
      const forged = new URL(callback);
      forged.searchParams.set("state", "unrelated");
      forged.searchParams.set("code", "foreign-code");
      get(forged, (response) => {
        response.resume();
        response.once("end", send);
      }).on("error", () => {});
    } else send();
    return true;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, opts: RequestInit) => {
      if (opts.redirect !== "error" || !opts.signal) throw new Error("unbounded exchange");
      if (url === issuer + "/.well-known/jwks.json") return Response.json({ keys: [config.key] });
      if (url !== issuer + "/api/accounts/oauth/token" || opts.method !== "POST") throw new Error("wrong target");
      const body = new URLSearchParams(String(opts.body));
      grants.push(body);
      if (config.denyRefresh && body.get("grant_type") === "refresh_token")
        return new Response("sensitive error", { status: 400 });
      return Response.json({
        access_token: "sample-access-" + grants.length,
        refresh_token: "sample-refresh-" + grants.length,
        id_token: identity(attempts.at(-1)!.searchParams.get("nonce")!, config.claims),
        token_type: "Bearer",
        scope: config.scopes,
        expires_in: 3600,
      });
    }),
  );
  return { config, attempts, grants };
}

test("binds a one-time callback and PKCE to the issued client, then reuses only the registration", async () => {
  const { attempts, grants } = fakeIssuer();
  const getBearer = await signInWithChatGPT(home);
  expect(await getBearer()).toBe("sample-access-1");
  const first = attempts[0]!.searchParams;
  const grant = grants[0]!;
  expect(first.get("client_id")).toBe("dynamic_agent_client");
  expect(first.get("agent_name_hint")).toBe("Control Rod");
  expect(first.get("ext_agent_host_id")).toMatch(/^urn:uuid:/);
  expect(first.get("code_challenge_method")).toBe("S256");
  expect(first.get("code_challenge")).toBe(
    createHash("sha256").update(grant.get("code_verifier")!).digest("base64url"),
  );
  expect(grant.get("redirect_uri")).toBe(first.get("redirect_uri"));
  expect(grant.get("client_id")).toBe(client);
  expect(grant.get("resource")).toBe("https://api.openai.com/v1");
  expect(grant.get("code")).toBe("one-use-code");
  expect(grant.has("client_secret")).toBe(false);
  expect(await (await signInWithChatGPT(home))()).toBe("sample-access-2");
  const next = attempts[1]!.searchParams;
  expect(next.get("client_id")).toBe(client);
  expect(next.has("agent_name_hint")).toBe(false);
  expect(next.get("ext_agent_host_id")).toBe(first.get("ext_agent_host_id"));
  for (const field of ["state", "nonce", "code_challenge"]) expect(next.get(field)).not.toBe(first.get(field));
  const dir = join(home, "chatgpt");
  expect((await stat(dir)).mode & 0o777).toBe(0o700);
  expect((await readdir(dir)).sort()).toEqual(["account.json", "host.json"]);
  for (const name of await readdir(dir)) {
    const path = join(dir, name);
    expect((await stat(path)).mode & 0o777).toBe(0o600);
    expect(await readFile(path, "utf8")).not.toMatch(/sample-|one-use-code|token|verifier/);
  }
});

test("parallel requests share a rotating refresh and never replay a failed grant", async () => {
  const { grants, config } = fakeIssuer();
  const getBearer = await signInWithChatGPT(home);
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now + 3590_000);
  expect(await Promise.all([getBearer(), getBearer(), getBearer()])).toEqual(Array(3).fill("sample-access-2"));
  expect(grants).toHaveLength(2);
  expect(Object.fromEntries(grants[1]!)).toEqual({
    client_id: client,
    grant_type: "refresh_token",
    refresh_token: "sample-refresh-1",
    resource: "https://api.openai.com/v1",
  });
  clock.mockReturnValue(now + 7180_000);
  config.denyRefresh = true;
  await expect(getBearer()).rejects.toThrow(/ChatGPT sign-in failed/);
  await expect(getBearer()).rejects.toThrow(/ChatGPT sign-in failed/);
  expect(grants).toHaveLength(3);
  expect(grants[2]!.get("refresh_token")).toBe("sample-refresh-2");
});

test.each([
  "declined",
  "missing client",
  "wrong audience",
  "wrong issuer",
  "nonce",
  "expired",
  "wrong key",
  "wrong scope",
  "account changed",
  "client changed",
])("refuses %s", async (problem) => {
  const { config, grants } = fakeIssuer();
  switch (problem) {
    case "declined":
      config.params.error = "access_denied";
      break;
    case "missing client":
      config.params.client_id = "dynamic_agent_client";
      break;
    case "wrong audience":
      config.claims.aud = "dynamic_agent_client";
      break;
    case "wrong issuer":
      config.claims.iss = "https://other.invalid";
      break;
    case "nonce":
      config.claims.nonce = "other";
      break;
    case "expired":
      config.claims.exp = 0;
      break;
    case "wrong key":
      config.key = {
        ...jwk,
        n: generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ format: "jwk" }).n!,
      };
      break;
    case "wrong scope":
      config.scopes = "openid email offline_access resource.invoke";
      break;
    case "account changed":
      await signInWithChatGPT(home);
      config.claims.sub = "other";
      break;
    case "client changed":
      await signInWithChatGPT(home);
      config.params.client_id = "oaiapp_other";
      break;
  }
  await expect(signInWithChatGPT(home)).rejects.toThrow(/ChatGPT sign-in failed/);
  if (problem === "declined" || problem === "missing client") expect(grants).toHaveLength(0);
  if (problem === "client changed") expect(grants).toHaveLength(1);
  if (problem.endsWith("changed"))
    expect(JSON.parse(await readFile(join(home, "chatgpt/account.json"), "utf8")).subject).toBe("owner");
  else expect(await readdir(join(home, "chatgpt"))).toEqual(["host.json"]);
});

test("rejects an unrelated loopback callback before redeeming the real code exactly once", async () => {
  const { config, grants } = fakeIssuer();
  config.wrongStateFirst = true;
  await signInWithChatGPT(home);
  expect(grants).toHaveLength(1);
  expect(grants[0]?.get("code")).toBe("one-use-code");
});

test.each(["permissions", "link"])("refuses unsafe saved account %s before opening authorization", async (problem) => {
  const { attempts } = fakeIssuer();
  await signInWithChatGPT(home);
  const file = join(home, "chatgpt", "account.json");
  if (problem === "permissions") await chmod(file, 0o644);
  else {
    await rename(file, file + ".backup");
    await symlink(file + ".backup", file);
  }
  await expect(signInWithChatGPT(home)).rejects.toThrow(/ChatGPT sign-in failed/);
  expect(attempts).toHaveLength(1);
});
