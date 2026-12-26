import { describe, expect, it } from "vitest";
import { opensInPanel, readWebAddress, refusesFrames } from "./webAddress.js";

const APP = "http://127.0.0.1:8080";

describe("readWebAddress", () => {
  it("adds https to a bare name and http to a server on this computer", () => {
    expect(readWebAddress("example.com/docs", APP)).toEqual({ ok: true, url: "https://example.com/docs", host: "example.com" });
    expect(readWebAddress("  localhost:5173 ", APP)).toMatchObject({ ok: true, url: "http://localhost:5173/" });
    expect(readWebAddress("127.0.0.1:3000/x", APP)).toMatchObject({ ok: true, url: "http://127.0.0.1:3000/x" });
    expect(readWebAddress("https://docs.rs/serde", APP)).toMatchObject({ ok: true, host: "docs.rs" });
  });

  it("refuses anything that is not a web page, in one plain line", () => {
    for (const bad of ["javascript:alert(1)", "data:text/html,hi", "file:///etc/passwd", "vbscript:x"]) {
      const r = readWebAddress(bad, APP);
      expect(r.ok, bad).toBe(false);
      if (!r.ok) expect(r.reason).toBe("Only web pages (http or https) open here.");
    }
    expect(readWebAddress("", APP)).toEqual({ ok: false, reason: "Type a web address." });
    expect(readWebAddress("two words", APP).ok).toBe(false);
    expect(readWebAddress("https://user:pw@example.com", APP)).toEqual({ ok: false, reason: "Leave sign-in details out of the address." });
  });

  it("never frames Control Rod's own pages", () => {
    expect(readWebAddress(`${APP}/packages/WP-1`, APP).ok).toBe(false);
    // Another port on the same computer is another site.
    expect(readWebAddress("http://127.0.0.1:5173", APP).ok).toBe(true);
  });
});

describe("refusesFrames and opensInPanel", () => {
  it("sends sites that refuse frames to a new tab, and their subdomains", () => {
    expect(refusesFrames("https://github.com/FlyFission/Control-Rod/pull/1")).toBe(true);
    expect(refusesFrames("https://docs.github.com/en")).toBe(true);
    expect(refusesFrames("https://flyfission.github.io/Control-Rod/")).toBe(false);
    expect(refusesFrames("https://notgithub.com/")).toBe(false);
    expect(opensInPanel("https://github.com/x", APP)).toBe(false);
    expect(opensInPanel("https://developer.mozilla.org/en-US/", APP)).toBe(true);
    expect(opensInPanel("mailto:a@b.c", APP)).toBe(false);
    expect(opensInPanel("#section", APP)).toBe(false);
    expect(opensInPanel(`${APP}/inbox`, APP)).toBe(false);
  });
});
