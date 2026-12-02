import { describe, expect, it } from "vitest";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw/http";
import { server } from "../../test/server.js";
import { renderPage } from "../../test/render.js";
import type { Passkeys } from "../../lib/decide.js";
import { RepoFolders } from "./RepoFolders.js";

const keys = (signed: unknown[]): Passkeys => ({
  async get(o) { signed.push(o); return { id: "cred-1", response: { signature: "sig" }, type: "public-key" }; },
  async create() { return {}; },
});

function setup(folders: unknown[], repairs: unknown[] = []) {
  server.use(
    http.get("*/repo-folders", () => HttpResponse.json(folders)),
    http.get("*/workspace/projects/repairs", () => HttpResponse.json(repairs)),
  );
}
function command(name: string) {
  const sent: { options?: unknown; command?: unknown } = {};
  server.use(
    http.post(`*/admin/commands/${name}/options`, async ({ request }) => { sent.options = await request.json(); return HttpResponse.json({ options: { challenge: "c" } }); }),
    http.post(`*/admin/commands/${name}`, async ({ request }) => { sent.command = await request.json(); return HttpResponse.json({}); }),
  );
  return sent;
}

describe("Repo folders", () => {
  it("shows each folder with its real path and marks an unavailable one", async () => {
    setup([
      { typed: "~/dev/repos", real: "/Volumes/P7/dev/repos", available: true },
      { typed: "~/old", real: "/Volumes/Old/repos", available: false },
    ]);
    await renderPage(<RepoFolders />);
    expect(await screen.findByText("Repo folders")).toBeTruthy();
    expect(screen.getByText("Where your git repositories live. Agents only ever work inside these.", { exact: false })).toBeTruthy();
    expect(await screen.findByText("/Volumes/P7/dev/repos")).toBeTruthy();
    expect(screen.getByText("/Volumes/Old/repos")).toBeTruthy();
    expect(screen.getAllByText("Not found right now (is the drive connected?)")).toHaveLength(1);
  });

  it("saving asks for the passkey", async () => {
    setup([{ typed: "~/projects", real: "/Users/b/projects", available: true }]);
    const sent = command("settings.repo-folders");
    const signed: unknown[] = [];
    await renderPage(<RepoFolders passkeys={keys(signed)} />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Add a folder"), "~/dev/repos");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.click(screen.getByRole("button", { name: "Sign and save" }));
    await waitFor(() => expect(sent.command).toBeTruthy());
    expect(signed).toHaveLength(1);
    expect((sent.command as { payload: unknown }).payload).toEqual({ folders: ["~/projects", "~/dev/repos"] });
  });

  it("does not save the default folder: with nothing named, adding one sends only that one", async () => {
    setup([{ typed: "/Users/b/projects", real: "/Users/b/projects", available: false, default: true }]);
    const sent = command("settings.repo-folders");
    await renderPage(<RepoFolders passkeys={keys([])} />);
    expect(await screen.findByText("Default until you name a folder")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Add a folder"), "~/dev/repos");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.click(screen.getByRole("button", { name: "Sign and save" }));
    await waitFor(() => expect(sent.command).toBeTruthy());
    expect((sent.command as { payload: unknown }).payload).toEqual({ folders: ["~/dev/repos"] });
  });

  it("says what to change when a folder is refused", async () => {
    setup([{ typed: "~/projects", real: "/Users/b/projects", available: true }]);
    server.use(
      http.post("*/admin/commands/settings.repo-folders/options", () => HttpResponse.json({ options: { challenge: "c" } })),
      http.post("*/admin/commands/settings.repo-folders", () => HttpResponse.json({ code: "invalid-repo-folder", error: "x", message: "/nope was not found. If it is on an external drive, connect the drive first." }, { status: 400 })),
    );
    await renderPage(<RepoFolders passkeys={keys([])} />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Add a folder"), "/nope");
    await user.click(screen.getByRole("button", { name: "Add" }));
    await user.click(screen.getByRole("button", { name: "Sign and save" }));
    expect((await screen.findByRole("alert")).textContent).toMatch(/connect the drive first|Choose a folder/);
  });

  it("offers the found repo for a project whose folder is missing", async () => {
    setup(
      [{ typed: "~/dev/repos", real: "/Volumes/P7/dev/repos", available: true }],
      [{ project_id: "prj_1", name: "Control Rod", repo: "control-rod", missing_path: "/Users/b/projects/control-rod", suggested_path: "/Volumes/P7/dev/repos/control-rod" }],
    );
    const sent = command("project.repoint");
    const signed: unknown[] = [];
    await renderPage(<RepoFolders passkeys={keys(signed)} />);
    expect(await screen.findByText("/Users/b/projects/control-rod")).toBeTruthy();
    await userEvent.setup().click(await screen.findByRole("button", { name: /Use \/Volumes\/P7\/dev\/repos\/control-rod/ }));
    await waitFor(() => expect(sent.command).toBeTruthy());
    expect(signed).toHaveLength(1);
    expect((sent.command as { payload: unknown }).payload).toEqual({ project_id: "prj_1", workspace_root: "/Volumes/P7/dev/repos" });
  });
});
