import { describe, expect, it } from "vitest";
import { hasSession, safeRoute, signInUrl } from "./sign-in.js";

const json = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("desktop sign-in", () => {
  it("keeps only paths inside Control Rod", () => {
    expect(safeRoute("/board")).toBe("/board");
    expect(safeRoute("//evil.example")).toBe("/");
    expect(safeRoute("https://evil.example")).toBe("/");
    expect(safeRoute(undefined)).toBe("/");
  });

  it("puts the one-time code on the window's own address and route", async () => {
    const url = await signInUrl("http://127.0.0.1:7300", "/board?x=1", "tok", json(200, { url: "http://localhost:7300/#signin=abc_DEF-123" }));
    expect(url).toBe("http://127.0.0.1:7300/board?x=1#signin=abc_DEF-123");
  });

  it("opens the setup page with the setup code in the fragment before anyone is set up", async () => {
    const url = await signInUrl("http://127.0.0.1:7300", "/board", "tok", json(200, { url: "http://localhost:7300/#setup=AB12-CD34-EF56-7890" }));
    expect(url).toBe("http://127.0.0.1:7300/#setup=AB12-CD34-EF56-7890");
    expect(new URL(url!).search).toBe("");
    expect(await signInUrl("https://example.com", "/", "tok", json(200, { url: "http://localhost:7300/#setup=AB12-CD34-EF56-7890" }))).toBeUndefined();
    expect(await signInUrl("http://127.0.0.1:7300", "/", "tok", json(200, { url: "http://localhost:7300/#setup=bad code" }))).toBeUndefined();
  });

  it("gives nothing without a token, off this Mac, or when refused", async () => {
    const ok = json(200, { url: "http://localhost:7300/#signin=abc" });
    expect(await signInUrl("http://127.0.0.1:7300", "/", "", ok)).toBeUndefined();
    expect(await signInUrl("https://example.com", "/", "tok", ok)).toBeUndefined();
    expect(await signInUrl("http://127.0.0.1:7300", "/", "tok", json(401, { code: "unauthorized" }))).toBeUndefined();
  });

  it("reads a live session from /auth/session", async () => {
    expect(await hasSession("http://127.0.0.1:7300", "cr_session=x", json(200, { signed_in: true }))).toBe(true);
    expect(await hasSession("http://127.0.0.1:7300", "cr_session=x", json(200, { signed_in: false }))).toBe(false);
    expect(await hasSession("http://127.0.0.1:7300", "", json(200, { signed_in: true }))).toBe(false);
  });
});
