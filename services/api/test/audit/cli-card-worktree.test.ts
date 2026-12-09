// Audit reproducer AUD-3 (bug audit D8C85FB0-AUDIT-BUGS). Fails on the audited commit.
//
// `controlrod card add` (scripts/lib/cards.mjs addCard, lines 102-113) makes a worktree and branch
// for the card (POST /repos/materialize) and then sends the capture. When the app refuses the
// capture (a 4xx), nothing owns that worktree, yet addCard leaves it and its branch in the
// person's repository. The board's quick add, which this command says it mirrors, removes it in
// that case (apps/web/src/features/board/QuickAdd.tsx:39-46). The test lives here, not under
// scripts/, because scripts/ is a trust surface (.github/CODEOWNERS).
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

type Call = (method: string, path: string, body?: Record<string, unknown>) => Promise<unknown>;
class Refused extends Error {
  constructor(public status: number, public code: string) {
    super("refused");
  }
}

describe("AUD-3: a refused card add leaves no worktree behind", () => {
  it("asks the app to remove the worktree it made when the capture is refused", async () => {
    const modulePath = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..", "scripts", "lib", "cards.mjs");
    const { addCard } = (await import(modulePath)) as { addCard: (call: Call, text: string, o?: object) => Promise<unknown> };
    const calls: string[] = [];
    const call: Call = async (method, path) => {
      calls.push(`${method} ${path}`);
      if (path === "/workspace/projects") return [{ id: "prj_1", name: "App", mode: "software", repo: "acme/app", workspaceRoot: "/ws" }];
      if (path === "/repos/materialize") return { local_path: "/ws/.worktrees/app/cr-x", branch: "cr/x-000000", repo_path: "/ws/app" };
      if (path === "/captures") throw new Refused(400, "invalid");
      if (path === "/repos/remove") return { removed: true };
      throw new Error(`unexpected ${method} ${path}`);
    };
    await expect(addCard(call, "Fix the login typo", { rand: () => 0 })).rejects.toThrow();
    expect(calls).toContain("POST /repos/materialize");
    expect(calls).toContain("POST /repos/remove");
  });
});
