import { beforeEach, describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { server } from "../test/server.js";
import { renderPage } from "../test/render.js";
import type { WorkPackage, WorkspaceProject } from "../api/types.js";
import { browserPasskeys } from "../lib/decide.js";
import { WorkspaceProjectUser, hydrateServerProjects, needsByProject, selectProject, useActiveProject, useProjects } from "../lib/projects.js";
import { RailProjects } from "./RailProjects.js";

const project: WorkspaceProject = {
  id: "prj_web", name: "Website refresh", mode: "software", status: "active", repo: "",
  repoStrategy: "worktree", workspaceRoot: "", lane: "internal",
  author: { ecosystem: "claude", model: "default", reasoning: "default" },
  checker: { ecosystem: "codex", model: "default", reasoning: "default" },
  createdAt: "2026-12-05T00:00:00Z",
};

function Rail() {
  const projects = useProjects();
  const active = useActiveProject();
  return <RailProjects projects={projects} active={active} allLabel="Software" onNew={() => undefined} />;
}

/** A tiny server: one project, archive and restore move it between the two lists. */
function serve() {
  let live = [project];
  let archived: { id: string; name: string; mode: "software"; restorable: boolean }[] = [];
  const writes: string[] = [];
  server.use(
    http.get("*/workspace/projects", () => HttpResponse.json(live)),
    http.get("*/workspace/projects/archived", () => HttpResponse.json(archived)),
    http.post("*/workspace/projects/prj_web/archive", async ({ request }) => {
      writes.push(`archive ${JSON.stringify(await request.json())}`);
      live = [];
      archived = [{ id: project.id, name: project.name, mode: "software", restorable: true }];
      return HttpResponse.json({ id: project.id, status: "archived" });
    }),
    http.post("*/workspace/projects/prj_web/restore", () => {
      writes.push("restore");
      live = [project];
      archived = [];
      return HttpResponse.json({ id: project.id, status: "active" });
    }),
    http.patch("*/workspace/projects/prj_web", async ({ request }) => {
      const body = (await request.json()) as { payload: { patch: { name: string } } };
      writes.push(`rename ${body.payload.patch.name}`);
      live = [{ ...project, name: body.payload.patch.name }];
      return HttpResponse.json(live[0]);
    }),
  );
  return writes;
}

describe("RailProjects: a project with something waiting on you says so", () => {
  it("marks only that project, whether its cards name it by id or by name", async () => {
    const other = { ...project, id: "prj_api", name: "API" };
    const quiet = { ...project, id: "prj_docs", name: "Docs" };
    server.use(http.get("*/workspace/projects", () => HttpResponse.json([project, other, quiet])));
    hydrateServerProjects("ben", [project, other, quiet]);
    const card = (id: string, ref: string) => ({ id, project: ref }) as WorkPackage;
    const needs = needsByProject(["C-1", "C-2", "C-3", "C-gone"], [card("C-1", "prj_web"), card("C-2", "website refresh"), card("C-3", "PRJ_API"), card("C-4", "prj_docs")]);
    await renderPage(<WorkspaceProjectUser value="ben"><RailProjects projects={[project, other, quiet]} active={null} allLabel="Software" needsYou={needs} onNew={() => undefined} /></WorkspaceProjectUser>);
    expect(screen.getAllByRole("img", { name: /waiting on you/ }).map((d) => d.getAttribute("aria-label"))).toEqual(["2 waiting on you", "1 waiting on you"]);
    expect(within(screen.getByRole("button", { name: /^Docs/ })).queryByRole("img")).toBeNull();
  });
});

describe("RailProjects: every project can be renamed, archived and brought back", () => {
  it("archives with a press, offers Undo, and Undo brings it back", async () => {
    const writes = serve();
    const passkey = vi.spyOn(browserPasskeys, "get");
    hydrateServerProjects("ben", [project]);
    selectProject("ben", project.id);
    await renderPage(<WorkspaceProjectUser value="ben"><Rail /></WorkspaceProjectUser>);
    const user = userEvent.setup();
    await user.click(screen.getByLabelText("Options for Website refresh"));
    await user.click(screen.getByRole("button", { name: "Archive project" }));
    expect(await screen.findByRole("status")).toHaveProperty("textContent", expect.stringContaining("Archived Website refresh."));
    expect(screen.queryByRole("button", { name: "Website refresh" })).toBeNull();
    expect(writes).toEqual([`archive ${JSON.stringify({ payload: { project_id: "prj_web" } })}`]);
    expect(passkey).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Website refresh" })).toBeTruthy());
    expect(writes.at(-1)).toBe("restore");
    passkey.mockRestore();
  });

  it("lists archived projects with Restore", async () => {
    serve();
    server.use(http.get("*/workspace/projects/archived", () => HttpResponse.json([
      { id: "prj_old", name: "Old pump work", mode: "software", restorable: false },
      { id: "prj_web", name: "Website refresh", mode: "software", restorable: true },
    ])));
    hydrateServerProjects("ben", []);
    await renderPage(<WorkspaceProjectUser value="ben"><Rail /></WorkspaceProjectUser>);
    const fold = (await screen.findByText("Archived (2)")).closest("details")!;
    expect(within(fold).getByRole("button", { name: "Restore Website refresh" })).toBeTruthy();
    expect(within(fold).getByText("Kept as a record")).toBeTruthy();
  });

  it("renames in place: Enter saves, Esc leaves the name as it was", async () => {
    const writes = serve();
    hydrateServerProjects("ben", [project]);
    await renderPage(<WorkspaceProjectUser value="ben"><Rail /></WorkspaceProjectUser>);
    const user = userEvent.setup();
    await user.click(screen.getByLabelText("Options for Website refresh"));
    await user.click(screen.getByRole("button", { name: "Rename" }));
    await user.keyboard("{Escape}");
    expect(writes).toEqual([]);
    await user.click(screen.getByLabelText("Options for Website refresh"));
    await user.click(screen.getByRole("button", { name: "Rename" }));
    const field = screen.getByLabelText("New name for Website refresh");
    await user.clear(field);
    await user.type(field, "Site v2{Enter}");
    await waitFor(() => expect(screen.getByRole("button", { name: "Site v2" })).toBeTruthy());
    expect(writes).toEqual(["rename Site v2"]);
  });
});

describe("RailProjects: Put on GitHub", () => {
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.setAttribute("open", "");
    };
  });
  const inFolder: WorkspaceProject = { ...project, repo: "proposal" };
  const open = async () => {
    hydrateServerProjects("ben", [inFolder]);
    await renderPage(<WorkspaceProjectUser value="ben"><Rail /></WorkspaceProjectUser>);
    const user = userEvent.setup();
    await user.click(screen.getByLabelText("Options for Website refresh"));
    await user.click(screen.getByRole("button", { name: "Put on GitHub…" }));
    return user;
  };

  it("says what it will make, and sends it as private with one press", async () => {
    serve();
    const sent: unknown[] = [];
    server.use(
      http.get("*/workspace/projects", () => HttpResponse.json([inFolder])),
      http.get("*/workspace/projects/prj_web/where-work-lands", () => HttpResponse.json({ kind: "folder", name: "proposal", path: "/p/proposal", github_name: "proposal", open_cards: 0, commits: 0 })),
      http.post("*/workspace/projects/prj_web/put-on-github", async ({ request }) => {
        sent.push(await request.json());
        return HttpResponse.json({ github: "acme/proposal", branch: "main", commit: "a".repeat(40), fresh: true, url: "https://github.com/acme/proposal" });
      }),
    );
    const user = await open();
    expect(await screen.findByText(/Makes a private GitHub repository named proposal with today's files/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Put on GitHub" }));
    expect(await screen.findByRole("link", { name: "acme/proposal" })).toBeTruthy();
    expect(sent).toEqual([{ fresh: false, visibility: "private" }]);
  });

  it("offers today's files when an old commit held a key", async () => {
    serve();
    const sent: unknown[] = [];
    server.use(
      http.get("*/workspace/projects", () => HttpResponse.json([inFolder])),
      http.get("*/workspace/projects/prj_web/where-work-lands", () => HttpResponse.json({ kind: "git", name: "proposal", path: "/p/proposal", github_name: "proposal", open_cards: 0, commits: 3 })),
      http.post("*/workspace/projects/prj_web/put-on-github", async ({ request }) => {
        const body = (await request.json()) as { fresh: boolean };
        sent.push(body);
        if (!body.fresh) return HttpResponse.json({ code: "secret-found", message: "In commit abc1234: notes.txt has a GitHub token in it." }, { status: 409 });
        return HttpResponse.json({ github: "acme/proposal", branch: "main", commit: "b".repeat(40), fresh: true, url: "https://github.com/acme/proposal" });
      }),
    );
    const user = await open();
    await user.click(await screen.findByRole("button", { name: "Put on GitHub" }));
    expect(await screen.findByText(/In commit abc1234/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Start GitHub from today's files" }));
    expect(await screen.findByRole("link", { name: "acme/proposal" })).toBeTruthy();
    expect(sent).toEqual([{ fresh: false, visibility: "private" }, { fresh: true, visibility: "private" }]);
  });

  it("waits for open cards, and is not offered for a GitHub project", async () => {
    serve();
    server.use(
      http.get("*/workspace/projects", () => HttpResponse.json([inFolder])),
      http.get("*/workspace/projects/prj_web/where-work-lands", () => HttpResponse.json({ kind: "folder", name: "proposal", path: "/p/proposal", github_name: "proposal", open_cards: 2, commits: 0 })),
    );
    await open();
    expect(await screen.findByText("2 cards are still working here. Finish or close them first.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Put on GitHub" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("RailProjects: a GitHub project", () => {
  it("has no Put on GitHub item", async () => {
    serve();
    const onGithub: WorkspaceProject = { ...project, repo: "acme/site" };
    server.use(http.get("*/workspace/projects", () => HttpResponse.json([onGithub])));
    hydrateServerProjects("ben", [onGithub]);
    await renderPage(<WorkspaceProjectUser value="ben"><Rail /></WorkspaceProjectUser>);
    await userEvent.setup().click(screen.getByLabelText("Options for Website refresh"));
    expect(screen.queryByRole("button", { name: "Put on GitHub…" })).toBeNull();
  });
});
