import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CLI_TOKEN, DAEMON_TOKEN, type Harness, VirtualAuthenticator, signIn, startHarness } from "./harness.js";

let h: Harness;
const cli = { authorization: `Bearer ${CLI_TOKEN}` };

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => h?.stop());

describe("the command-line token", () => {
  it("opens nothing before anyone has set Control Rod up", async () => {
    const r = await h.app.inject({ method: "GET", url: "/packages", headers: cli });
    expect(r.statusCode, r.body).toBe(401);
  });

  it("adds and lists cards as the installation's owner, with no browser and no passkey", async () => {
    await signIn(h.app, new VirtualAuthenticator());
    const add = await h.app.inject({ method: "POST", url: "/captures", headers: cli, payload: { text: "Add a line to the README", lane: "internal", source: "web" } });
    expect(add.statusCode, add.body).toBe(201);
    expect(add.json().source).toBe("cli");
    const list = await h.app.inject({ method: "GET", url: "/captures", headers: cli });
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json().some((c: { id: string }) => c.id === add.json().id)).toBe(true);
    // The terminal control room's instruments read these too (daemon/internal/tui/client.go).
    for (const url of ["/packages", "/workspace/projects", "/office", "/office/figures", "/scrams", "/usage", "/usage/limits", "/governance/matrix", "/governance/oversight"]) {
      expect((await h.app.inject({ method: "GET", url, headers: cli })).statusCode, url).toBe(200);
    }
  });

  it("opens no other route", async () => {
    for (const [method, url] of [["GET", "/admin"], ["GET", "/runs"], ["POST", "/workspace/projects"], ["POST", "/packages/P-1/accept"], ["POST", "/captures/C-1/classify"]] as const) {
      const r = await h.app.inject({ method, url, headers: cli, payload: {} });
      expect([401, 403, 404], `${method} ${url}: ${r.statusCode} ${r.body}`).toContain(r.statusCode);
    }
  });

  it("reaches the prompt routes, and a wrong or missing token does not", async () => {
    expect((await h.app.inject({ method: "GET", url: "/repos/local", headers: cli })).statusCode).toBe(200);
    // A repo path outside every Repo folder is refused by the route itself, which shows the token got in.
    const via = await h.app.inject({ method: "POST", url: "/prompt", headers: cli, payload: { repo_path: "/nowhere/app", text: "x" } });
    expect(via.statusCode, via.body).toBe(400);
    expect(via.json().code).toBe("repo-not-in-folders");
    for (const headers of [{ authorization: "Bearer nope" }, {}]) {
      expect((await h.app.inject({ method: "GET", url: "/repos/local", headers })).statusCode).toBeOneOf([401, 403]);
      expect([401, 403]).toContain((await h.app.inject({ method: "POST", url: "/prompt", headers, payload: { repo_path: "/x", text: "x" } })).statusCode);
    }
    for (const [method, url] of [["POST", "/admin/commands/settings.repo-folders"], ["POST", "/packages/P-1/decisions"], ["GET", "/repo-folders"]] as const) {
      const r = await h.app.inject({ method, url, headers: cli, payload: {} });
      expect([401, 403, 404], `${method} ${url}: ${r.statusCode}`).toContain(r.statusCode);
    }
  });

  it("reads whether setup is confirmed, and cannot change setup", async () => {
    const read = await h.app.inject({ method: "GET", url: "/setup", headers: cli });
    expect(read.statusCode, read.body).toBe(200);
    expect(read.json().confirmed).toBe(false);
    for (const [method, url, payload] of [
      ["PUT", "/setup", { seats: [{ runtime: "claude", seated: false }], check_in: "start" }],
      ["PUT", "/setup/seats/claude", { seated: false }],
    ] as const) {
      const r = await h.app.inject({ method, url, headers: cli, payload });
      expect([401, 403], `${method} ${url}: ${r.statusCode} ${r.body}`).toContain(r.statusCode);
    }
    // Nothing was written: setup is still unconfirmed and no agent was benched.
    const after = (await h.app.inject({ method: "GET", url: "/setup", headers: cli })).json();
    expect(after.confirmed).toBe(false);
    expect(after.seats).toEqual([]);
    for (const headers of [{ authorization: "Bearer nope" }, {}]) {
      expect((await h.app.inject({ method: "GET", url: "/setup", headers })).statusCode).toBeOneOf([401, 403]);
    }
  });

  it("stops when the owner is suspended, and never acts as the next member in their place", async () => {
    await h.admin.query("insert into members (body, created_at) select body || '{\"id\": \"M-NEXT\", \"user_name\": \"next\", \"status\": \"active\"}'::jsonb, now() from members order by created_at limit 1");
    await h.admin.query("update members set body = jsonb_set(body, '{status}', '\"suspended\"') where user_name <> 'next' and created_at = (select min(created_at) from members)");
    try {
      const r = await h.app.inject({ method: "GET", url: "/captures", headers: cli });
      expect(r.statusCode, r.body).toBe(401);
    } finally {
      await h.admin.query("update members set body = jsonb_set(body, '{status}', '\"active\"') where created_at = (select min(created_at) from members)");
      await h.admin.query("update members set body = jsonb_set(body, '{status}', '\"suspended\"') where user_name = 'next'");
    }
    expect((await h.app.inject({ method: "GET", url: "/captures", headers: cli })).statusCode).toBe(200);
  });

  it("is refused when wrong, and the daemon's token never acts for a person", async () => {
    const wrong = await h.app.inject({ method: "POST", url: "/captures", headers: { authorization: "Bearer nope" }, payload: { text: "x" } });
    expect(wrong.statusCode).toBe(403);
    const daemon = await h.app.inject({ method: "GET", url: "/captures", headers: { authorization: `Bearer ${DAEMON_TOKEN}` } });
    expect(daemon.statusCode).toBe(403);
  });
});
