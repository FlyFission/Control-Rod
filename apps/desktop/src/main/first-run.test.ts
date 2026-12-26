import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { isRegistered, readSetupCode, setupUrl, waitForRegistration } from "./first-run.js";

const json = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("setupUrl", () => {
  it("puts the code (and name) in the fragment of this Mac's own address", () => {
    expect(setupUrl("http://127.0.0.1:7300", "AB12-CD34-EF56-7890")).toBe("http://127.0.0.1:7300/#setup=AB12-CD34-EF56-7890");
    expect(setupUrl("http://localhost:7300", "AB12-CD34-EF56-7890", "Ben Huffer")).toBe("http://localhost:7300/#setup=AB12-CD34-EF56-7890&name=Ben%20Huffer");
  });
  it("never uses a query string, and cuts the name to 60 characters", () => {
    const url = setupUrl("http://localhost:7300", "AB12-CD34-EF56-7890", "n".repeat(100))!;
    expect(new URL(url).search).toBe("");
    expect(decodeURIComponent(url.split("name=")[1]!)).toHaveLength(60);
  });
  it("refuses an address that is not this Mac", () => {
    expect(setupUrl("https://example.com", "AB12-CD34-EF56-7890")).toBeUndefined();
    expect(setupUrl("http://192.168.1.5:7300", "AB12-CD34-EF56-7890")).toBeUndefined();
    expect(setupUrl("not a url", "AB12-CD34-EF56-7890")).toBeUndefined();
  });
  it("opens the plain page when there is no usable code", () => {
    expect(setupUrl("http://localhost:7300")).toBe("http://localhost:7300/");
    expect(setupUrl("http://localhost:7300", "x&y=1")).toBe("http://localhost:7300/");
  });
});

describe("readSetupCode", () => {
  const home = mkdtempSync(join(tmpdir(), "cr-setup-"));
  it("reads the code from the folder CONTROLROD_HOME names", () => {
    writeFileSync(join(home, "setup-code"), "AB12-CD34-EF56-7890\n");
    expect(readSetupCode({ CONTROLROD_HOME: home })).toBe("AB12-CD34-EF56-7890");
  });
  it("gives nothing for a missing file, an empty file or something that is not a code", () => {
    const empty = mkdtempSync(join(tmpdir(), "cr-setup-"));
    expect(readSetupCode({ CONTROLROD_HOME: empty })).toBeUndefined();
    writeFileSync(join(empty, "setup-code"), "\n");
    expect(readSetupCode({ CONTROLROD_HOME: empty })).toBeUndefined();
    writeFileSync(join(empty, "setup-code"), "not a code; rm -rf\n");
    expect(readSetupCode({ CONTROLROD_HOME: empty })).toBeUndefined();
    rmSync(empty, { recursive: true });
  });
});

describe("isRegistered", () => {
  it("reads registered from /auth/session", async () => {
    expect(await isRegistered("http://localhost:7300", json(200, { registered: true }))).toBe(true);
    expect(await isRegistered("http://localhost:7300", json(200, { registered: false }))).toBe(false);
    expect(await isRegistered("http://localhost:7300", json(500, {}))).toBe(false);
  });
});

describe("waitForRegistration", () => {
  it("polls until registered, then calls back once", async () => {
    let checks = 0;
    let done = 0;
    await waitForRegistration({ check: async () => ++checks === 3, stopped: () => false, onRegistered: () => void done++, sleep: async () => undefined });
    expect([checks, done]).toEqual([3, 1]);
  });
  it("stops without calling back when the window closes", async () => {
    let checks = 0;
    let closed = false;
    await waitForRegistration({
      check: async () => { checks++; closed = true; return false; },
      stopped: () => closed,
      onRegistered: () => { throw new Error("must not be called"); },
      sleep: async () => undefined,
    });
    expect(checks).toBe(1);
  });
});
