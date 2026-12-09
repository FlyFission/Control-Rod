import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { buildApp } from "../src/app.js";
import { hashToken } from "../src/auth.js";
import { DAEMON_TOKEN, ORIGIN, RP_ID, type Harness, startHarness } from "./harness.js";

/** Exercise the real static plugin: the ordinary API harness does not enable webDir. */
describe("built web serving", () => {
  let h: Harness;
  let app: FastifyInstance;
  let dir: string;
  const extra: FastifyInstance[] = [];

  /** An app on the same fixture web folder with an explicit tile setting (never the process environment). */
  async function appWithTiles(mapTileUrl: string): Promise<FastifyInstance> {
    const a = buildApp({
      db: h.db,
      root: resolve(fileURLToPath(new URL("../../../", import.meta.url))),
      auth: { rpID: RP_ID, rpName: "Control Rod", origins: [ORIGIN], daemonTokenHash: hashToken(DAEMON_TOKEN) },
      webDir: join(dir, "web"),
      sweepSeconds: 0,
      mapTileUrl,
    });
    await a.ready();
    extra.push(a);
    return a;
  }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "cr-static-"));
    const webDir = join(dir, "web");
    mkdirSync(join(webDir, "assets"), { recursive: true });
    writeFileSync(join(webDir, "index.html"), "<!doctype html><title>Control Rod fixture</title>");
    writeFileSync(join(webDir, "assets", "app.js"), "console.log('fixture');");
    writeFileSync(join(dir, "outside.txt"), "outside the static root");
    h = await startHarness();
    app = buildApp({
      db: h.db,
      root: resolve(fileURLToPath(new URL("../../../", import.meta.url))),
      auth: { rpID: RP_ID, rpName: "Control Rod", origins: [ORIGIN], daemonTokenHash: hashToken(DAEMON_TOKEN) },
      webDir,
      sweepSeconds: 0,
      mapTileUrl: "",
    });
    await app.ready();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    for (const a of extra) await a.close();
    await h?.stop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("serves the shell and a deep browser navigation", async () => {
    for (const url of ["/", "/packages/example"]) {
      const res = await app.inject({ url, headers: { accept: "text/html" } });
      expect(res.statusCode).toBe(200);
      expect(res.headers["content-type"]).toContain("text/html");
      expect(res.body).toContain("Control Rod fixture");
    }
  });

  it("puts a strict Content-Security-Policy on the app's HTML, and leaves no door for injected script", async () => {
    for (const url of ["/", "/index.html", "/packages/example"]) {
      const res = await app.inject({ url, headers: { accept: "text/html" } });
      const csp = String(res.headers["content-security-policy"]);
      expect(csp, url).toContain("default-src 'self'");
      expect(csp).toContain("script-src 'self'");
      expect(csp).toContain("style-src 'self' 'unsafe-inline'");
      expect(csp).toContain("img-src 'self' data: blob:;");
      expect(csp).toContain("font-src 'self' data:");
      expect(csp).toContain("object-src 'none'");
      expect(csp).toContain("base-uri 'none'");
      expect(csp).toContain("frame-ancestors 'none'");
      // The side panel's browser frames web pages; nothing else widens.
      expect(csp).toContain("frame-src 'self' http: https:");
      expect(csp).toContain("connect-src 'self'");
      expect(csp).not.toMatch(/script-src[^;]*('unsafe-inline'|'unsafe-eval'|\*|https?:)/);
    }
    // The static plugin's own answer for the shell carries it too.
    const direct = await app.inject({ url: "/index.html" });
    expect(String(direct.headers["content-security-policy"])).toContain("script-src 'self'");
  });

  it("allows no outside host and adds no tile meta tag when the tile setting is unset", async () => {
    for (const url of ["/", "/index.html", "/packages/example"]) {
      const res = await app.inject({ url, headers: { accept: "text/html" } });
      expect(res.body, url).not.toContain("controlrod-map-tile-url");
      expect(String(res.headers["content-security-policy"])).not.toMatch(/https?:\/\//);
    }
  });

  it("allows the configured tile origin in img-src and puts the escaped template in a meta tag", async () => {
    const tiles = await appWithTiles('https://{s}.tiles.example.org/{z}/{x}/{y}.png?a=1&b=2');
    for (const url of ["/", "/index.html", "/packages/example"]) {
      const res = await tiles.inject({ url, headers: { accept: "text/html" } });
      const csp = String(res.headers["content-security-policy"]);
      expect(csp, url).toContain("img-src 'self' data: blob: https://*.tiles.example.org;");
      expect(csp).toContain("font-src 'self' data:");
      expect(res.body).toContain(
        '<meta name="controlrod-map-tile-url" content="https://{s}.tiles.example.org/{z}/{x}/{y}.png?a=1&amp;b=2">',
      );
      expect(res.body).toContain("Control Rod fixture");
    }
    const plain = await appWithTiles("http://127.0.0.1:8080/{z}/{x}/{y}.png");
    const res = await plain.inject({ url: "/", headers: { accept: "text/html" } });
    expect(String(res.headers["content-security-policy"])).toContain("img-src 'self' data: blob: http://127.0.0.1:8080;");
  });

  it("treats an invalid tile setting as unset and warns once", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      for (const bad of [
        "http://tiles.example.org/{z}/{x}/{y}.png",
        "https://tiles.example.org/{z}/{x}.png",
        "https://tiles.example.org;script-src */{z}/{x}/{y}.png",
        "https://user:pw@tiles.example.org/{z}/{x}/{y}.png",
        "https://tiles.{s}.example.org/{z}/{x}/{y}.png",
        "javascript:alert({z}{x}{y})",
        "https://a.com;sandbox/{z}/{x}/{y}",
        "https://a.com,default-src/{z}/{x}/{y}",
        "https://a.com'/{z}/{x}/{y}",
        "https://*.a.com/{z}/{x}/{y}",
        "https://a{s}.com/{z}/{x}/{y}",
        "https://{s}.com/{z}/{x}/{y}",
        "https://a.com/{z}/{x}/{y}\nsandbox",
        "https://a.com/{z}/\t{x}/{y}",
        "https://a.com/{z}/{x}/{y}\"><script>",
        "https://a.com/{z}/{x}/{y}`",
        "http://{s}.localhost/{z}/{x}/{y}",
      ]) {
        warn.mockClear();
        const a = await appWithTiles(bad);
        const res = await a.inject({ url: "/", headers: { accept: "text/html" } });
        expect(res.body, bad).not.toContain("controlrod-map-tile-url");
        expect(String(res.headers["content-security-policy"]), bad).toContain("img-src 'self' data: blob:;");
        expect(String(res.headers["content-security-policy"]), bad).not.toMatch(/https?:\/\//);
        expect(String(res.headers["content-security-policy"]).split("; ").length, bad).toBe(11);
        expect(warn, bad).toHaveBeenCalledTimes(1);
      }
    } finally {
      warn.mockRestore();
    }
  });

  it("treats an empty tile setting as unset without a warning", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const a = await appWithTiles("");
      const res = await a.inject({ url: "/", headers: { accept: "text/html" } });
      expect(res.body).not.toContain("controlrod-map-tile-url");
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  it("serves GET /index.html with the meta tag and the static plugin's caching headers when a tile source is set", async () => {
    const tiles = await appWithTiles("https://tiles.example.org/{z}/{x}/{y}.png");
    const plain = await app.inject({ url: "/index.html" });
    const res = await tiles.inject({ url: "/index.html" });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('<meta name="controlrod-map-tile-url" content="https://tiles.example.org/{z}/{x}/{y}.png">');
    expect(res.headers["content-type"]).toContain("text/html");
    expect(res.headers["cache-control"]).toBe(plain.headers["cache-control"]);
    expect(res.headers["last-modified"]).toBe(plain.headers["last-modified"]);
    expect(res.headers["etag"]).toBeTruthy();
    const again = await tiles.inject({ url: "/index.html", headers: { "if-none-match": String(res.headers["etag"]) } });
    expect(again.statusCode).toBe(304);
  });

  it("answers 404, not 500, when index.html is missing and a tile source is set", async () => {
    const empty = mkdtempSync(join(tmpdir(), "cr-static-empty-"));
    try {
      const a = buildApp({
        db: h.db,
        root: resolve(fileURLToPath(new URL("../../../", import.meta.url))),
        auth: { rpID: RP_ID, rpName: "Control Rod", origins: [ORIGIN], daemonTokenHash: hashToken(DAEMON_TOKEN) },
        webDir: empty,
        sweepSeconds: 0,
        mapTileUrl: "https://tiles.example.org/{z}/{x}/{y}.png",
      });
      extra.push(a);
      await a.ready();
      for (const url of ["/", "/index.html"]) {
        const res = await a.inject({ url, headers: { accept: "text/html" } });
        expect(res.statusCode, url).toBe(404);
      }
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  it("serves built assets and refuses files outside the configured root", async () => {
    const asset = await app.inject({ url: "/assets/app.js" });
    expect(asset.statusCode).toBe(200);
    expect(asset.body).toBe("console.log('fixture');");
    for (const url of ["/assets/missing.js", "/%2e%2e/outside.txt"]) {
      const res = await app.inject({ url });
      expect(res.statusCode).toBe(404);
      expect(res.body).not.toContain("outside the static root");
    }
  });

  it("keeps JSON API and artifact navigation behind the person guard", async () => {
    const api = await app.inject({ url: "/packages", headers: { accept: "application/json" } });
    expect(api.statusCode).toBe(401);
    expect(api.json().code).toBe("signed-out");
    const artifact = await app.inject({ url: "/packages/example/outputs/report.svg", headers: { accept: "text/html" } });
    expect(artifact.statusCode).toBe(401);
    expect(artifact.body).not.toContain("Control Rod fixture");
  });
});
