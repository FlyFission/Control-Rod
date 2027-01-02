import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PullRequestWatcher } from "../src/pr-watch.js";
import { Refusal } from "../src/refusal.js";
import { removeCardWorktree, type TidyDeps } from "../src/tidy.js";

/** Remove a finished card's folder: when it is allowed, and that the work survives it. */
const g = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

type Opts = { status?: string; pr?: "merged" | "closed" | "open" | "no-changes" | "none"; removed?: boolean; shared?: boolean; held?: boolean; checkout?: Record<string, string> };

function deps(o: Opts, checkout: Record<string, string>, events: unknown[] = []): TidyDeps {
  const pr = o.pr ?? "merged";
  return {
    actor: { kind: "human", id: "u" },
    held: async () => (o.held ? [{ run: "R-1", path: checkout.path! }] : []),
    watch: async () => (pr === "merged" || pr === "closed" || pr === "open" ? { state: pr, checks: "passing", read_at: "2026-12-09T00:00:00Z" } : undefined),
    db: {
      query: async (sql: string, params: unknown[]) => {
        if (sql.startsWith("select revision")) return { rows: [{ revision: 0, status: o.status ?? "accepted", capture_id: "c1" }] };
        if (sql.includes("body->'checkout' as checkout")) return { rows: [{ checkout }] };
        if (sql.includes("count(*)") && sql.includes("captures c join packages")) return { rows: [{ n: o.shared ? 1 : 0 }] };
        if (sql.includes("count(*)")) return { rows: [{ n: o.removed ? 1 : 0 }] };
        if (sql.includes("package.pr-opened")) {
          if (pr === "none") return { rows: [] };
          if (pr === "no-changes") return { rows: [{ body: { type: "package.pr-not-opened", data: { reason: "no-changes" } } }] };
          return { rows: [{ body: { type: "package.pr-opened", data: { url: "https://github.com/acme/app/pull/7" } } }] };
        }
        // The command executor's own reads and the event write.
        events.push({ sql, params });
        return { rows: [] };
      },
      connect: undefined,
    },
  } as unknown as TidyDeps;
}

let root: string;
let main: string;
let wt: string;
let checkout: Record<string, string>;
let saved: Record<string, string | undefined>;
beforeEach(() => {
  saved = { HOME: process.env.HOME, CONTROLROD_WORKSPACE_ROOT: process.env.CONTROLROD_WORKSPACE_ROOT };
  const tmp = realpathSync(mkdtempSync(join(tmpdir(), "controlrod-tidy-")));
  root = join(tmp, "Code");
  mkdirSync(root);
  process.env.HOME = tmp;
  process.env.CONTROLROD_WORKSPACE_ROOT = root;
  main = join(root, "app");
  mkdirSync(main);
  g(main, "init", "-q", "-b", "main");
  g(main, "config", "user.email", "t@example.com");
  g(main, "config", "user.name", "T");
  writeFileSync(join(main, "README.md"), "# app\n");
  g(main, "add", "README.md");
  g(main, "commit", "-q", "-m", "initial");
  wt = join(root, ".worktrees", "app", "cr-card");
  g(main, "worktree", "add", "-q", "-b", "cr/card", wt);
  checkout = { repo: "app", root, path: wt, branch: "cr/card", common_dir: join(main, ".git") };
});
afterEach(() => {
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

const refusal = async (d: TidyDeps) => {
  const e = await removeCardWorktree(d, "WP-1").catch((x) => x);
  expect(e).toBeInstanceOf(Refusal);
  return (e as Refusal).code;
};

describe("removeCardWorktree", () => {
  it("keeps an accepted card's folder if a closed PR reopened or cannot be confirmed", async () => {
    for (const state of ["OPEN", "offline"]) {
      let first = true;
      const watcher = new PullRequestWatcher(async () => {
        if (!first && state === "offline") throw new Error("offline");
        const result = JSON.stringify({ state: first ? "CLOSED" : state });
        first = false;
        return result;
      });
      const d = deps({ pr: "closed" }, checkout);
      expect((await watcher.watch("https://github.com/acme/app/pull/7"))?.state).toBe("closed");
      d.watch = (url) => watcher.forCleanup(url);
      expect(await refusal(d)).toBe("work-still-open");
      expect(existsSync(wt)).toBe(true);
    }
  });

  it("keeps the folder while the work may still need it", async () => {
    for (const o of [{ status: "in-verification" }, { pr: "open" as const }, { pr: "none" as const }]) {
      expect(await refusal(deps(o, checkout))).toBe("work-still-open");
    }
    expect(await refusal(deps({ removed: true }, checkout))).toBe("worktree-already-removed");
    expect(await refusal(deps({ shared: true }, checkout))).toBe("worktree-in-use");
    expect(await refusal(deps({ held: true }, checkout))).toBe("worktree-in-use");
    expect(existsSync(wt)).toBe(true);
  });

  it("saves every file of the card's work, then removes the folder; the branch stays", async () => {
    writeFileSync(join(wt, "README.md"), "# app\nchanged by the card\n");
    writeFileSync(join(wt, "new.ts"), "export const x = 1;\n");
    const d = deps({ status: "closed" }, checkout);
    const r = await removeCardWorktree(d, "WP-1").catch((e) => e);
    // The executor needs a real database for the event; the folder work happens before it.
    expect(existsSync(wt)).toBe(false);
    const ref = g(main, "for-each-ref", "--format=%(refname)", "refs/cr-checkpoints/");
    expect(ref).not.toBe("");
    expect(g(main, "show", `${ref.split("\n")[0]}:README.md`)).toContain("changed by the card");
    expect(g(main, "show", `${ref.split("\n")[0]}:new.ts`)).toContain("export const x");
    expect(g(main, "branch", "--list", "cr/card")).toContain("cr/card");
    void r;
  });

  it("counts a merged or closed pull request, or no pull request needed, as done", async () => {
    for (const pr of ["merged", "closed", "no-changes"] as const) {
      // Past the "still open" gate: the next refusal is the shared folder.
      expect(await refusal(deps({ pr, shared: true }, checkout))).toBe("worktree-in-use");
    }
  });
});
