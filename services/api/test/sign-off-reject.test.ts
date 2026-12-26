import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type DaemonReply, sealDaemonPayload } from "./counted-check.js";
import { type Harness, ORIGIN, VirtualAuthenticator, b64, claims, daemonHeaders, rootWithFixturePacks, signIn, startHarness, withClaim } from "./harness.js";
import { useExistingPullRequestFinder } from "../src/sign-off-status.js";

/** Reject and return through the decision route, before Control Rod has opened a pull request. */
const passkey = new VirtualAuthenticator();
let h: Harness;
let cookie: string;
const seen: { url: string; state: string }[] = [];
const originalFetch = globalThis.fetch;
const home = mkdtempSync(join(tmpdir(), "cr-signoff-home-"));
const previousHome = process.env.CONTROLROD_HOME;
const heads = new Map<string, string>();
let resolveFailure: (hit: { url: string; state: string }) => void = () => undefined;

beforeAll(async () => {
  writeFileSync(join(home, "github-status.token"), "status-token\n", { mode: 0o600 });
  chmodSync(join(home, "github-status.token"), 0o600);
  process.env.CONTROLROD_HOME = home;
  h = await startHarness({ root: rootWithFixturePacks(), publishPullRequests: false });
  cookie = await signIn(h.app, passkey);
  globalThis.fetch = async (url, init) => {
    const parsed: unknown = JSON.parse(String(init?.body));
    const state = parsed && typeof parsed === "object" && "state" in parsed && typeof parsed.state === "string" ? parsed.state : "";
    const hit = { url: String(url), state };
    seen.push(hit);
    if (state === "failure") resolveFailure(hit);
    return new Response("{}", { status: 201 });
  };
}, 120_000);

afterAll(async () => {
  globalThis.fetch = originalFetch;
  useExistingPullRequestFinder(null);
  if (previousHome === undefined) delete process.env.CONTROLROD_HOME;
  else process.env.CONTROLROD_HOME = previousHome;
  rmSync(home, { recursive: true, force: true });
  await h?.stop();
});

const asOwner = (method: "GET" | "POST", url: string, payload?: unknown) =>
  h.app.inject({
    method,
    url,
    headers: { cookie, ...(method === "GET" ? {} : { origin: ORIGIN }) },
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });

async function asDaemon(url: string, payload: unknown): Promise<DaemonReply> {
  const body = await sealDaemonPayload(h.admin, url, withClaim(url, payload as Record<string, unknown>));
  return await h.app.inject({ method: "POST", url, headers: daemonHeaders, payload: body }) as DaemonReply;
}

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", ["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8" }).trim();
}

async function decide(id: string, kind: string, reason?: string) {
  const options = await asOwner("POST", `/packages/${id}/decisions/options`, { kind, package_revision: 0 });
  expect(options.statusCode, options.body).toBe(200);
  return asOwner("POST", `/packages/${id}/decisions`, {
    kind,
    package_revision: 0,
    ...(reason ? { reason } : {}),
    assertion: passkey.assert(options.json().options),
  });
}

async function released(key: string): Promise<string> {
  const root = mkdtempSync(join(realpathSync(homedir()), "cr-signoff-"));
  const base = join(root, "widget");
  const path = join(root, ".worktrees", "widget", "topic");
  mkdirSync(base);
  git(base, "init", "-b", "main");
  git(base, "-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "--allow-empty", "-m", "Initial commit");
  git(base, "remote", "add", "origin", "https://github.com/acme/widget.git");
  mkdirSync(dirname(path), { recursive: true });
  git(base, "worktree", "add", "-b", "topic", path);
  const head = git(path, "rev-parse", "HEAD");
  const captured = await asOwner("POST", "/captures", {
    lane: "internal",
    text: `Make ${key}`,
    checkout: { repo: "acme/widget", branch: "topic", local_path: path, workspace_root: root },
  });
  expect(captured.statusCode, captured.body).toBe(201);
  const claim = await asDaemon("/runner/claim", { runtimes: ["fake"] });
  expect(claim.statusCode, claim.body).toBeLessThan(300);
  const job: unknown = claim.json();
  if (!job || typeof job !== "object" || !("run" in job) || !("claim" in job)) throw new Error(claim.body);
  const run = job.run;
  const claimToken = job.claim;
  if (!run || typeof run !== "object" || !("id" in run) || typeof run.id !== "string") throw new Error(claim.body);
  if (!claimToken || typeof claimToken !== "object" || !("token" in claimToken) || typeof claimToken.token !== "string") throw new Error(claim.body);
  claims.set(run.id, claimToken.token);
  const completed = await asDaemon(`/runner/runs/${run.id}/complete`, {
    status: "succeeded",
    outputs: [{
      name: "package.json",
      content_base64: b64(JSON.stringify({
        schema_version: "0.1.0",
        id: key,
        revision: 0,
        title: `Package ${key}`,
        project: "PRJ-TEST",
        mode: "capital-projects",
        status: "draft",
        rigor_mode: "standard",
        data_lane: "internal",
        objective: `Produce ${key}`,
        deliverables: [{ id: `${key}-D1`, type: "report", format: ["md"] }],
        design_inputs: [],
        agent_assignment: [{ role: "general-author", agent_baseline: "author", baseline_revision: 0 }],
        acceptance_criteria: ["The report exists"],
        verification: { method: "agent-pre-check", verifier: "checker", verifier_receives: ["deliverables"], required_custody: { decisive_evidence_generated_by: "verifier", preparer_may_present: false } },
      })),
    }],
  });
  expect(completed.statusCode, completed.body).toBeLessThan(300);
  const pkgs = (await asOwner("GET", "/packages")).json() as { id: string }[];
  const id = pkgs.find((p) => p.id.endsWith(`-${key}`))?.id;
  if (!id) throw new Error("package not drafted");
  heads.set(id, head);
  expect((await decide(id, "release")).statusCode).toBe(201);
  return id;
}

function failurePost() {
  // The project tsconfig does not include ES2024 Promise.withResolvers.
  return new Promise<{ url: string; state: string }>((resolve) => {
    resolveFailure = resolve;
  });
}

describe("reject and return post on the existing pull request", () => {
  it("posts failure from the decision route when GitHub still has that commit", async () => {
    const id = await released("REJ");
    const head = heads.get(id)!;
    useExistingPullRequestFinder(async () => ({ url: "https://github.com/acme/widget/pull/4", head }));
    const posted = failurePost();
    const rejected = await decide(id, "reject", "Not this commit");
    expect(rejected.statusCode, rejected.body).toBe(201);
    expect(await posted).toEqual({ url: `https://api.github.com/repos/acme/widget/statuses/${head}`, state: "failure" });
    expect(seen).toContainEqual({ url: `https://api.github.com/repos/acme/widget/statuses/${head}`, state: "failure" });
    const opened = await h.db.query("select 1 from events where body->>'type' = 'package.pr-opened' and body->>'subject' = $1", [id]);
    expect(opened.rowCount).toBe(0);
  });

  it("posts failure for a return on that same verified head", async () => {
    const id = await released("RET");
    const head = heads.get(id)!;
    useExistingPullRequestFinder(async () => ({ url: "https://github.com/acme/widget/pull/5", head }));
    const posted = failurePost();
    const returned = await decide(id, "return", "Send it back");
    expect(returned.statusCode, returned.body).toBe(201);
    expect(await posted).toEqual({ url: `https://api.github.com/repos/acme/widget/statuses/${head}`, state: "failure" });
    expect(seen).toContainEqual({ url: `https://api.github.com/repos/acme/widget/statuses/${head}`, state: "failure" });
  });
});
