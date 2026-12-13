/**
 * The owner's side of the loop, through the same HTTP API the web app and `controlrod` use: set up
 * with a name (passkeys off, the shipped default), make a project for a repository by a press, and
 * type a task. After that the harness only reads; it never presses anything for a card.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

export class Client {
  constructor(url) {
    this.url = url;
    this.cookie = "";
  }

  async req(method, path, body) {
    const r = await fetch(this.url + path, {
      method,
      headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), origin: this.url.replace("127.0.0.1", "localhost"), cookie: this.cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const set = r.headers.getSetCookie?.() ?? [];
    if (set.length) this.cookie = set.map((c) => c.split(";")[0]).join("; ");
    const text = await r.text();
    let json;
    try { json = text ? JSON.parse(text) : null; } catch { json = text; }
    if (!r.ok) {
      const e = new Error(`${method} ${path} -> ${r.status}: ${text.slice(0, 500)}`);
      e.status = r.status;
      e.body = json;
      throw e;
    }
    return json;
  }

  get(p) { return this.req("GET", p); }
  post(p, b = {}) { return this.req("POST", p, b); }

  async setup(crhome) {
    const code = readFileSync(join(crhome, "setup-code"), "utf8").trim();
    return this.post("/auth/setup", { name: "Harness Owner", setup_code: code });
  }

  /** A project for one repository, made by a press (no signature), so it carries the factory default policy. */
  async project(repoName, reposRoot, opts = {}) {
    return this.post("/workspace/projects", {
      payload: { name: repoName, repo: repoName, workspaceRoot: reposRoot, repoStrategy: "worktree", mode: "software", lane: "internal", ...opts },
    });
  }

  async prompt(repoPath, text) {
    return this.post("/prompt", { repo_path: repoPath, text });
  }
}
