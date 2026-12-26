import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { notifySignOff, postSignOffStatus, readStatusToken, resolveSignOff, signOffStatus, statusUrl, type SignOffDecision, type SignOffFacts } from "../src/sign-off-status.js";
import type { Db } from "../src/db/index.js";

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

const capture = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const published = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const pushed = "cccccccccccccccccccccccccccccccccccccccc";
const passkey: SignOffDecision = {
  kind: "accept",
  actor: { kind: "human", id: "ben" },
  assertion: { credential_id: "cred-1" },
  decided_at: "2026-11-28T19:40:00.000Z",
};

describe("resolveSignOff", () => {
  it("posts success only on the verified remote head after a stored passkey, never on the capture head", () => {
    const ok = resolveSignOff({ owner: "FlyFission", repo: "Control-Rod", captureSha: capture, publishedSha: published, remoteSha: published, reason: "accept", decision: passkey });
    expect(ok?.sha).toBe(published);
    expect(ok?.passkey).toBe(true);
    expect(signOffStatus(ok!)?.state).toBe("success");
    const moved = resolveSignOff({ owner: "FlyFission", repo: "Control-Rod", captureSha: capture, publishedSha: published, remoteSha: pushed, reason: "accept", decision: passkey });
    expect(moved?.sha).toBe(pushed);
    expect(signOffStatus(moved!)?.state).toBe("pending");
    const stale = resolveSignOff({ owner: "FlyFission", repo: "Control-Rod", captureSha: capture, publishedSha: published, remoteSha: capture, reason: "accept", decision: passkey });
    expect(stale?.sha).toBe(capture);
    expect(stale?.passkey).toBe(false);
    expect(signOffStatus(stale!)?.state).toBe("pending");
    const rejected = resolveSignOff({ owner: "FlyFission", repo: "Control-Rod", captureSha: capture, existingSha: capture, reason: "reject", decision: { kind: "reject", actor: { kind: "human", id: "ben" }, decided_at: "2026-11-28T19:41:00.000Z" } });
    expect(rejected?.sha).toBe(capture);
    expect(signOffStatus(rejected!)?.state).toBe("failure");
    expect(resolveSignOff({ owner: "FlyFission", repo: "Control-Rod", captureSha: capture, reason: "return", decision: { kind: "return", actor: { kind: "human", id: "ben" } } })).toBeNull();
  });

  it("does not treat an actor id or a policy assertion as a passkey", () => {
    const actorOnly: SignOffDecision = { kind: "accept", actor: { kind: "human", id: "ben" }, decided_at: "2026-11-28T19:40:00.000Z" };
    const policy: SignOffDecision = { ...passkey, signing_policy: { id: "policy" } };
    expect(resolveSignOff({ owner: "FlyFission", repo: "Control-Rod", publishedSha: published, remoteSha: published, reason: "accept", decision: actorOnly })).toBeNull();
    expect(resolveSignOff({ owner: "FlyFission", repo: "Control-Rod", publishedSha: published, remoteSha: published, reason: "accept", decision: policy })).toBeNull();
  });

  it("posts a later local commit on the sha the caller observed", () => {
    const got = resolveSignOff({ owner: "FlyFission", repo: "Control-Rod", captureSha: capture, callbackSha: pushed, reason: "head" });
    expect(got?.sha).toBe(pushed);
    expect(signOffStatus(got!)?.state).toBe("pending");
    expect(resolveSignOff({ owner: "FlyFission", repo: "Control-Rod", captureSha: capture, reason: "head" })).toBeNull();
  });
});

describe("notifySignOff", () => {
  function store(decision: SignOffDecision | null) {
    const db = {
      query: async (sql: string) => {
        if (sql.includes("checkout")) return { rows: [{ checkout: { repo: "FlyFission/Control-Rod", head: capture } }] };
        if (sql.includes("from decisions")) return { rows: decision ? [{ body: decision }] : [] };
        if (sql.includes("pr-opened")) return { rows: [{ body: { data: { head: published, url: "https://github.com/FlyFission/Control-Rod/pull/9" } } }] };
        return { rows: [] };
      },
    };
    return db as Db;
  }

  async function posted(decision: SignOffDecision | null, remote: string, reason: "accept" | "head" = "accept", sha = "") {
    const home = mkdtempSync(join(tmpdir(), "cr-status-"));
    writeFileSync(join(home, "github-status.token"), "status-token\n", { mode: 0o600 });
    chmodSync(join(home, "github-status.token"), 0o600);
    const seen: string[] = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      seen.push(`${new URL(String(url)).pathname} ${JSON.parse(String(init?.body)).state}`);
      return new Response("{}", { status: 201 });
    };
    await notifySignOff(store(decision), "WP-1", 0, reason, sha, fetchImpl, home, async () => remote);
    return seen;
  }

  it("wires success to the published head GitHub still reports, and pending to a later push", async () => {
    expect(await posted(passkey, published)).toEqual([`/repos/FlyFission/Control-Rod/statuses/${published} success`]);
    expect(await posted(passkey, pushed)).toEqual([`/repos/FlyFission/Control-Rod/statuses/${pushed} pending`]);
    expect(await posted(passkey, capture)).toEqual([`/repos/FlyFission/Control-Rod/statuses/${capture} pending`]);
    expect(await posted({ ...passkey, signing_policy: { id: "policy" } }, published)).toEqual([]);
    expect(await posted(passkey, published, "head", pushed)).toEqual([`/repos/FlyFission/Control-Rod/statuses/${pushed} pending`]);
  });
});
