import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import type { Db } from "./db/index.js";
import { appOrigins, extractAllowedHosts, isAllowedHostHeader, permittedOrigins, relyingPartyId } from "./host-guard.js";

describe("appOrigins", () => {
  it("allows the Vite dev origin only when the server runs with CONTROLROD_DEV=1", () => {
    expect(appOrigins("http://localhost:7300", { CONTROLROD_DEV: "1" })).toEqual(["http://localhost:7300", "http://localhost:5173"]);
    expect(appOrigins("http://localhost:7300", {})).toEqual(["http://localhost:7300"]);
    // NODE_ENV alone no longer turns it on: a production or test run, or one with it set by accident, stays closed.
    expect(appOrigins("http://localhost:7300", { NODE_ENV: "development" })).toEqual(["http://localhost:7300"]);
    expect(appOrigins("http://localhost:7300", { CONTROLROD_DEV: "0" })).toEqual(["http://localhost:7300"]);
  });

  it("drops the dev origin from any list outside development, even as the primary origin", () => {
    expect(permittedOrigins(["http://localhost:5173"], {})).toEqual([]);
    expect(permittedOrigins(["http://localhost:5173/"], {})).toEqual([]);
    expect(permittedOrigins(["http://localhost:7300", "http://localhost:5173"], {})).toEqual(["http://localhost:7300"]);
    expect(permittedOrigins(["http://localhost:5173"], { CONTROLROD_DEV: "1" })).toEqual(["http://localhost:5173"]);
  });
});

describe("relyingPartyId", () => {
  it("follows the address the app is served from, so a team address needs no second setting", () => {
    expect(relyingPartyId("http://localhost:7300", {})).toBe("localhost");
    expect(relyingPartyId("https://studio.example.ts.net", {})).toBe("studio.example.ts.net");
    expect(relyingPartyId("https://studio.example.ts.net:8443/", {})).toBe("studio.example.ts.net");
  });

  it("keeps an explicit CONTROLROD_RP_ID, and falls back to localhost for an address it cannot read", () => {
    expect(relyingPartyId("https://studio.example.ts.net", { CONTROLROD_RP_ID: "example.ts.net" })).toBe("example.ts.net");
    expect(relyingPartyId("https://studio.example.ts.net", { CONTROLROD_RP_ID: "  " })).toBe("studio.example.ts.net");
    expect(relyingPartyId("not a url", {})).toBe("localhost");
  });
});

describe("the dev origin in a built app (the list the write check and WebAuthn both read)", () => {
  const prev = process.env.CONTROLROD_DEV;
  afterEach(() => {
    if (prev === undefined) delete process.env.CONTROLROD_DEV;
    else process.env.CONTROLROD_DEV = prev;
  });
  // A db that answers the one question /auth/logout asks, so a write that passes the origin check succeeds.
  const db = { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as Db;
  const build = () =>
    buildApp({ db, root: process.cwd(), sweepSeconds: 0, publishPullRequests: false,
      auth: { rpID: "localhost", rpName: "Control Rod", origins: ["http://localhost:5173"], daemonTokenHash: "0".repeat(64) } });
  const write = (app: ReturnType<typeof buildApp>) => app.inject({ method: "POST", url: "/auth/logout", headers: { origin: "http://localhost:5173" } });

  it("refuses a write from it outside development, even when it was handed in as the primary origin", async () => {
    delete process.env.CONTROLROD_DEV;
    const app = build();
    try {
      const res = await write(app);
      expect(res.statusCode).toBe(403);
      expect(res.json().code).toBe("cross-origin");
    } finally {
      await app.close();
    }
  });

  it("lets it through in development", async () => {
    process.env.CONTROLROD_DEV = "1";
    const app = build();
    try {
      const res = await write(app);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.json()).toMatchObject({ signed_in: false });
    } finally {
      await app.close();
    }
  });
});

describe("extractAllowedHosts", () => {
  it("extracts normalized hostnames from origins and envValue", () => {
    const allowed = extractAllowedHosts(
      ["https://App.Example.COM:8443", "http://localhost:5173"],
      "control.internal, api.example.org:9000, https://console.example.net/path",
    );
    expect(allowed.has("app.example.com")).toBe(true);
    expect(allowed.has("localhost")).toBe(true);
    expect(allowed.has("control.internal")).toBe(true);
    expect(allowed.has("api.example.org")).toBe(true);
    expect(allowed.has("console.example.net")).toBe(true);
  });

  it("rejects wildcards and malformed entries", () => {
    const allowed = extractAllowedHosts(
      ["https://*", "not-a-url", "https://user:pass@secret.example.com"],
      "*, *.example.com, bad host, user@host.com, host/path, host:99999, host:abc, host:, , valid.example.com",
    );
    expect([...allowed]).toEqual(["valid.example.com"]);
  });

  it("handles IPv4 and bracketed IPv6 entries", () => {
    const allowed = extractAllowedHosts(["http://127.0.0.1:4100", "http://[::1]:4100"], "[2001:db8::1]:8443, 10.0.0.5");
    expect(allowed.has("127.0.0.1")).toBe(true);
    expect(allowed.has("::1")).toBe(true);
    expect(allowed.has("2001:db8::1")).toBe(true);
    expect(allowed.has("10.0.0.5")).toBe(true);
  });
});

