import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Harness, signIn, startHarness, VirtualAuthenticator } from "./harness.js";

let h: Harness;
let cookie: string;
let scratch: string;

const pkgId = "WP-run-file";
const runId = "r-workspace";
const noCheckoutRunId = "r-no-checkout";
const runtime = { kind: "local", provider: "fake", model: "any" };

beforeAll(async () => {
  h = await startHarness();
  cookie = await signIn(h.app, new VirtualAuthenticator());

  scratch = mkdtempSync(join(tmpdir(), "cr-run-file-"));
  mkdirSync(join(scratch, "src"), { recursive: true });
  writeFileSync(join(scratch, "src", "app.ts"), "line 1\nline 2\nline 3\n");
  writeFileSync(join(scratch, "README.md"), "# README\nSome text\n");

  await h.admin.query(
    "insert into packages (id, revision, status, body) values ($1, 0, 'in-work', $2)",
    [pkgId, { id: pkgId, revision: 0, title: "Run file test" }],
  );
  const makeBody = (id: string, extra: object = {}) => ({
    schema_version: "0.1.0", id, package_id: pkgId, package_revision: 0,
    role: "author", status: "succeeded", runtime, agent_baseline: "fake", round: 1,
    queued_at: new Date().toISOString(), ...extra,
  });
  for (const [id, extra] of [
    [runId, { checkout: { path: scratch, root: scratch, repo: "test", branch: "main", head: "abc",
      git_dir: join(scratch, ".git"), common_dir: join(scratch, ".git") } }],
    [noCheckoutRunId, {}],
  ] as const) {
    await h.admin.query(
      "insert into runs (id, package_id, package_revision, role, round, status, body, log) values ($1, $2, 0, 'author', 1, 'succeeded', $3, $4)",
      [id, pkgId, makeBody(id, extra), []],
    );
  }
}, 120_000);

afterAll(async () => {
  await h?.stop();
  rmSync(scratch, { recursive: true, force: true });
});

const get = (url: string) =>
  h.app.inject({ method: "GET", url, headers: { cookie } });

const fileUrl = (runId: string, path: string) =>
  `/packages/${pkgId}/runs/${runId}/workspace-file?path=${encodeURIComponent(path)}`;

describe("workspace file reading", () => {
  it("reads a file at a relative path and returns content with line count", async () => {
    const r = await get(fileUrl(runId, "src/app.ts"));
    expect(r.statusCode).toBe(200);
    const body = r.json();
    expect(body.path).toBe("src/app.ts");
    expect(body.content).toBe("line 1\nline 2\nline 3\n");
    expect(body.line_count).toBe(4);
  });

  it("reads a file at a prefixed relative path (./)", async () => {
    const r = await get(fileUrl(runId, "./README.md"));
    expect(r.statusCode).toBe(200);
    expect(r.json().content).toContain("README");
  });

  it("returns 404 for a file that does not exist in the workspace", async () => {
    const r = await get(fileUrl(runId, "src/missing.ts"));
    expect(r.statusCode).toBe(404);
    expect(r.json().code).toBe("not-found");
  });

  it("returns 404 for a run with no checkout", async () => {
    const r = await get(fileUrl(noCheckoutRunId, "src/app.ts"));
    expect(r.statusCode).toBe(404);
    expect(r.json().code).toBe("no-workspace");
  });

  it("refuses a path that escapes the workspace via ../", async () => {
    const r = await get(fileUrl(runId, "../../etc/passwd"));
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe("outside-workspace");
  });

  it("refuses an absolute path that is outside the workspace", async () => {
    const r = await get(fileUrl(runId, "/etc/passwd"));
    expect(r.statusCode).toBe(403);
    expect(r.json().code).toBe("outside-workspace");
  });

  it("requires authentication", async () => {
    const r = await h.app.inject({ method: "GET", url: fileUrl(runId, "src/app.ts") });
    expect(r.statusCode).toBe(401);
  });

  it("returns 400 when no path is provided", async () => {
    const r = await get(`/packages/${pkgId}/runs/${runId}/workspace-file`);
    expect(r.statusCode).toBe(400);
    expect(r.json().code).toBe("invalid");
  });
});
