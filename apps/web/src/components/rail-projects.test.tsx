import { describe, expect, it, vi } from "vitest";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { server } from "../test/server.js";
import { renderPage } from "../test/render.js";
import type { WorkspaceProject } from "../api/types.js";
import { browserPasskeys } from "../lib/decide.js";
import { WorkspaceProjectUser, hydrateServerProjects, selectProject, useActiveProject, useProjects } from "../lib/projects.js";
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