describe("isAllowedHostHeader", () => {
  const configured = extractAllowedHosts(["https://control.example.com:8443"], "ops.internal");

  it("allows localhost and valid *.localhost subdomains with optional ports", () => {
    for (const host of [
      "localhost",
      "LOCALHOST",
      "localhost:80",
      "localhost:4100",
      "localhost:65535",
      "app.localhost",
      "a.b.localhost:8080",
      "my-service.LOCALHOST:443",
    ]) {
      expect(isAllowedHostHeader(host, configured), host).toBe(true);
    }
  });

  it("rejects malformed *.localhost subdomains", () => {
    for (const host of [".localhost", "..localhost", "-bad.localhost", "bad-.localhost", "localhost.evil.com"]) {
      expect(isAllowedHostHeader(host, configured), host).toBe(false);
    }
  });

  it("allows IPv4 and bracketed IPv6 literals with optional ports", () => {
    for (const host of [
      "127.0.0.1",
      "127.0.0.1:4100",
      "192.168.1.50:8080",
      "0.0.0.0:3000",
      "[::1]",
      "[::1]:4100",
      "[fe80::1]",
      "[2001:db8::1]:443",
    ]) {
      expect(isAllowedHostHeader(host, configured), host).toBe(true);
    }
  });

  it("rejects malformed IPv4 and IPv6 literals", () => {
    for (const host of [
      "::1",
      "[::1",
      "[::1]extra",
      "[::1]:",
      "[::1]:abc",
      "[::1]:65536",
      "[not-an-ip]",
      "999.0.0.1",
      "127.0.0.1.1",
    ]) {
      expect(isAllowedHostHeader(host, configured), host).toBe(false);
    }
  });

  it("allows explicitly configured hosts case-insensitively and rejects unknown hosts", () => {
    expect(isAllowedHostHeader("control.example.com", configured)).toBe(true);
    expect(isAllowedHostHeader("CONTROL.EXAMPLE.COM:8443", configured)).toBe(true);
    expect(isAllowedHostHeader("ops.internal:3000", configured)).toBe(true);

    expect(isAllowedHostHeader("evil.example.com", configured)).toBe(false);
    expect(isAllowedHostHeader("sub.control.example.com", configured)).toBe(false);
  });

  it("rejects wildcard even if manually inserted into allowedHosts", () => {
    const withWildcard = new Set(["*"]);
    expect(isAllowedHostHeader("*", withWildcard)).toBe(false);
    expect(isAllowedHostHeader("evil.example.com", withWildcard)).toBe(false);
  });

  it("rejects missing, empty, whitespace, credential, path, and malformed-port headers", () => {
    for (const host of [
      undefined,
      "",
      " ",
      " localhost",
      "localhost ",
      "local host",
      "localhost\t",
      "localhost\r\nX-Injected: 1",
      "user@localhost",
      "localhost@evil.com",
      "localhost/admin",
      "localhost?x=1",
      "localhost#frag",
      "localhost\\admin",
      "localhost, evil.com",
      "localhost:",
      "localhost:0",
      "localhost:080",
      "localhost:65536",
      "localhost:abc",
      "localhost:-1",
      "localhost:+80",
      "localhost:80:80",
      ":80",
    ]) {
      expect(isAllowedHostHeader(host, configured), String(host)).toBe(false);
    }
  });
});

describe("app onRequest host allowlist", () => {
  const prevEnv = process.env.CONTROLROD_ALLOWED_HOSTS;

  afterEach(() => {
    if (prevEnv === undefined) delete process.env.CONTROLROD_ALLOWED_HOSTS;
    else process.env.CONTROLROD_ALLOWED_HOSTS = prevEnv;
  });

  function makeApp() {
    const stubDb = {} as Db;
    return buildApp({
      db: stubDb,
      root: process.cwd(),
      sweepSeconds: 0,
      publishPullRequests: false,
      auth: {
        rpID: "localhost",
        rpName: "Control Rod",
        origins: ["https://control.example.com"],
        daemonTokenHash: "0".repeat(64),
      },
    });
  }

  it("allows Fastify inject default localhost, loopback, and configured hosts", async () => {
    process.env.CONTROLROD_ALLOWED_HOSTS = "ops.internal";
    const app = makeApp();
    try {
      const def = await app.inject({ method: "GET", url: "/health" });
      expect(def.statusCode).toBe(200);

      const loopback = await app.inject({ method: "GET", url: "/health", headers: { host: "127.0.0.1:4100" } });
      expect(loopback.statusCode).toBe(200);

      const ipv6 = await app.inject({ method: "GET", url: "/health", headers: { host: "[::1]:4100" } });
      expect(ipv6.statusCode).toBe(200);

      const originHost = await app.inject({ method: "GET", url: "/health", headers: { host: "control.example.com" } });
      expect(originHost.statusCode).toBe(200);

      const envHost = await app.inject({ method: "GET", url: "/health", headers: { host: "ops.internal:8443" } });
      expect(envHost.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it("returns 403 invalid-host for disallowed or malformed Host headers", async () => {
    const app = makeApp();
    try {
      const rebind = await app.inject({ method: "GET", url: "/health", headers: { host: "evil.example.com" } });
      expect(rebind.statusCode).toBe(403);
      expect(rebind.json()).toMatchObject({ code: "invalid-host" });

      const malformed = await app.inject({ method: "GET", url: "/health", headers: { host: "user@localhost" } });
      expect(malformed.statusCode).toBe(403);
      expect(malformed.json()).toMatchObject({ code: "invalid-host" });
    } finally {
      await app.close();
    }
  });
});
