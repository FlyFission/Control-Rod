import { afterEach, describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { server } from "../../test/server.js";
import { renderPage } from "../../test/render.js";
import { hydrateServerProjects, selectProject, WorkspaceProjectUser } from "../../lib/projects.js";
import { IssuePicker } from "./IssuePicker.js";

/** Bring in GitHub issues: listed only when opened, each picked issue becomes a card waiting for Start. */
const principal = "issue-picker";
const project = (repo: string) => ({
  id: "prj_issues", name: "App", mode: "software", status: "active", repo, repoStrategy: "worktree",
  workspaceRoot: "/home/u/Code", lane: "internal", createdAt: "2026-12-09T00:00:00Z",
  author: { ecosystem: "claude", model: "default", reasoning: "default" },
  checker: { ecosystem: "codex", model: "default", reasoning: "default" },
});
afterEach(() => { for (const key of ["cr.projects.v1", "cr.active-project"]) localStorage.removeItem(`${key}:${principal}`); });
const show = (repo: string) => {
  hydrateServerProjects(principal, [project(repo) as never]);
  selectProject(principal, "prj_issues");
  return renderPage(<WorkspaceProjectUser.Provider value={principal}><IssuePicker /></WorkspaceProjectUser.Provider>);
};

describe("IssuePicker", () => {
  it("is not offered for a project whose repository is not on GitHub", async () => {
    await show("local-folder");
    expect(screen.queryByRole("button", { name: "Bring in issues" })).toBeNull();
  });

  it("reads issues only when opened, and brings in the picked ones with their own worktrees", async () => {
    let listed = 0;
    const imported: unknown[] = [];
    server.use(
      http.get("*/captures/github-issues", () => { listed += 1; return HttpResponse.json([
        { number: 3, title: "Crash on save", url: "https://github.com/acme/app/issues/3", author: "ana", on_board: false },
        { number: 4, title: "Old one", url: "https://github.com/acme/app/issues/4", author: "bo", on_board: true },
      ]); }),
      http.post("*/repos/materialize", async ({ request }) => {
        const b = (await request.json()) as { branch: string };
        return HttpResponse.json({ ok: true, strategy: "worktree", repo: "acme/app", branch: b.branch, local_path: `/home/u/Code/.worktrees/app/${b.branch}`, repo_path: "/home/u/Code/app" });
      }),
      http.post("*/captures/from-issue", async ({ request }) => { imported.push(await request.json()); return HttpResponse.json({ capture_id: "C-1" }, { status: 201 }); }),
    );
    await show("acme/app");
    const user = userEvent.setup();
    expect(listed).toBe(0);
    await user.click(await screen.findByRole("button", { name: "Bring in issues" }));
    expect(await screen.findByText("Each one becomes a card that waits for you to press Start.")).toBeTruthy();
    expect((screen.getByRole("checkbox", { name: /#4 Old one/ }) as HTMLInputElement).disabled).toBe(true);
    await user.click(screen.getByRole("checkbox", { name: /#3 Crash on save/ }));
    await user.click(screen.getByRole("button", { name: "Bring in 1 issue" }));
    await waitFor(() => expect(imported).toHaveLength(1));
    expect(imported[0]).toMatchObject({ repo: "acme/app", number: 3, header: "[mode:software] [project-id:prj_issues] [repo:acme/app]", checkout: { repo: "acme/app", branch: expect.stringMatching(/^issue-3-[0-9a-f]{6}$/) } });
    await waitFor(() => expect(screen.getByRole("button", { name: "Bring in issues" })).toBeTruthy());
  });
});
