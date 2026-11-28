import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { postSignOffStatus, readStatusToken, signOffStatus, statusUrl, type SignOffFacts } from "../src/sign-off-status.js";

const sha = "0123456789abcdef0123456789abcdef01234567";
const other = "fedcba9876543210fedcba9876543210fedcba98";
const base = (over: Partial<SignOffFacts> = {}): SignOffFacts => ({
  owner: "FlyFission",
  repo: "Control-Rod",
  sha,
  reason: "accept",
  passkey: true,
  signer: "ben",
  signedAt: "2026-11-28T19:40:00.000Z",
  ...over,
});

describe("signOffStatus", () => {
  it("is pending while the work or the pre-check is open", () => {
    expect(signOffStatus(base({ reason: "in-work", passkey: false }))?.state).toBe("pending");
    expect(signOffStatus(base({ reason: "pre-check", passkey: false }))?.description).toBe("Pre-check. Sign-off is pending.");
  });

  it("is success only after a passkey acceptance of this exact commit", () => {
    const got = signOffStatus(base({ receiptUrl: "https://controlrod.example/packages/WP-1/receipt" }));
    expect(got?.state).toBe("success");
    expect(got?.description).toBe("Accepted by ben at 2026-11-28T19:40:00.000Z.");
    expect(got?.target_url).toBe("https://controlrod.example/packages/WP-1/receipt");
    expect(signOffStatus(base({ passkey: false }))?.state).toBe("pending");
  });

  it("fails a reject or a return, and names who signed", () => {
    expect(signOffStatus(base({ reason: "reject", passkey: false }))).toMatchObject({ state: "failure", description: "Rejected by ben at 2026-11-28T19:40:00.000Z." });
    expect(signOffStatus({ owner: "FlyFission", repo: "Control-Rod", sha, reason: "return", passkey: false })?.description).toBe("Returned.");
  });

  it("moves back to pending when a later commit replaces the accepted one", () => {
    const got = signOffStatus(base({ reason: "head", sha: other, passkey: true }));
    expect(got?.state).toBe("pending");
    expect(got?.description).toContain("later commit");
    expect(got?.target_url).toBeUndefined();
  });

  it("does not post without a full commit id", () => {
    expect(signOffStatus(base({ sha: "main" }))).toBeNull();
    expect(signOffStatus(base({ owner: "../x" }))).toBeNull();
  });
});

describe("postSignOffStatus", () => {
  it("posts each state to the statuses endpoint and keeps the token out of the body", async () => {
    const seen: { url: string; body: string; authorization: string }[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      seen.push({
        url: String(url),
        body: String(init?.body),
        authorization: new Headers(init?.headers).get("authorization") ?? "",
      });
      return new Response("{}", { status: 201 });
    };
    for (const facts of [
      base({ reason: "in-work", passkey: false }),
      base({ reason: "pre-check", passkey: false }),
      base(),
      base({ reason: "reject", passkey: false }),
      base({ reason: "return", passkey: false }),
      base({ reason: "head", sha: other }),
    ]) {
      await postSignOffStatus(fetchImpl, "status-token", facts);
    }
    expect(seen.map((s) => JSON.parse(s.body).state)).toEqual(["pending", "pending", "success", "failure", "failure", "pending"]);
    expect(seen.map((s) => s.url)).toEqual([
      statusUrl("FlyFission", "Control-Rod", sha),
      statusUrl("FlyFission", "Control-Rod", sha),
      statusUrl("FlyFission", "Control-Rod", sha),
      statusUrl("FlyFission", "Control-Rod", sha),
      statusUrl("FlyFission", "Control-Rod", sha),
      statusUrl("FlyFission", "Control-Rod", other),
    ]);
    expect(seen.every((s) => s.authorization === "Bearer status-token" && !s.body.includes("status-token"))).toBe(true);
  });
});

describe("readStatusToken", () => {
  it("reads a private file and refuses one other users can read", () => {
    const home = mkdtempSync(join(tmpdir(), "cr-status-"));
    const path = join(home, "github-status.token");
    writeFileSync(path, "status-token\n", { mode: 0o600 });
    chmodSync(path, 0o600);
    expect(readStatusToken(home)).toBe("status-token");
    chmodSync(path, 0o644);
    expect(readStatusToken(home)).toBeNull();
  });
});
