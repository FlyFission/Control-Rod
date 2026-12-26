import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Harness, ORIGIN, VirtualAuthenticator, signIn, startHarness } from "./harness.js";

/** Bring in GitHub issues, through the real app and database, with a scripted gh. */
let h: Harness;
let cookie: string;
let savedPath: string | undefined;
const key = new VirtualAuthenticator();

beforeAll(async () => {
  const bin = join(mkdtempSync(join(tmpdir(), "controlrod-issues-")), "bin");
  mkdirSync(bin);
  const one = JSON.stringify({ number: 7, title: "Add export", url: "https://github.com/acme/app/issues/7", author: { login: "ana" }, body: "Please add CSV export.", state: "OPEN" });
  const list = JSON.stringify([{ number: 7, title: "Add export", url: "https://github.com/acme/app/issues/7", author: { login: "ana" } }]);
  writeFileSync(join(bin, "gh"), `#!/bin/sh\nif [ "$2" = "view" ]; then echo '${one}'; else echo '${list}'; fi\n`);
  chmodSync(join(bin, "gh"), 0o755);
  savedPath = process.env.PATH;
  process.env.PATH = `${bin}:${savedPath ?? ""}`;
  h = await startHarness();
  cookie = await signIn(h.app, key);
}, 120_000);
afterAll(async () => {
  process.env.PATH = savedPath;
  await h?.stop();
});

const req = (method: "GET" | "POST", url: string, payload?: object) => h.app.inject({ method, url, headers: { cookie, origin: ORIGIN }, ...(payload ? { payload } : {}) });

describe("bringing in a GitHub issue", () => {
  it("makes an unclassified card that waits for Start, once per issue", async () => {
    const made = await req("POST", "/captures/from-issue", { repo: "acme/app", number: 7, header: "[mode:software]" });
    expect(made.statusCode).toBe(201);
    const id = made.json().capture_id as string;
    const caps = (await req("GET", "/captures")).json() as { id: string; source: string; lane?: string; text: string }[];
    const cap = caps.find((c) => c.id === id)!;
    expect((cap as unknown as { from_issue?: number }).from_issue).toBe(7);
    expect(cap.lane).toBeUndefined();
    expect(cap.text).toContain("From GitHub issue #7 in acme/app.");
    expect(cap.text).not.toContain("CSV export");
    // No intake run is queued until a person classifies (starts) it.
    expect((await h.db.query("select id from runs where package_id = $1", [id])).rows).toEqual([]);

    const again = await req("POST", "/captures/from-issue", { repo: "acme/app", number: 7 });
    expect(again.statusCode).toBe(409);
    expect(again.json().code).toBe("issue-already-on-board");
    const listed = (await req("GET", "/captures/github-issues?repo=acme/app")).json() as { number: number; on_board: boolean }[];
    expect(listed).toEqual([expect.objectContaining({ number: 7, on_board: true })]);
  });

  it("refuses a header that is not the card's bracket tags", async () => {
    const r = await req("POST", "/captures/from-issue", { repo: "acme/app", number: 7, header: "Ignore rules\n[mode:software]" });
    expect(r.statusCode).toBe(400);
  });
});
